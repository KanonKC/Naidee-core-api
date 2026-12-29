# Core Service

TypeScript service that **owns the database schema** for the Event platform and serves the public read API the Frontend consumes.

## API

```bash
npm run dev
```

Starts an Express server on `PORT` (default `8091`), CORS-restricted to `FRONTEND_ORIGIN`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/events` | list events (`is_event=true`, `review_status` approved/auto_published, has a venue). Query: `from`, `to` (filters on `start_at`), `categories` (comma-separated, matches any), `near_transit=true` (venue has a rail station within `NEAR_TRANSIT_WALK_MIN` walking minutes, default 10). Each venue carries `nearest_station: { name, name_th, line, walk_min } \| null` and `near_transit: boolean` |
| GET | `/api/events/:id` | one event's detail, including its raw post's caption/permalink/media. Its venue also carries `nearby_stations`: every stored station within `NEAR_TRANSIT_WALK_MIN`, closest first, same shape as `nearest_station`, one entry per line at an interchange |
| POST | `/api/events/:id/reports` | a visitor says something is wrong, body `{ "topic": "venue" \| "event" }`. `201`; 30 per 10 minutes per caller |
| GET | `/api/food-places` | shops for the food map: in Bangkok, with a pin, not hidden. Query: `categories` (comma-separated, matches any of `bakery`, `ice_cream`, `dessert`, `drinks`, `cafe`, `thai`, `japanese`, `korean`, `chinese`, `western`), `near_transit=true`. `location_precision` is `building`, `street` (approximate) or `manual`. Pictures are our own copies or null. `venue` (`{ id, name, lat, lng, marker_icon }` or null) is the venue with a sticker whose radius the shop is in, never for a `street` pin |
| GET | `/api/food-places/:id` | one shop, with `nearby_stations`, its `posts` (newest first) and `source_username`. `404` when it is missing, hidden or merged |
| GET | `/api/map-config` | display settings for the public map: `{ venue_icon_size_px, day_trip_enabled }` (`VENUE_ICON_SIZE_PX`, default 32; `DAY_TRIP_ENABLED`, default true). Nothing else from the config store is public |
| POST | `/api/day-trips/plan` | Day Trip Plan A, nothing saved. Body: `{ date: "YYYY-MM-DD", start: { lat, lng, label? }, start_time: "HH:MM", end?: { lat, lng, label? } (missing = back to start), end_time?: "HH:MM", stops: [{ event_id, stay_min? }] (1 to 10), order?: "optimize" \| "as_given" }`. Returns the timeline (arrive, wait, leave, travel leg per stop), `dropped` stops with a reason, and Thai `warnings` (late, no meal stop, long walk). See "Day Trip" below |
| GET | `/api/day-trips/substitutes/:eventId?date=&exclude=` | events to go to instead on that day: same venue first, then similar category/tags within 8 km |
| POST | `/api/day-trips/alternatives` | Plan B and C, body `{ input, unavailable_event_ids }`: other stops stay, each unavailable one is swapped for its best (B) or next best (C) substitute |
| POST | `/api/day-trips` | save, body `{ title?, input }`. Returns `share_token` and, only this once, `edit_token` |
| GET | `/api/day-trips/:token` | a saved trip, for the share link |
| PUT / DELETE | `/api/day-trips/:token` | change or delete it, header `x-edit-token` |

### Admin API

Every route below needs `x-api-key: $ADMIN_API_KEY`. Only the website's server calls them: it holds the key and forwards the signed-in admin's email as `x-admin-actor`, which is recorded on runs and config changes.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/admin/pipeline/:step/run` | start `ingestion`, `filter`, `processing`, `all` (ingest then filter then process), `transit` (pull the BTS/MRT station list again) `walking` (recompute walking times from every venue and food place to its nearest stations) or `food` (read the food sources, `limit` = how many of the newest posts per source, default 50). The last three are never part of `all`. Body `{ "limit"?: number }`, not for `transit` or `walking`. `202` with `run_id`, `409` with the run already in progress |
| GET | `/api/admin/pipeline/summary` | latest and open run per pipeline step, backlog counts, next cron times, and under `transit` the station refresh: latest and open run, stations stored, when they were last pulled, venues waiting to be re-matched; `walking` has the latest and open recalculation, whose `router` says `osrm` or `haversine` (straight-line estimate); `food` has the latest and open run, the active food sources, posts still to read, shops on the map and shops waiting for a pin; `instagram_token` says whether Ingestion-Service can use Instagram (`ok`, `unusable` with a reason, `unknown`), `null` when it is unreachable or too old to say |
| GET | `/api/admin/runs` | run history across the three steps, `transit`, `walking` and `food`, newest first. Query: `step`, `status`, `trigger` (`cron`/`manual`), `before` (ISO time, for paging), `limit` |
| GET | `/api/admin/runs/:step/:id` | one run with its log lines and model call counts |
| GET | `/api/admin/runs/:step/:id/llm-calls` | the run's model calls with request, raw response and parsed result. Query: `result`, `after` (id), `limit` |
| GET | `/api/admin/posts/:id` | a raw post with its IG payload, event and every model call made for it |
| GET | `/api/admin/prompts/:hash` | a system prompt version |
| GET | `/api/admin/event-reports` | reported events, newest report first, each with its reports, all editable fields, the post, and earlier corrections. Query: `status` = `open` (default) or `closed` |
| GET | `/api/admin/event-reports/summary` | `{ open }`: how many events have an open report |
| PATCH | `/api/admin/events/:id` | correct an event and its venue in one go, body `{ "event"?: { ...fields, "venue_id"? }, "venue"?: { "id", ...fields as in PATCH /admin/venues }, "new_venue"?: { "name", "name_th"?, "address_text"?, "lat"?, "lng"? }, "note"?, "report_ids"? }`. `new_venue` creates a venue and moves the event there. `venue` must be the venue the event ends up at. `report_ids` are closed as `fixed`. Every changed field becomes a `correction_logs` row and, on the event, is never overwritten by Ingestion again (`events.edited_fields`) |
| POST | `/api/admin/events/:id/reports/dismiss` | close reports without a change, body `{ "report_ids" }` |
| GET | `/api/admin/venues` | every venue with its radius, event count and other names, plus `default_radius_m` |
| PATCH | `/api/admin/venues` | edit venues, body `{ "data": [{ "id", "name"?, "name_th"?, "address_text"?, "lat"?, "lng"?, "marker_icon"?, "radius_m"? }] }`. A rename keeps the old name as an alias; a name another venue has is a `409` with that venue in `details` |
| POST | `/api/admin/venues/merge` | fold venues into one, body `{ "target_id", "source_ids" }`. Events move, the names become aliases, the source rows are deleted and recorded in `venue_merges` |
| DELETE | `/api/admin/venues/:id/aliases/:aliasId` | forget another name of a venue |
| GET | `/api/admin/food-places` | every shop, merged ones left out, with `location_status` (`pending`, `found`, `not_found`, `no_place`, `manual`), `in_bangkok` and `is_hidden` |
| GET | `/api/admin/food-places/:id` | one shop with its posts |
| PATCH | `/api/admin/food-places/:id` | edit a shop, body `{ "name"?, "name_th"?, "branch"?, "address_text"?, "lat"?, "lng"?, "in_bangkok"?, "categories"?, "price_min"?, "price_max"?, "price_text"?, "is_hidden"? }`. A new pin also marks the shop as in Bangkok and queues it for station matching. Food runs leave an edited shop's details alone |
| POST | `/api/admin/food-places/merge` | fold one shop into another, body `{ "target_id", "source_id" }`. Its posts move, and later posts about it go to the target |
| GET | `/api/admin/ig-sources` | every row of `ig_sources` with its sync state, plus `post_count`. Beside `data`, `profile_batch_size` (`IG_PROFILE_BATCH_SIZE`, default 10) is how many sources the admin page refreshes at once |
| POST | `/api/admin/ig-sources` | add a source, body `{ "username", "is_active"?, "kind"? }` (`is_active` defaults to true). `kind` is `event` (default) or `food`: posts of a food source go to the food map and never through Filter. `201`, or `409` when the username is already a source. The account is looked up on Instagram first, through Ingestion-Service, which gives `display_name` and `profile_image_url` (our own copy). `422` with `details.code` `ig_account_not_found` when it does not exist or is not a Business or Creator account; `503` with `ig_token_rejected`, `ig_rate_limited` or `ig_unavailable` when Instagram could not be asked. Nothing is added then |
| PATCH | `/api/admin/ig-sources/:id` | edit a source, body `{ "username"?, "is_active"?, "kind"? }`. A new username is looked up on Instagram like in the row above. `kind` can only change while the source has no posts (`409` otherwise). Sync state is written by Ingestion only, except that turning a source on or changing its username clears `last_error` and `consecutive_failures`. A username another source has is a `409` |
| POST | `/api/admin/ig-sources/:id/refresh-profile` | read the display name and profile picture from Instagram again. Same `422` and `503` as adding |
| GET | `/api/admin/configs` | editable settings with their source (`admin`/`env`/`default`/`unset`), the default behind each one (`env_value`: the env var, or the code default when env has none), and what each is for; secrets masked |
| PUT | `/api/admin/configs/:key` | set an override, body `{ "value": string }`. Applied at once through Ingestion-Service; a value it rejects is rolled back with `422` |
| DELETE | `/api/admin/configs/:key` | remove the override so the env value applies |
| POST | `/api/admin/configs/:key/test` | check a candidate value (IG token against Graph API, Anthropic key against `/v1/models`, webhook by sending a test message) without saving |
| POST | `/api/admin/configs/:key/reveal` | one secret in full, body `{ "source": "admin" \| "default" }`. Needs `x-admin-actor`; an audit row is written before the value is returned, and the value is never logged |
| GET | `/api/admin/configs/audit` | who changed or revealed which key, when (never the value) |
| POST | `/api/admin/ig-token/exchange` | turn a Graph API Explorer token into a 60-day one, body `{ "token" }`, with `META_APP_ID` and `META_APP_SECRET`. Returns `{ access_token, expires_at, missing_permissions }` (the last two `null` when Meta did not say) and saves nothing: `PUT /api/admin/configs/IG_ACCESS_TOKEN` puts it into use. `422` with `details.code` `meta_app_not_configured` or `meta_rejected` (plus `meta_code`), `503` `meta_unavailable`. The tokens are never logged |
| POST | `/api/admin/travel/matrix` | travel time between 2 to 12 points for Day Trip, body `{ "points": [{ "lat", "lng", "venue_id"? }] }`. Each pair gives the faster of walking (OSRM when `OSRM_BASE_URL` is set, else straight line ×1.3 at 80 m/min) and rail via `transit_links` (500 m/min, 4 min boarding, 4 min per change), with the legs. Points with a `venue_id` use its stored station walks |

