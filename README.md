<div align="center">
<img width="1200" height="475" alt="GHBanner" src="https://ai.google.dev/static/site-assets/images/share-ais-513315318.png" />
</div>

# Run and deploy your AI Studio app

This contains everything you need to run your app locally.

View your app in AI Studio: https://ai.studio/apps/8e5b0336-65e7-436c-b446-5f28e1835e2e

## Run Locally

**Prerequisites:** Node.js 20+ and a local PostgreSQL server (tested with PostgreSQL 18)

1. Install dependencies:
   `npm install`
2. Create `.env.local` (git-ignored) with your database connection string — see [.env.example](.env.example):
   `DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/bingo_night`
3. Create the database, its tables and the default accounts:
   `npm run db:setup`
4. Run the app at http://localhost:3000:
   `npm run dev`

Default accounts: `superadmin` / `superadmin123`, `admin` / `admin123`, `manager1` / `pass123`, `manager2` / `pass123`.

The same backend works with any hosted PostgreSQL (e.g. Supabase) by pointing `DATABASE_URL` at it.
