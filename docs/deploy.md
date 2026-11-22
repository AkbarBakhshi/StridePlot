# Deploying StridePlot

Two pieces go live separately:

- **The app** (Next.js: pages, API routes, the Anthropic parser) on **Vercel**.
- **GraphHopper** (Java, the routing engine) on a **small Linux server** you rent. Vercel can't run it: it needs a long-running process with a 2–3 GB heap and the routing graph on disk.

The app calls GraphHopper over HTTPS with a shared key. Valhalla isn't needed in production: the app uses GraphHopper unless `ROUTING_ENGINE=valhalla`, so don't deploy it.

```
browser ──> Vercel (Next.js) ──HTTPS + ?key=──> your server: Caddy ──> GraphHopper
                  │
                  ├─> Anthropic (parser)     └─> Mapbox (geocoding)
```

## 0. Before you go live

Built in, and working once Redis is connected (step 4 in the Vercel section):

- **Rate limits and size caps** (`src/lib/api-guard.ts`): each caller gets so many requests an hour and a day, and the parser and route generator have a daily cap for everyone.
- **Share links** (`src/lib/shared-route-store.ts`) are stored in Redis for 30 days, so they survive deploys and open on any instance.

Still set a monthly **spend limit** in the Anthropic console: it's the backstop if a cap is set too high.

The review backlog (`docs/review/README.md`) still lists this as a blocker for a public site:

| | What happens if you skip it | Minimum |
|---|---|---|
| **A-03** `data/` is gitignored | A deploy built from git has no local OSM data: named roads fall back to the public Overpass server (often down), and shade, lighting, coverage checks and water/restroom stops are skipped | Step 3 below |

## 1. Rent a server for GraphHopper

- **Size:** 4 GB RAM is the minimum for Indiana (8 GB is comfortable, and needed for bigger regions). 2 vCPU, 40 GB disk. For example a Hetzner CPX21/CPX31 in **Ashburn** or a DigitalOcean 4 GB droplet in **NYC/Washington**.
- **Where:** close to Vercel's `iad1` (Washington, D.C.) region. One route request makes up to 160 calls to GraphHopper, so distance between the two adds up.
- **OS:** Ubuntu 24.04.

Point a domain at it: create a DNS **A record**, e.g. `gh.yourdomain.com → <server IP>`. Caddy needs a real domain to get an HTTPS certificate.

## 2. Start GraphHopper on the server

SSH in (`ssh root@<server IP>`), then:

```bash
# Docker
curl -fsSL https://get.docker.com | sh

# Firewall: SSH and web only (GraphHopper itself is never exposed)
ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable

# The repo (for the GraphHopper config and deploy files)
git clone <your repo URL> strideplot && cd strideplot/deploy/graphhopper

# The region's OpenStreetMap extract (same one the app's data/ was built from)
curl -L -o region.osm.pbf https://download.geofabrik.de/north-america/us/indiana-latest.osm.pbf

# Settings
cp .env.example .env
openssl rand -hex 32          # copy this: it's GH_KEY here and GRAPHHOPPER_API_KEY on Vercel
nano .env                     # GH_DOMAIN=gh.yourdomain.com, GH_KEY=<the key>, GH_HEAP=3g

docker compose up -d
docker compose logs -f graphhopper   # first start imports the graph: ~5–15 min for Indiana
```

The import is done when the log stops printing import progress and shows the server starting (a line with `Started`). Ctrl+C stops following the log, not the server. Then check it from your own computer:

```bash
curl https://gh.yourdomain.com/health                 # 401: the key is required
curl "https://gh.yourdomain.com/health?key=<the key>"  # OK
```

**Faster first start (optional):** you already have the graph built locally in `graphhopper/data/graph-cache` (~220 MB). Copy it up instead of importing on the server: `rsync -a graphhopper/data/graph-cache/ root@<server IP>:strideplot/deploy/graphhopper/gh-data/graph-cache/` before `docker compose up -d`.

**After the import**, on a 4 GB server, set `GH_HEAP=2g` in `.env` and run `docker compose up -d` again.

**When you change** `graphhopper/config.yml`'s encoded values or the region: `git pull`, replace `region.osm.pbf`, delete `gh-data/graph-cache`, and `docker compose up -d` (it imports again).

## 3. Ship the OSM data with the app (A-03)

The API routes read `data/` (about 20 MB, built by `npm run extract-osm-data`), and `next.config.ts` bundles it into the server functions, but only if it exists when Vercel builds. It's gitignored, so pick one:

- **Commit it (simplest).** Remove the `/data/` line from `.gitignore`, then `git add data && git commit -m "Ship the Indiana OSM data"`. Each rebuild of the data adds ~20 MB to the repo's history; that's fine for occasional region changes.
- **Fetch it at build time.** Host the files somewhere (an S3 bucket, or Caddy on the GraphHopper server) and add a `prebuild` script that downloads them into `data/`. Keeps the repo small; needs a little code.