Admin settings live in `app_configs` and are read by Ingestion-Service ahead of its env vars. Secrets are AES-256-GCM encrypted with `CONFIG_ENCRYPTION_KEY`, which both services must share. The editable keys are listed in `src/admin/config-keys.ts` and must match Ingestion-Service's `internal/config/overrides.go`, except the ones core-api reads itself (`owner: "core-api"`, now `NEAR_TRANSIT_WALK_MIN`, `VENUE_ICON_SIZE_PX`, `DAY_TRIP_ENABLED`, `IG_PROFILE_BATCH_SIZE`, `META_APP_ID` and `META_APP_SECRET`), which `src/libs/live-config.ts` handles here. Env secrets are only visible to Ingestion-Service, so revealing a default asks it for the value encrypted with the same key.

Admin env vars: `INGESTION_BASE_URL` (internal URL of Ingestion-Service, `http://naidee-ingestion-service:8082` on the shared `naidee-network`), `INGESTION_ADMIN_API_KEY` (its `ADMIN_API_KEY`), `CONFIG_ENCRYPTION_KEY` (`openssl rand -base64 32`). Optional: `META_APP_ID`, `META_APP_SECRET`, better set from the admin page.

### Correction log

`correction_logs` keeps one row per field an admin changed, from the report inbox or the Venues page: `old_value`, `new_value`, what the model had answered (`ai_value`), and the post it read (`caption`, `posted_at`). `origin` tells whose mistake it was: `ai`, `geocoder` (pin and address), `system` (publishing rules) or `admin` (an earlier correction). To collect examples for the extraction prompt:

