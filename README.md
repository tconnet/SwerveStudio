# Swerve Studio

Ingest, monitor and schedule content on Frequency. Database: Supabase (Postgres).

## Web app (Next.js)

Read-only views of the database: titles, series, licensors and archived titles,
with search, filters and detail pages.

```bash
npm run dev    # http://localhost:3000
```

Needs in `.env`: `SUPABASE_URL` and `SUPABASE_SECRET_KEY` (Supabase dashboard →
Project Settings → API Keys → Secret key). The key is only used on the server and
never sent to the browser. There is no login yet, so only run it locally.

This project uses Next.js 16 with Cache Components: pages that read data render
those parts inside `<Suspense>`, and queries in `lib/queries.ts` always run per request.

## Database setup (one time)

1. Create a project named `swerve-studio` at https://supabase.com and save the database password.
2. In the project, click **Connect** and copy the **Session pooler** connection string.
3. Paste it into `.env` as `SUPABASE_DB_URL`, with your password in place of `[YOUR-PASSWORD]`.
   `.env` is git-ignored. Never commit it.
4. Apply the migrations:

   ```bash
   npm run db:push
   ```

## Working with the schema

- Every schema change is a SQL file in `supabase/migrations/`, applied in timestamp order.
- New migration: `npm run db:new -- <name>`
- See which migrations are applied: `npm run db:status`
- View and edit data in the browser: Supabase dashboard → **Table Editor**.

## Importing from the Master Tracker

The one-time Master Tracker → database copy is not part of this project; it lives in a separate local-only folder.

## Keep-alive

Free Supabase projects pause after 7 days without database activity.
The `heartbeat` migration schedules a daily pg_cron job that updates `public.heartbeat`,
so the project stays active. Check the last beat with:

```sql
select beat_at from public.heartbeat;
```
