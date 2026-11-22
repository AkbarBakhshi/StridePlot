# Deploying StridePlot

Two pieces go live separately:

- **The app** (Next.js: pages, API routes, the Anthropic parser) on **Vercel**.
- **GraphHopper** (Java, the routing engine) on a **small Linux server** you rent. Vercel can't run it: it needs a long-running process with a 2–3 GB heap and the routing graph on disk.

**What it costs** (November 2026): the GraphHopper server about $7–9 a month, prepaid for 1–2 years (Hostinger KVM 2, step 1; it renews at about $15); the `strideplot.com` domain on Namecheap; Vercel's Hobby plan and Upstash Redis free (Hobby is for non-commercial use; Vercel Pro is $20 a month); Mapbox free up to its monthly quotas; Anthropic per message, capped by the daily limit and your console spend limit.

**Addresses:** the app at **`https://strideplot.com`** (Vercel; it forwards to `https://www.strideplot.com`), also at Vercel's own address **`https://stride-plot.vercel.app`** (project `stride-plot`); GraphHopper at **`https://gh.strideplot.com`** (your server). DNS for both is set in Namecheap. The code is on GitHub at `AkbarBakhshi/StridePlot`, and pushes to `main` deploy.

**The server:** **`<server-ip>`**, a Hostinger KVM 2 in Boston running Ubuntu 26.04 with Docker, set up on 2026-11-22. The commands below use this address; if the server is ever replaced, change it here and in Namecheap's `gh` record.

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

The OSM data the API routes read (`data/`) is committed, so a build from git has it (step 3).

## 1. Rent a server for GraphHopper

**Where:** in the **US East, close to Vercel's functions**, which run in Washington, D.C. (`iad1`) by default. One route request makes up to 160 calls to GraphHopper, so the two must be close: 10 ms apart is fine, Europe (~90 ms) would add seconds. Your runners are in Indiana, so keeping everything in the US also keeps the app quick for them.

