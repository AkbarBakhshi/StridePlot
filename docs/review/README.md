# Code review — 2026-11-14

A review of the app as it stood on 2026-11-14 (GraphHopper as the default engine, Valhalla kept for comparison). Findings only at first; the fixes since are listed below by date.

| File | Covers | IDs |
|------|--------|-----|
| [functionality.md](functionality.md) | Routing, parser, geocoding, runner features, API and platform | `R-` `P-` `G-` `F-` `A-` |
| [ui.md](ui.md) | Layout, chat, route card, map, accessibility | `U-` |
| [graphhopper-migration.md](graphhopper-migration.md) | What dropping Valhalla involves | `M-` |

IDs are stable. Reference them in commits and delete an item once it is fixed.

## How findings were checked

- **[live]** — reproduced against the running app (dev server, local GraphHopper, Indiana extract) with fixed requests to `/api/generate-route` and `/api/parse-prompt`, or seen in the browser.
- **[code]** — found by reading the code; not reproduced.
- **[check]** — a suspicion that needs confirming before acting on it.

Baseline at review time: `tsc --noEmit` clean, `npm run lint` clean, 70/70 unit tests pass (104/104 after the work below). A plain 5 mi loop takes 0.25–2.3 s to route (9 GraphHopper calls); parsing a prompt takes 2.3–4.0 s, so the parser is the slow step.

## Fixed on 2026-11-14

These were the "fix first" bugs. Their sections have been removed from the other files.

| ID | Was | Now |
|----|-----|-----|
| R-01, R-02, R-03 | One-sided distances ignored, ranges collapsed to a midpoint, no validation | `src/lib/distance-plan.ts` plans a target and a window for "5", "4–8", "under 3" and "at least 6"; ranges get options of different lengths; under 0.25 mi or over 50 mi is refused; an assumed 5 mi is announced |
| R-04 | "6th Street" matched "116th Street" | `nameRefersTo` in `road-names.ts` matches whole words only |
| R-06, R-07 | Near-duplicate options; failing routes offered | `scoring/route-similarity.ts` skips options sharing 60% or more of their ground; failing alternatives are withheld when two clean options exist; a failing pick is announced as "the closest" |
| F-04 | GPX elevation by index, doubled points, unescaped text | Elevation by distance, each point once, text escaped |
| U-01 | Both layouts mounted | `useIsDesktop` mounts one layout and one map |
| U-02 | Stop button did nothing | `cancelRequest` aborts the request and hands the prompt back |
| U-03, U-04 | Mobile prompt clipped; replies hidden in the collapsed sheet | Collapsed sheet sizes to its content; it opens to half when a request starts or finishes; routes are framed above it |
| U-05 | Most warnings never shown | The card lists every note, asked-for items first; the chat names three and counts the rest |
| U-06 | Two run times | The card shows the server's estimate, the same number as the share text |
| R-21 | A "loop" could be one road run both ways, one sidewalk out and the other back | `analyzeOverlap` compares passes by distance (45 m) and direction, so the far sidewalk counts. The engine's round trips that do this are re-routed as real loops (`asTrueLoop`): out to the far point, home with the whole road discouraged |
| R-04 (extended) | "CR250" did not find "County Road 250 North" or "East 250 South"; "E Michigan" also took West Michigan | `sameRoad` in `road-names.ts` reads county roads in every spelling in the data and matches abbreviated directions; opposite directions stay apart. Used by scoring, remembered preferences and the road lookup |
| Detours (new) | Routes left a main road for a side street and rejoined it a block later, or ran into a driveway and out | `scoring/detours.ts` finds them; the request is repeated with the side trip closed (`Router`), and spurs to the engine's own turn-around points are cut out (`routing/cut-route.ts`) |
| Stop distance (new) | An 8 mi request with a restroom 4.3 mi away picked a 9.1 mi route | The pick keeps to the distance. A route that must run long to reach the stop is offered as option 2, with a note saying so. It is also shorter than before (8.6 mi, the floor) because the direct way home is now tried |

Checked with 96 unit tests, 9 GraphHopper route tests, the same fixed API requests as the review, and in the browser at desktop and phone sizes.

## Gaps closed on 2026-11-14

