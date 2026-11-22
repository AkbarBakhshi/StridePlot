# Deploying StridePlot

Two pieces go live separately:

- **The app** (Next.js: pages, API routes, the Anthropic parser) on **Vercel**.
- **GraphHopper** (Java, the routing engine) on a **small Linux server** you rent. Vercel can't run it: it needs a long-running process with a 2–3 GB heap and the routing graph on disk.

**What it costs** (November 2026): the GraphHopper server about €9 a month (Hetzner, step 1); Vercel's Hobby plan and Upstash Redis free (Hobby is for non-commercial use; Vercel Pro is $20 a month); Mapbox free up to its monthly quotas; Anthropic per message, capped by the daily limit and your console spend limit. A domain is optional.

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

**Recommended: Hetzner Cloud, CX33 (4 vCPU, 8 GB RAM, 80 GB disk) in Nuremberg or Falkenstein, Germany. About €9 a month** (prices as of November 2026; check the console). It's the cheapest server that is also quick to set up: a simple console, a server with Docker already installed in under a minute, a built-in firewall, billed by the hour, no contract. 8 GB lets GraphHopper import Indiana on the server itself (the import needs a 3 GB heap; it uses about 3.2 GB of memory while serving).

Because the server is in Germany, run Vercel's functions in **Frankfurt** (section 4, item 5), next to it. Each route request makes up to 160 calls to GraphHopper, so those two must be close; the runner's browser being in the US only adds about a tenth of a second per request.

| Option | Price / month (Nov 2026) | Setup | Notes |
|---|---|---|---|
| **Hetzner CX33**, Germany | ~€9 | Easiest | Recommended. Vercel functions in Frankfurt |
| Hetzner CAX21 (Arm), Germany | ~€11 | Easiest | Same RAM; use it if CX33 is sold out. GraphHopper's image runs on Arm |
| netcup VPS ARM, Manassas, Virginia | ~€5–10 for 8 GB | Slower | Cheapest, and in the US next to Vercel's default region. New accounts can take a while to approve; older-style control panel; check the minimum contract term |
| DigitalOcean 4 GB droplet, New York | ~$24 | Easy | US, but 4 GB: import with `GH_HEAP=3g`, then serve with `2g`, or copy the graph up instead of importing |
| Hetzner US (Ashburn), CPX21 | ~$37 | Easiest | 4 GB; Hetzner's US prices rose sharply in 2026 |
| Oracle Cloud Always Free (Arm) | Free | Hard | Free allowance was halved in 2026 and capacity is often unavailable |

### Create the Hetzner server

1. Sign up at **hetzner.com/cloud** (new accounts may be asked to verify identity or payment).
2. **Add an SSH key** if you don't have one: `ssh-keygen -t ed25519` on your computer, then `cat ~/.ssh/id_ed25519.pub` and paste it in the next step.
3. In a project, **Add Server**:
   - **Location:** Nuremberg or Falkenstein.
   - **Image:** the **Apps** tab → **Docker CE** (Ubuntu with Docker installed).
   - **Type:** Shared vCPU → x86 → **CX33** (or Arm → **CAX21**).
   - **Networking:** keep Public IPv4.
   - **SSH keys:** select yours.
   - **Firewalls:** create one that allows incoming **TCP 22, 80 and 443** only. GraphHopper itself is never exposed; Caddy is the only way in.
   - Create. Note the server's IPv4 address.
4. **A name for it** (Caddy needs one to get an HTTPS certificate):
   - **Your own domain:** add a DNS **A record**, e.g. `gh.yourdomain.com → <server IP>`.
   - **No domain:** use the free `sslip.io` name for the IP, with dashes: for `203.0.113.5` it's `203-0-113-5.sslip.io`. It points at the IP by itself. If Caddy can't get a certificate for it, use a real domain.

## 2. Start GraphHopper on the server

From the repo on **your computer**, copy up the GraphHopper config and the deploy files (this works whether the repo is public or private):

```bash
rsync -aR graphhopper/config.yml graphhopper/custom_models deploy/graphhopper root@<server IP>:strideplot/
```

Then on the **server** (`ssh root@<server IP>`):

```bash
cd strideplot/deploy/graphhopper

# The region's OpenStreetMap extract (same one the app's data/ was built from)
curl -L -o region.osm.pbf https://download.geofabrik.de/north-america/us/indiana-latest.osm.pbf

# Settings
cp .env.example .env
openssl rand -hex 32          # copy this: it's GH_KEY here and GRAPHHOPPER_API_KEY on Vercel
nano .env                     # GH_DOMAIN=gh.yourdomain.com (or 203-0-113-5.sslip.io), GH_KEY=<the key>, GH_HEAP=3g

docker compose up -d
docker compose logs -f graphhopper   # first start imports the graph: ~5–15 min for Indiana
```

On another server than Hetzner's Docker CE image, install Docker first (`curl -fsSL https://get.docker.com | sh`) and allow only ports 22, 80 and 443 (`ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable`).

The import is done when the log stops printing import progress and shows the server starting (a line with `Started`). Ctrl+C stops following the log, not the server. Then check it from your own computer:

```bash
curl https://<GH_DOMAIN>/health                 # 401: the key is required
curl "https://<GH_DOMAIN>/health?key=<the key>"  # OK
```

**Faster first start (optional):** you already have the graph built locally in `graphhopper/data/graph-cache` (~220 MB). Copy it up instead of importing on the server: `rsync -a graphhopper/data/graph-cache/ root@<server IP>:strideplot/deploy/graphhopper/gh-data/graph-cache/` before `docker compose up -d`. The graph files are plain Java data, so a graph built on your Mac should load on an x86 or Arm server; if GraphHopper refuses it, delete `gh-data/graph-cache` and let it import.

**After the import**, on a 4 GB server, set `GH_HEAP=2g` in `.env` and run `docker compose up -d` again. On the 8 GB CX33, keep `3g`.

**When you change** `graphhopper/config.yml`'s encoded values or the region: copy the files up again (the `rsync` above), replace `region.osm.pbf`, delete `gh-data/graph-cache`, and `docker compose up -d` (it imports again). A change to `custom_models/run.json` alone only needs `docker compose restart graphhopper`.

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

4. **Redis, for rate limits and share links:** Vercel → Storage (or Marketplace) → **Upstash for Redis** → create a database in the same region as your functions (**Frankfurt, eu-central-1** with a Hetzner server in Germany), and **connect it to this project** for Production and Preview. The free plan is enough: a shared route is about 50 KB for 6 mi, and links expire. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `_TOKEN`), which the app reads. Redeploy after connecting it. Without Redis the app still runs, but:
   - rate limits are counted per serverless instance, so a determined caller gets more than the limit;
   - share links live in one instance's memory: they often won't open and every deploy clears them. The Vercel logs say `No Upstash Redis configured` when this is the case.

   To use Redis locally too, copy the two variables into `.env.local`.
5. **Function region** (Settings → Functions → Function Region): **Frankfurt, Germany (fra1)** for a Hetzner server in Germany. The free Hobby plan allows one region, and this is it. For a US server (netcup Manassas, DigitalOcean New York) keep **Washington, D.C. (iad1)**.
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
