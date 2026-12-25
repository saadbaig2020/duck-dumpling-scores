/* The shared leaderboard for Duck, Dumpling!: each player's best freeplay score on each course.
   Players have no accounts. A phone makes up a random id once and keeps it; the id is never shown to anyone else. */
import { DurableObject } from 'cloudflare:workers';

const TOP = 10, KEEP = 2000, PER_MINUTE = 30;
const cleanName = n => String(n ?? '').normalize('NFC').replace(/[^\p{L}\p{N} ._'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 12).trim();
// Nobody can dodge faster than obstacles arrive. This stops made-up numbers, not a determined cheat.
export const possible = (score, time) => score <= 6 + time * 2.2 * 1.004 ** Math.max(0, time - 20);

export class Board extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql; this.recent = new Map();
    this.sql.exec('CREATE TABLE IF NOT EXISTS scores (course INTEGER, id TEXT, name TEXT, score INTEGER, at INTEGER, PRIMARY KEY (course, id)) WITHOUT ROWID');
    this.sql.exec('CREATE INDEX IF NOT EXISTS best ON scores (course, score DESC, at)');
  }
  busy(from) {                                                   // counted in memory only, so addresses are never stored
    const minute = Math.floor(Date.now() / 60000); if (this.minute !== minute) { this.minute = minute; this.recent.clear(); }
    const n = (this.recent.get(from) || 0) + 1; this.recent.set(from, n); return n > PER_MINUTE;
  }
  top(course, id) {
    const rows = this.sql.exec('SELECT id, name, score FROM scores WHERE course = ? ORDER BY score DESC, at LIMIT ?', course, TOP).toArray();
    const mine = id ? this.sql.exec('SELECT name, score, at FROM scores WHERE course = ? AND id = ?', course, id).toArray()[0] : null;
    const above = mine && this.sql.exec('SELECT COUNT(*) AS n FROM scores WHERE course = ? AND (score > ? OR (score = ? AND at < ?))', course, mine.score, mine.score, mine.at).one().n;
    return { top: rows.map((r, i) => ({ rank: i + 1, name: r.name, score: r.score, me: r.id === id })), you: mine ? { rank: above + 1, name: mine.name, score: mine.score } : null };
  }
  add({ course, id, name, score }) {
    this.sql.exec('INSERT INTO scores VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT (course, id) DO UPDATE SET at = CASE WHEN excluded.score > score THEN excluded.at ELSE at END, score = MAX(score, excluded.score)', course, id, name, score, Date.now());
    this.sql.exec('UPDATE scores SET name = ? WHERE id = ? AND name <> ?', name, id, name);
    this.sql.exec('DELETE FROM scores WHERE course = ?1 AND score < (SELECT score FROM scores WHERE course = ?1 ORDER BY score DESC LIMIT 1 OFFSET ?2)', course, KEEP);
    return this.top(course, id);
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get('origin'), ok = env.ORIGINS.split(' ').includes(origin);
    const headers = { 'access-control-allow-origin': ok ? origin : env.ORIGINS.split(' ')[0], vary: 'origin', 'cache-control': 'no-store' };
    const reply = (body, status = 200) => Response.json(body, { status, headers });
    const url = new URL(request.url), board = env.BOARD.get(env.BOARD.idFromName('main'));
    if (url.pathname === '/') return reply({ ok: true, game: 'Duck, Dumpling! scores' });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...headers, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type' } });
    const validId = id => typeof id === 'string' && /^[a-z0-9]{20}$/.test(id), validCourse = c => c === 0 || c === 1 || c === 2;
    if (url.pathname === '/top' && request.method === 'GET') {
      const course = Number(url.searchParams.get('course') ?? NaN), id = url.searchParams.get('id');
      return validCourse(course) ? reply(await board.top(course, validId(id) ? id : null)) : reply({ error: 'course' }, 400);
    }
    if (url.pathname === '/score' && request.method === 'POST') {
      if (!ok) return reply({ error: 'origin' }, 403);
      const text = await request.text(); let m = null; try { m = text.length < 500 ? JSON.parse(text) : null; } catch {}
      if (!m || !validId(m.id) || !validCourse(m.course) || !Number.isInteger(m.score) || m.score < 1 || !(m.time > 0 && m.time < 3600) || !possible(m.score, m.time)) return reply({ error: 'score' }, 400);
      const name = cleanName(m.name); if (!name) return reply({ error: 'name' }, 400);
      if (await board.busy(request.headers.get('cf-connecting-ip') || '')) return reply({ error: 'slow down' }, 429);
      return reply(await board.add({ course: m.course, id: m.id, name, score: m.score }));
    }
    return reply({ error: 'not found' }, 404);
  },
};
