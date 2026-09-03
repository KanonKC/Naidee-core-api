# Core Service

TypeScript service that **owns the database schema** for the Event platform and serves the public read API the Frontend consumes.

## API

```bash
npm run dev
```

Starts an Express server on `PORT` (default `8091`), CORS-restricted to `FRONTEND_ORIGIN`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/events` | list events (`is_event=true`, `review_status` approved/auto_published, has a venue). Query: `from`, `to` (filters on `start_at`), `categories` (comma-separated, matches any) |
| GET | `/api/events/:id` | one event's detail, including its raw post's caption/permalink/media |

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

## Schema

Three tables, all defined in [prisma/schema.prisma](prisma/schema.prisma):

| Table | Purpose |
|---|---|
| `ig_sources` | the IG accounts being tracked, with sync state and failure counters |
| `ig_raw_posts` | raw landing data from Business Discovery, not yet normalised into events |
| `ingestion_runs` | audit log of every cron run |

`ig_raw_posts.raw_payload` keeps the untouched JSON node. When the schema grows a field we do not map today, it can be backfilled from there without re-hitting the Instagram API.

### Two indexes are hand-written SQL

Prisma cannot express either of these, so the init migration writes them directly and `schema.prisma` declares the plain-index equivalent under the same name. Prisma introspects both as ordinary indexes, so drift detection stays quiet — but if you ever regenerate these migrations, check that the generated SQL still carries the clauses:

- `idx_ig_sources_active` — `(is_active, last_synced_at NULLS FIRST)`, so never-synced sources sort to the front of the queue
- `idx_ig_raw_posts_unprocessed` — partial: `WHERE processed_at IS NULL`, so the (next phase) normaliser only ever scans unprocessed rows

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