## 4. Deploy the app on Vercel

1. Push the repo to GitHub (`git push`).
2. On vercel.com: **Add New… → Project**, import the repo. It detects Next.js; keep the defaults (build `next build`, root `./`).
3. **Environment variables** (Settings → Environment Variables, for Production and Preview). Set them **before** the first deploy, since `NEXT_PUBLIC_*` values are baked in at build time:

   | Name | Value |
   |---|---|
   | `ANTHROPIC_API_KEY` | your key |
   | `NEXT_PUBLIC_MAPBOX_TOKEN` | a **public** Mapbox token (`pk.…`) |
   | `MAPBOX_ACCESS_TOKEN` | a Mapbox token for server-side geocoding (can be the same) |
   | `GRAPHHOPPER_URL` | `https://gh.yourdomain.com` |
   | `GRAPHHOPPER_API_KEY` | the key from step 2 |
   | `COVERAGE_LABEL` | `Indiana` (shown in "the map covers …" messages) |
   | `NEXT_PUBLIC_DEFAULT_CENTER` | optional, `"lng,lat"` the map opens on |

   Not needed on Vercel: `OSM_FILE`, `OSM_REGION_URL`, `VALHALLA_URL`, `ROUTING_ENGINE`.
   Optional:

   | Name | Value |
   |---|---|
   | `PARSE_DAILY_LIMIT` | requests to the Anthropic parser per day for everyone together (default 2000) |
   | `ROUTE_DAILY_LIMIT` | route plans per day for everyone together (default 3000) |
   | `RATE_LIMIT` | `off` turns the limits off (they're on in production by default) |
   | `SHARE_TTL_DAYS` | how long a share link lasts (default 30) |

4. **Redis, for rate limits and share links:** Vercel → Storage (or Marketplace) → **Upstash for Redis** → create a database (the free plan is enough: a shared route is about 50 KB for 6 mi, and links expire) and **connect it to this project** for Production and Preview. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `_TOKEN`), which the app reads. Redeploy after connecting it. Without Redis the app still runs, but:
   - rate limits are counted per serverless instance, so a determined caller gets more than the limit;
   - share links live in one instance's memory: they often won't open and every deploy clears them. The Vercel logs say `No Upstash Redis configured` when this is the case.

   To use Redis locally too, copy the two variables into `.env.local`.
5. **Function region** (Settings → Functions): **Washington, D.C. (iad1)**, or whichever is closest to your server.
6. **Deploy.** Later pushes to `main` deploy automatically.

The slow API routes allow 60 s (`maxDuration`); planning a route takes 2–6 s with the server close by.

## 5. Lock down the Mapbox token

`NEXT_PUBLIC_MAPBOX_TOKEN` is visible to anyone who opens the site. In the Mapbox account, edit that token and add **URL restrictions** for your Vercel domain(s) (e.g. `https://strideplot.vercel.app`, and your own domain if you add one).

## 6. Check it

- Open the site, drop a pin, ask for "5 miles on greenways".
- Vercel → the deployment → **Logs**: errors from `/api/generate-route` mean GraphHopper isn't reachable (check `GRAPHHOPPER_URL`, the key, and `docker compose ps` on the server); `[amenities] … not found` or Overpass errors mean `data/` didn't ship (step 3).
- A route far outside Indiana should be refused with "the map covers Indiana".
- Limits: `curl -X POST https://<your site>/api/generate-route -d '{}'` 26 times in an hour; the 26th answers 429 with a `Retry-After` header. With Upstash connected, its data browser shows `strideplot:rl:*` keys.
- Share links: press **Share** on a route, open the link in a private window, then redeploy and open it again: it should still load. Upstash shows a `strideplot:share:<id>` key with a 30-day expiry. The link opens in a new conversation, and asking "make it longer" there plans from the shared start. A broken link says "That shared route has expired or the link is incomplete." in the chat.
- No `No Upstash Redis configured` warnings in the Vercel logs.

## 7. Custom domain (optional)

Vercel → Settings → Domains → add `strideplot.com` (or similar) and follow its DNS instructions. Add the domain to the Mapbox token's URL restrictions.

## What isn't deployed

- **Valhalla** (`docker-compose.yml`'s `valhalla` service, `generate-loop.ts`, `generate-out-and-back.ts`, `npm run compare-engines`) stays for local comparison only. Removing it is optional cleanup; `docs/review/graphhopper-migration.md` lists what's involved.
- **The MCP server** (`mcp/`) runs on your machine against whichever app URL `RUNNER_ROUTE_URL` points at; set it to your Vercel URL to plan runs from Claude against the live site.