| ID | Now |
|----|-----|
| P-01, P-02 | "45 minutes" becomes a distance at the runner's pace; a pace stated in a prompt or set in settings is remembered and used for every run time |
| P-03, F-02 | "Tomorrow at 6am" picks that forecast hour (seven days ahead); the route says when it will be dark, with sunrise or sunset |
| P-04, U-15 | The reply describes the route that was built and shows chips of what was understood |
| R-08 | "From A to B" has a destination field; a distance that doesn't match is reported |
| R-05, R-20 | "Stay near" and avoided places are judged by where the route runs |
| R-11 | "Trails" prefers unpaved, "sidewalks" prefers footways, avoiding sidewalks or greenways works |
| R-12 | The parser no longer promises lit streets (lighting data was added the next day, below) |
| R-13 | A start moved more than 150 m to reach a path is reported |
| F-01 | Winter caveat on routes that rely on a fountain |
| F-10, G-01 | "From home" uses a saved home; place searches are centred on the map, not a fixed point |
| U-07 | Other options are drawn faintly, can be clicked on the map, and are labelled by what sets them apart |
| U-08, U-10 | Mile markers; POI dots can be tapped and have a legend |
| U-13, U-14 | Directions show the mile of each step; the empty state has clickable examples and states coverage |
| U-17, U-20 | Plain-language errors with "Try again"; a settings popover for pace and home |
| R-09 | A loop through one named place is fitted to the distance; a place too far away is said to be |
| R-10 | An out-and-back on a named trail turns around on the trail, one candidate each way |
| U-09 | Clicking the bare map sets a start pin, used whenever the request doesn't name a start |
| U-12 | The elevation chart has a cursor with mile, height and grade, mirrored by a dot on the map; it redraws on resize and no longer exaggerates flat routes |
| U-18 | One map source and one hit layer for all segments |

Checked with 104 unit tests, 9 route tests, parser requests for each new field, and one full run in the browser.

## Fixed on 2026-11-15

The "still open" list from the day before. Sections for these have been removed from the other files. R-22 was finished on 2026-11-16, below.