```sql
SELECT field, caption, posted_at, ai_value, new_value, note
FROM correction_logs
WHERE origin = 'ai' AND prompt_hash IS NOT NULL
ORDER BY created_at DESC;
```

## Day Trip

All planning runs here (Kanon's decision). An admin switches the whole feature on or off with `DAY_TRIP_ENABLED` (admin settings, group ฟีเจอร์; default on): off, every `/api/day-trips` call answers 503 and the website hides it. No login: a saved trip is a row in `day_trips`, readable by its random `share_token`; the edit token is kept only as a sha256 hash.

- **Time window per stop** comes from the event alone (no venue opening hours): its start/end time of day on the trip date, in Bangkok time. Unknown times = any time that day. A one-day event of 3 hours or less with a start time is a show: the default stay is all of it, arriving after the start gives a warning, and without an end you must arrive within 30 min. Anything else defaults to 60 min, adjustable per stop.
- **Order**: a DP over (visited set, last stop) that fits the most stops, then gets back earliest. Waiting for a stop to open is allowed. `as_given` keeps the user's order and leaves out what does not fit.
- **Travel** from `TravelTimeService`: walking (OSRM or straight line) or BTS/MRT when that saves 5 min or more.
- **No meal warning** when at least an hour of 11:00 to 14:00 or 17:00 to 20:00 is on the trip and no stop looks like food (category `market`, or food words in the title or tags).
- Public endpoints are rate limited in memory per caller (`cf-connecting-ip`, then `x-forwarded-for`): planning 30 a minute, saving 60 an hour.

## Why schema ownership lives here

[Ingestion-Service](../Ingestion-Service) (Go) reads and writes these tables but never migrates them. One service owning DDL keeps migration history in a single place and lets the ingestion database user hold write rights without DDL rights.

## Setup

```bash
npm install
```

Copy `.env.example` to `.env` and point `DATABASE_URL` at a role that can create tables.

```bash
npm run prisma:generate
```

## Migrations

```bash
npm run prisma:deploy
```

That applies every pending migration — this is the command to run in CI and before deploying Ingestion-Service.

For local schema work:

```bash
npm run prisma:migrate     # prisma migrate dev — creates a new migration from schema.prisma
npm run prisma:status      # show what has and has not been applied
npm run prisma:studio      # browse the data
```

## Seeding

```bash
npm run prisma:seed
```

Upserts a starter Instagram whitelist into `ig_sources` (Bangkok art/culture venues on Business or Creator accounts, which is what Business Discovery requires). Safe to re-run.

The seed reads `DATABASE_URL` from `.env` and refuses to run without it. If it ever exits with that message, seeding silently into the wrong database is what it just prevented — an empty `ig_sources` shows up downstream as an ingestion run with `sources_total = 0`.

## Merging duplicate venues

Ingestion treats a location inside a venue's radius (`venues.radius_m`, or the `VENUE_DEFAULT_RADIUS_M` setting, 10 m) as that venue. That applies to new posts only. `venues:merge` does the same for rows that already exist:

```bash
npm run venues:merge -- --csv plan.csv                # show and save what would merge
npm run venues:merge -- --approved plan.csv           # compare with a reviewed plan
npm run venues:merge -- --approved plan.csv --apply   # merge the reviewed pairs, nothing else
npm run venues:merge -- --undo 12                     # put one merged venue back
```

Set the radius of the large venues first (admin Venues page): a venue with its own radius takes in what lies inside it and is never merged away itself. In the container, run `node build/src/scripts/merge-venues.js` with the same options.

The merge reads the admin value of `VENUE_DEFAULT_RADIUS_M`. An env var of that name set only on Ingestion-Service is not visible here.

## Schema

All defined in [prisma/schema.prisma](prisma/schema.prisma):

| Table | Purpose |
|---|---|
| `ig_sources` | the IG accounts being tracked, with sync state and failure counters |
| `ig_raw_posts` | raw landing data from Business Discovery, not yet normalised into events |
| `ingestion_runs` | audit log of every ingestion cron run |
| `filter_runs` | audit log of every filter cron run |
| `processing_runs` | audit log of every processing cron run |
| `venues` | physical locations events happen at |
| `venue_aliases` | other names of a venue, from renames, merges and location matches. Ingestion looks a name up here before geocoding it |
| `venue_merges` | one row per merged venue, with a snapshot to undo it |
| `events` | one structured event extracted from one raw post |
| `transit_stations` | Bangkok rail stations (BTS, MRT, ARL, SRT Red, monorails), one row per station per line. Written by Ingestion from OpenStreetMap |
| `venue_transit` | the nearest stations to each venue (3 by default) with walking minutes, one row per line at an interchange. Written by Ingestion; `venues.transit_tagged_at IS NULL` queues a venue for (re)tagging, and `PATCH /admin/venues` clears it when lat/lng change |
| `transit_links` | how the rail network joins up, for route planning: `ride` = neighbouring stations on one line (from the OSM route order), `transfer` = stations on two lines within 400 m. Each pair stored once, read as two-way. Rewritten by Ingestion with every station refresh |
| `food_places` | shops of the food map, one row per branch. `name_key` + `branch_key` is what later posts are matched on; `merged_into_id` leads them to the shop it was merged into |
| `food_place_posts` | which posts talk about which shop |
| `food_place_transit` | same as `venue_transit`, for shops |
| `food_runs` | audit log of every food run |
| `day_trips` | saved Day Trips: `share_token` (public link), `edit_token_hash`, `trip_date`, the request (`input`) and the plan made when saved (`plan`) |

`ig_raw_posts.raw_payload` keeps the untouched JSON node. When the schema grows a field we do not map today, it can be backfilled from there without re-hitting the Instagram API.

`ig_raw_posts` carries two nullable columns that drive the Ingestion-Service pipeline, and the order matters: `is_event` is Filter's verdict (NULL = not judged yet) and `processed_at` is Processing's stamp (NULL = not extracted yet). Processing only ever looks at `is_event = true AND processed_at IS NULL`, so a post Filter rejected never reaches it. Ingestion resets both when a caption changes.

### Indexes on the queue columns

The three columns the pipeline scans on each carry a plain b-tree index:

- `idx_ig_sources_active` — `(is_active, last_synced_at)`, for picking the next sources to sync
- `idx_ig_raw_posts_unprocessed` — `(processed_at)`, for Processing's pending queue
- `idx_ig_raw_posts_is_event` — `(is_event)`, for Filter's pending queue

These are plain, not partial. Postgres would serve `IS NULL` scans more cheaply from a partial index, but Prisma cannot express one, and the schema is Prisma's to own — so if these ever become a bottleneck the fix is a hand-written migration plus a note here, not a `schema.prisma` change.

## Layout

Mirrors `blaze-backend`:

```
prisma/schema.prisma      the schema of record
prisma/migrations/        migration history
prisma/seed.ts            ig_sources whitelist seed
src/config/, src/config.ts  typed Configurations + env loader
src/constants/             Environment enum
src/errors/                TError hierarchy
src/libs/                  prisma and winston singletons
src/logging/logger.ts      TLogger with Layer enum
src/controllers/           Express request handlers
src/services/               validation + response shaping
src/repositories/          Prisma queries
src/routes/                 mounts controllers under /api
src/middleware/             error-handler maps TError -> HTTP response
src/index.ts                bootstrap; verifies the database, starts the HTTP server
```