**Recommended: Hostinger VPS KVM 2 (2 vCPU, 8 GB RAM, 100 GB NVMe) in Boston. About $7–9 a month** on a 12- or 24-month term, renewing at about $15 (prices from third-party pages, November 2026; check Hostinger's checkout). It's the cheapest 8 GB server in the US East that is also easy: a Docker-ready template, a firewall in the panel, root SSH. 8 GB lets GraphHopper import Indiana on the server itself (the import needs a 3 GB heap; it uses about 3.2 GB of memory while serving). Boston is about 10 ms from Vercel's region.

| Option | Size | Price / month (Nov 2026) | Setup | Notes |
|---|---|---|---|---|
| **Hostinger KVM 2, Boston** | 2 vCPU · 8 GB | ~$7–9 prepaid 1–2 years, renews ~$15 | Easy | Recommended. Pick **Boston**, not Phoenix |
| DigitalOcean Basic, New York | 2 vCPU · 4 GB | $24, monthly | Easiest | No prepaying. 4 GB: copy the graph up from your computer (step 2) and set `GH_HEAP=2g` |
| DigitalOcean Basic, New York | 4 vCPU · 8 GB | $48, monthly | Easiest | Same, with room to import on the server |
| netcup VPS ARM, Manassas, Virginia | 6 vCore · 8 GB | ~€5–10 | Slower | Cheapest and closest to Vercel; new accounts can take a while to approve, older-style panel |
| Bluehost VPS | — | not published | — | Built for websites (cPanel), and its plans don't mention Docker. Not a good fit |

### Create the Hostinger server

Names in Hostinger's panel (hPanel) may differ slightly from these.

1. On **hostinger.com → VPS**, choose **KVM 2** and a 12- or 24-month term (the monthly term costs more).
2. **Add an SSH key** if you don't have one: `ssh-keygen -t ed25519` on your computer, then `cat ~/.ssh/id_ed25519.pub` to copy it.
3. In the VPS setup:
   - **Location:** **United States – Boston**.
   - **Operating system:** the plain **Docker** application template (Ubuntu with Docker; StridePlot's server uses Ubuntu 26.04). Not **Docker and Traefik**: Traefik takes ports 80 and 443, which Caddy needs. If no Docker template is offered, plain **Ubuntu**; step 2 installs Docker.
   - **Root password** (click Generate and save it in a password manager) and your **SSH key**.
   - **Additional features:** leave the **Monarx malware scanner** off. It looks for malicious PHP and website files, which this server doesn't have, and costs memory GraphHopper needs.
4. **Firewall:** in hPanel → your VPS → **Security → Firewall**, create a rule set that allows incoming **TCP 22, 80 and 443** and drops the rest, and activate it. (Or use `ufw` in step 2.) GraphHopper itself is never exposed; Caddy is the only way in.
5. Note the server's **IPv4 address** from the VPS overview (StridePlot's: **`<server-ip>`**).
6. **Log in once** to check the key and firewall: `ssh root@<server-ip>`. If it asks for your key's passphrase, run `ssh-add --apple-use-keychain ~/.ssh/id_rsa` on your Mac once (and `UseKeychain yes` / `AddKeysToAgent yes` under `Host *` in `~/.ssh/config`), so `ssh` and `rsync` stop asking.

### Point gh.strideplot.com at the server (Namecheap)

Caddy needs this name to get an HTTPS certificate, so do it before step 2.

1. Namecheap → **Domain List** → `strideplot.com` → **Manage**. On the **Domain** tab, **Nameservers** must be **Namecheap BasicDNS** (the records below only work with it).
2. **Advanced DNS** → **Host Records** → **Add New Record**: type **A Record**, host **`gh`**, value **`<server-ip>`**, TTL **Automatic**. Save.
3. Check from your computer after a few minutes: `dig +short gh.strideplot.com` prints `<server-ip>`.

## 2. Start GraphHopper on the server

From the repo on **your computer**, copy up the GraphHopper config and the deploy files (this works whether the repo is public or private):

```bash
rsync -aR graphhopper/config.yml graphhopper/custom_models deploy/graphhopper root@<server-ip>:strideplot/
```

Then on the **server** (`ssh root@<server-ip>`):

```bash
cd strideplot/deploy/graphhopper

# The region's OpenStreetMap extract (same one the app's data/ was built from)
curl -L -o region.osm.pbf https://download.geofabrik.de/north-america/us/indiana-latest.osm.pbf

# Settings
cp .env.example .env
openssl rand -hex 32          # copy this: it's GH_KEY here and GRAPHHOPPER_API_KEY on Vercel
nano .env                     # GH_DOMAIN=gh.strideplot.com, GH_KEY=<the key>, GH_HEAP=3g

docker compose up -d
docker compose logs -f graphhopper   # first start imports the graph: ~5–15 min for Indiana
```

If the server doesn't have Docker yet (`docker --version` fails), install it first (`curl -fsSL https://get.docker.com | sh`) and allow only ports 22, 80 and 443 (`ufw allow OpenSSH && ufw allow 80 && ufw allow 443 && ufw --force enable`).

The import is done when the log stops printing import progress and shows the server starting (a line with `Started`). Ctrl+C stops following the log, not the server. Then check it from your own computer:

```bash
curl https://gh.strideplot.com/health                 # 401: the key is required
curl "https://gh.strideplot.com/health?key=<the key>"  # OK
```

**Faster first start (optional):** you already have the graph built locally in `graphhopper/data/graph-cache` (~220 MB). Copy it up instead of importing on the server: `rsync -a graphhopper/data/graph-cache/ root@<server-ip>:strideplot/deploy/graphhopper/gh-data/graph-cache/` before `docker compose up -d`. The graph files are plain Java data, so a graph built on your Mac should load on an x86 or Arm server; if GraphHopper refuses it, delete `gh-data/graph-cache` and let it import.

**After the import**, on a 4 GB server, set `GH_HEAP=2g` in `.env` and run `docker compose up -d` again. On the 8 GB KVM 2, keep `3g`.

**When you change** `graphhopper/config.yml`'s encoded values or the region: copy the files up again (the `rsync` above), replace `region.osm.pbf`, delete `gh-data/graph-cache`, and `docker compose up -d` (it imports again). A change to `custom_models/run.json` alone only needs `docker compose restart graphhopper`.

## 3. The OSM data ships with the app

The API routes read `data/` (about 19 MB, built by `npm run extract-osm-data`): water and restrooms, shade, lighting, named roads and map coverage. It's committed to the repo, and `next.config.ts` bundles it into the server functions, so Vercel gets it with every build. Nothing to do here.

**After rebuilding it** (a new region with `npm run setup-region`, or fresher OSM data), commit the new files and redeploy. Each rebuild adds about 19 MB to the repo's history, which is fine for occasional changes. Use the same extract on the GraphHopper server (step 2) so routes and data match.

## 4. Deploy the app on Vercel

1. Push the repo to GitHub (`git push`).
2. On vercel.com: **Add New… → Project**, import the repo. It detects Next.js; keep the defaults (build `next build`, root `./`).
3. **Environment variables** (Settings → Environment Variables, for Production and Preview). Variables only reach deployments built **after** they're added, and `NEXT_PUBLIC_*` values are baked in at build time. Vercel's import screen deploys straight away, so if you add them afterwards, **redeploy** (Deployments → the latest → ⋯ → Redeploy, or push a commit). Until then the site loads but every message fails (no Anthropic key) and routes say "The routing service is unavailable" (no GraphHopper address):

   | Name | Value |
   |---|---|
   | `ANTHROPIC_API_KEY` | your key |
   | `NEXT_PUBLIC_MAPBOX_TOKEN` | a **public** Mapbox token (`pk.…`) for the browser, restricted to the site's addresses in step 6 |
   | `MAPBOX_ACCESS_TOKEN` | a **second** Mapbox token for server-side geocoding, **without** URL restrictions. Not the same as the public one: a URL-restricted token fails from the server, whose requests carry no site address |
   | `GRAPHHOPPER_URL` | `https://gh.strideplot.com` |
   | `GRAPHHOPPER_API_KEY` | the key from step 2 |
   | `COVERAGE_LABEL` | `Indiana` (shown in "the map covers …" messages) |
   | `NEXT_PUBLIC_DEFAULT_CENTER` | optional, `"lng,lat"` the map opens on for a first visit without location access (default Zionsville, IN); after that it opens where the runner left it |

   Not needed on Vercel: `OSM_FILE`, `OSM_REGION_URL`, `VALHALLA_URL`, `ROUTING_ENGINE`.
   Optional:

   | Name | Value |
   |---|---|
   | `PARSE_DAILY_LIMIT` | requests to the Anthropic parser per day for everyone together (default 2000) |
   | `ROUTE_DAILY_LIMIT` | route plans per day for everyone together (default 3000) |
   | `RATE_LIMIT` | `off` turns the limits off (they're on in production by default) |
   | `SHARE_TTL_DAYS` | how long a share link lasts (default 30) |
   | `NEXT_PUBLIC_FEEDBACK_FORM_URL` | only to swap in a different Google Form for the Feedback button (the form is set in `src/lib/feedback.ts`; needs a redeploy) |

4. **Redis, for rate limits and share links:** Vercel → Storage (or Marketplace) → **Upstash for Redis** → create a database in the same region as your functions (**US East, Virginia — `us-east-1`**), and **connect it to this project** for Production and Preview. The free plan is enough: a shared route is about 50 KB for 6 mi, and links expire. It adds `KV_REST_API_URL` and `KV_REST_API_TOKEN` (or `UPSTASH_REDIS_REST_URL` / `_TOKEN`), which the app reads. Redeploy after connecting it. Without Redis the app still runs, but:
   - rate limits are counted per serverless instance, so a determined caller gets more than the limit;
   - share links live in one instance's memory: they often won't open and every deploy clears them. The Vercel logs say `No Upstash Redis configured` when this is the case.

   Connecting the GitHub repo may offer this for you: Vercel spots the Upstash code and walks you through creating and connecting the database. That's the same result.

   Locally the app doesn't need Redis: without it, limits and share links live in memory. To use it anyway, take `KV_REST_API_URL` and `KV_REST_API_TOKEN` from the **Upstash console** (console.upstash.com → the database → **REST API**), not from Vercel, which hides sensitive values once saved, and put them in `.env.local`. Development then shares the live site's share links and rate-limit counts.
5. **Function region** (Settings → Functions → Function Region): keep **Washington, D.C. (iad1)**, the default, next to the server in Boston (or New York, or Manassas).
6. **Deploy** (or redeploy, if the variables went in after the first deploy). Later pushes to `main` deploy automatically.

The slow API routes allow 60 s (`maxDuration`); planning a route takes 2–6 s with the server close by.

## 5. Put the app on strideplot.com (Namecheap)

1. Vercel → the project → **Settings → Domains** → add **`strideplot.com`**. Let it add **`www.strideplot.com`** too, redirecting to `strideplot.com`.
2. Vercel then shows the DNS records it needs. Usually an **A record** for `@` (StridePlot's: **`216.198.79.1`**, Vercel's newer address; older projects show `76.76.21.21`, which also works) and a **CNAME** for `www` (`cname.vercel-dns.com`, or a project-specific `….vercel-dns-0xx.com` name), but use the values Vercel shows for your project.
3. Namecheap → `strideplot.com` → **Advanced DNS** → **Host Records**:
   - **Delete** Namecheap's parking records: the `CNAME www → parkingpage.namecheap.com` and the `URL Redirect @` record.
   - **Add** an **A Record**, host **`@`**, value from Vercel (`216.198.79.1` for StridePlot), TTL Automatic.
   - **Add** a **CNAME Record**, host **`www`**, value from Vercel (`cname.vercel-dns.com`), TTL Automatic.
   - Keep the **`gh`** A record from step 1.
4. Back in Vercel, the domains turn **Valid Configuration** within a few minutes to an hour, and Vercel issues the HTTPS certificate itself.

Share links use the address the page was opened at, so once the domain works they point at `https://strideplot.com/?route=…`.

## 6. Lock down the Mapbox token

`NEXT_PUBLIC_MAPBOX_TOKEN` is visible to anyone who opens the site. In the Mapbox account (**Tokens**), edit that token and add **URL restrictions**: `https://strideplot.com`, `https://www.strideplot.com`, and `https://stride-plot.vercel.app` if you test on Vercel's address.

Leave `MAPBOX_ACCESS_TOKEN` (the server's token) unrestricted: it never reaches the browser, and Mapbox would refuse a restricted token there because server requests carry no site address. If place names stop resolving ("I couldn't find …"), check that the two tokens are different and only the public one is restricted.

## 7. Check it

- Open the site, drop a pin, ask for "5 miles on greenways".
- Vercel → the deployment → **Logs**: errors from `/api/generate-route` mean GraphHopper isn't reachable (check `GRAPHHOPPER_URL`, the key, and `docker compose ps` on the server); `[amenities] … not found` or Overpass errors mean `data/` didn't ship (step 3).
- A route far outside Indiana should be refused with "the map covers Indiana".
- Limits: `curl -X POST https://strideplot.com/api/generate-route -d '{}'` 26 times in an hour; the 26th answers 429 with a `Retry-After` header. With Upstash connected, its data browser shows `strideplot:rl:*` keys.
- Share links: press **Share** on a route, open the link in a private window, then redeploy and open it again: it should still load. Upstash shows a `strideplot:share:<id>` key with a 30-day expiry. The link opens in a new conversation, and asking "make it longer" there plans from the shared start. A broken link says "That shared route has expired or the link is incomplete." in the chat.
- No `No Upstash Redis configured` warnings in the Vercel logs.

## What isn't deployed

- **Valhalla** (`docker-compose.yml`'s `valhalla` service, `generate-loop.ts`, `generate-out-and-back.ts`, `npm run compare-engines`) stays for local comparison only. Removing it is optional cleanup; `docs/review/graphhopper-migration.md` lists what's involved.
- **The MCP server** (`mcp/`) runs on your machine against whichever app URL `RUNNER_ROUTE_URL` points at; set it to `https://strideplot.com` to plan runs from Claude against the live site.