| ID | Was | Now |
|----|-----|-----|
| P-05 | The parser's strict tool schema was at the API's grammar limit: no field could be added | Every field is required and has a plain type, with 0, -1, `''`, `"none"` or empty lists for "not given" (normalised in `parser/normalize.ts`); unused `notes` dropped. `npm run check-parser-schema` measures the room left: 0 fields before, 5 after (adding `prefer_lit` used one). Shared `$defs` for the surface enum were tried and made it worse |
| G-03 | An out-of-region start was only caught when GraphHopper failed to snap it | `data/coverage.json` (nodes per ~5 km cell) is checked as soon as the start is geocoded: nothing else is looked up and the reply says the place is outside the map. `/api/generate-route` checks start and destination before calling the engine. A distant start match outside the map is reported as out of coverage, not "not found". Cells with under 100 nodes (bits of ways crossing the border) don't count, so Columbus OH and Detroit are refused; Chicago's Loop still passes and is left to the engine |
| R-12 | No street-lighting data | `extract-osm-data` writes `data/lit-grid.json` (ways tagged `lit=*`, ~45 m cells; 13,616 ways in Indiana). "Well-lit" sets `runner_needs.prefer_lit`, which prefers lit ground in the custom model and ranks by lit share. Lit share of the pick, 4 mi loops: Carmel 11% → 26%, downtown Indianapolis 19% → 51%, Bloomington 32% → 68%. Every dark-hour route and every lit request reports lit / unlit / unmapped shares; the parser no longer says lighting is unknown |
| R-16 | 201–218 engine calls for a request with stops; no call cap or time budget | Work runs in stages, each evaluated, and later stages run only while fewer than 3 distinct options pass every check: planned stop circles only when the loops via each stop fall short. The `Router` refuses calls past 160 or 20 s and stops repairing detours past 120 calls; stages are skipped past 10 s. A distance fit that hits the budget keeps its best route so far. Table below |
| R-22 | 20 mi from Carmel: 2 options; 5 mi west of Zionsville: 1 clean option | Loops through planned corners (a triangle or square, legs routed without reuse, spurs to corners cut) are tried before a second seed wave. Retracing that most loops from a start share (one bridge) becomes a warning when it is under 15% of the run. 20 mi from Carmel: 4–5 clean options; west of Zionsville: 2 clean. Finished the next day, below |
| F-09 | Miles only | Units (miles · feet or kilometres · metres) in settings, kept in the profile. The request carries them, so the server writes the summary, notes, warnings and highlights in that unit; the card, chips, elevation chart, directions, map markers (every km), POI labels, share text, saved routes and history follow. Pace is entered and shown per km. A bare "make it 8" is read in the runner's unit. Routing still works in miles |
| U-11 | Surfaces and POIs told apart by colour alone; no live region; icon-only header buttons; tiny legend heading | Trails dashed, sidewalks dotted, quiet streets a centre line, roads striped (an overlay, since `line-gradient` can't be dashed); trails are now brown and quiet streets violet, away from the greens and teals; railway crossings grey. POIs are icons (drop, WC, three-lamp signal, railway cross, zebra), the same ones in the legend. New replies are announced once through a status region. The elevation chart describes itself (range, total climb, biggest climb). Header buttons show their label on hover and keyboard focus. Legend heading 0.7rem |

Engine calls per request, after the change (local GraphHopper, warm):

| Request | Before | After | Options (clean) |
|---------|--------|-------|-----------------|
| 5 mi loop, Carmel | 23–25 | 23 | 5 (5) |
| 8 mi loop, Carmel | 31–36 | 31 | 3 (3) |
| 5 mi loop, west of Zionsville | 44–88 | 145 | 2 (2), was 2 (1) |
| 8 mi with restroom, west of Zionsville | 144–218 | 131 | 4 (4) |
| 8 mi with water, restroom, few stops, Carmel | 201–209 | 129 | 5 (4) |
| 20 mi loop, Carmel | 40–56 | 76 | 4 (4), was 2 |

The thin-network case costs more because it now tries harder; everything stays under the 160-call cap.

Checked with 130 unit tests, 13 route tests (four new: R-12, R-16, R-22 ×2), `tsc` and lint clean, parser requests for each changed field (including "well-lit", "under 3 miles", "never route me on 116th" and a Columbus, Ohio start), and in the browser in kilometres at desktop and phone sizes.

## Fixed on 2026-11-16

| ID | Was | Now |
|----|-----|-----|
| R-22 (rest) | West of Zionsville: 1 to 4 options depending on timing, 58–160 engine calls | Two causes. (1) The first route conversion in a process built the nearest-road index for every named way in the state, taking about 8 s of the 10 s stage budget, so later stages were often skipped; the index is now built per ~2 km tile as routes reach it (0.3 s). (2) Round trips there jump between a few loops (2.5 mi asked → 10 mi, 1.25 → 3 mi), and fitting scaled from the last try alone kept overshooting. `fitDistance` now aims between the closest short and long tries, never asks for a size it already tried, and stops a seed whose first try repeats another seed's loop; round trips far off their target skip the true-loop re-route (two calls) until they are corrected |

Same requests, measured in one process each (calls · options (clean) · time):

| Request | Before | After |
|---------|--------|-------|
| 5 mi loop, west of Zionsville | 58–138 · 1–4 · 8.8–10.4 s | 112 · 4 (4) · 3.1 s |
| 8 mi loop, west of Zionsville | 160 · 2 (2) · 9.7 s | 138 · 3 (3) · 3.6 s |
| 5 mi loop, Carmel | 63 · 3 (3) · 8.5 s | 63 · 3 (3) · 2.1 s |
| 8 mi loop, Carmel | 30 · 3 (3) · 8.2 s | 25 · 3 (3) · 1.5 s |
| 20 mi loop, Carmel | 46 · 2 (2) · 10.2 s | 90 · 3 (3) · 4.4 s |
| 6 mi loop, Bloomington | 86 · 3 (3) · 9.3 s | 76 · 3 (3) · 2.4 s |

These start from `current` location, so their seeds differ from the 2026-11-15 table, which started from a named place. Earlier measurements were also affected by the cold index whenever a process was fresh. Checked with 131 unit tests (one new: a road just across a tile edge), 13 route tests, `tsc` and lint.

## Fixed on 2026-11-20

| ID | Was | Now |
|----|-----|-----|
| Stop counts (new) | "A 14 mile loop with two restroom stops" was parsed as "a restroom", so a route passing one restroom said "No issues found" | The parser has `restroom_stops` and `water_stops` (a count above one; `check-parser-schema` now reports 3 fields of room, from 5). Stops are counted as passes at least a mile apart, so the same restroom at mile 2 and mile 10 is two and a spur to it is one. A route with fewer is ranked down and says "Only 1 restroom stop along this route (you wanted 2)"; it no longer counts as meeting the request. Loops are planned through a chain of separate stop sites (start → first → second → home another way), planned circles visit as many stops as asked, and the chip reads "2 restrooms". The 14 mi request west of Zionsville now picks a route passing two restrooms (mi 4.4 and 9.3, or 4.8 and 9.7 depending on the seed), where before every option had one or none |

| Add a stop (new) | A route short of the stops asked for could only be regenerated; a restroom 150 m off the trail didn't count and couldn't be picked | Every route carries the water and restrooms within 800 m that it doesn't pass (`nearby_stops`, one per site) and the stop types it is short of (`missing_stops`). The map shows them as faded icons when a requested stop is missing, and a legend button shows or hides them for any route. Clicking one prices a side trip first ("+0.7 mi → 15.1 mi total", with a note when that's outside the distance asked for); "Add to route" applies it. `POST /api/add-stop` rebuilds the engine route from the one on the map, leaves it at the best of a few points near the stop, routes there and back with the request's custom model, and judges the result like any generated route. Added stops appear as chips and can be removed, which re-adds the others to the route as it was before |

