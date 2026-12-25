# Duck, Dumpling! scores

A small Cloudflare Worker that keeps the shared freeplay leaderboard. It fits in Cloudflare's free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/saadbaig2020/duck-dumpling/tree/main/scores)

It stores a name, a score and a random id made up by the player's phone. Set `ORIGINS` in `wrangler.jsonc` to the pages allowed to send scores.