## Fixed on 2026-11-21

| ID | Was | Now |
|----|-----|-----|
| Stops at the ends (new) | A half marathon with two restrooms from a pin beside a park's toilets passed them at mile 0 and again at the finish, counted that as two stops and said "No issues found" | A stop counts only a few miles in and before the last stretch (`stopZones` in `route-amenities.ts`: the first 20% of the run up to 3 mi, the last 10% up to 1.5 mi). A route whose only restroom or fountain is at the ends says so and ranks as missing it; loops aren't planned through stops beside the start, and those aren't offered as nearby stops to add. "A restroom in the first 2 miles" may be early, just not at the start itself. The 13.1 mi case now picks a loop with restrooms at mi 5.1 and 10.2 |
| A-01 | No rate limits or size caps on the API; anyone could spend the Anthropic credit in a loop | `src/lib/api-guard.ts`: every API route has per-caller limits (in `src/lib/rate-limits.ts`, lowered on 2026-11-21 to: parse 20/hour and 50/day, generate 25/hour and 60/day, add-stop 60/hour, geocode 40/hour, share 10 created and 120 read per hour) and a body-size cap; the parser and the route generator also have a daily cap for everyone (`PARSE_DAILY_LIMIT`, default 2000; `ROUTE_DAILY_LIMIT`, default 3000). Prompts over 1000 characters are refused. Counts are kept in Upstash Redis when configured, so they hold across Vercel instances, else in memory. On in production, off in development unless `RATE_LIMIT=on`. There is still no sign-in |
| F-05 | Share links lived in server memory: lost on restart or deploy, and on Vercel often not found by another instance; any JSON was stored, of any size | `shared-route-store.ts` keeps them in Upstash Redis for 30 days (`SHARE_TTL_DAYS`), with the same connection as the rate limits (`redis.ts`), and in memory without it. Only routes the app could have made are stored (line features, numbers where numbers belong, under 1 MB), and only well-formed ids are looked up. A link that can't be opened says so in the chat instead of only in the console. The request behind the route (parsed parameters, start and places) travels with it when there is one, so whoever opens the link can ask for a change ("make it 6 miles"), and the link opens in a new conversation of its own; the chat that was open goes to history |
| Phone layout (U-10 in part) | The sheet covered the map legend; a collapsed sheet said nothing about the route; the route card scrolled out of view above the chat; header menus ran off the bottom of the screen; a first visit showed only a prompt box; on a short phone the half sheet had no room for the reply; sideways the sheet covered nearly the whole screen | On phones the legend is a "Legend" button above the sheet (or right of the side panel) that opens on tap, and hides while the sheet is fully open. The collapsed sheet shows the route's distance, time and options and opens on tap. The route card is pinned between the chat and the prompt, as on desktop. Header menus open as a scrolling panel along the bottom of the screen. A first visit opens the sheet halfway on the welcome. The half sheet is at least 26rem (up to 70% of the screen). The sheet's height is measured, so routes are framed above it, and opening or closing it re-frames the route. A phone on its side (landscape, under 500 px tall) gets a panel on the left instead of a bottom sheet. Checked at 375×812, 360×640 and 740×360 |

## Still open, in rough order

| ID | Problem |
|----|---------|
| R-23 | Spurs at planned stop waypoints can remain |
| R-18 | Elevation thresholds are absolute ("hilly" is unreachable in central Indiana) |
| R-17 | Failures are routed by matching message text |
| U-10 | The mobile sheet covers the map legend |

## Before any public deploy

| ID | Blocker |
|----|---------|
| A-03 | `data/` is gitignored, so a build from git ships without it (`docs/deploy.md` step 3). The worker file and `data/` are traced into the server bundle, and rate limits and share links use Redis |
