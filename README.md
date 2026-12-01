# Bingo Night

Real-time multiplayer bingo for small venues. A manager hosts a game, players join from their phones with a 4-digit Game ID (or a join link), and numbers are called automatically or by hand, with voice in English or Amharic. Admins get revenue reports and user management.

## Features

- **Hosting** – choose the winning pattern, calling and marking modes, stake and voice language; play house cards alongside remote players; the lobby stays open between rounds.
- **Players** – join by link or Game ID, pick or create a card, automatic or manual marking, BINGO claims verified by the host.
- **Venue display** – full-screen mode with the current ball and the full 1–75 board for a TV or projector; <kbd>Space</kbd> calls the next number.
- **Admin dashboard** – stakes, prizes and profit by period and manager, a stakes-over-time chart, CSV export, per-game audit trails, user management (create, reset password, delete), prize percentage and winning-pattern settings.
- **English and Amharic** throughout.

## Run locally

**Prerequisites:** Node.js 20+ and a PostgreSQL server (tested with PostgreSQL 18).

1. Install dependencies: `npm install`
2. Create `.env.local` (git-ignored) – see [.env.example](.env.example):
   ```
   DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/bingo_night
   SESSION_SECRET=<long random string>
   ```
3. Create the database, tables and default accounts: `npm run db:setup`
4. Start the app: `npm run dev` → http://localhost:3000

Default accounts: `superadmin` / `superadmin123`, `admin` / `admin123`, `manager1` / `pass123`, `manager2` / `pass123`. Change these passwords from the admin dashboard before real use.

### Playing on a local network

The server includes its own PeerJS signalling server (`/peerjs`), so a game only needs the machine running Bingo Night: players open `http://<host-computer-ip>:3000` (or the join link shown in the lobby) on the same Wi-Fi. When the app is hosted somewhere without WebSocket support, it falls back to the public PeerJS cloud.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server (Vite + API + signalling) |
| `npm run build` | Production build into `dist/` |
| `npm start` | Run the production build (`PORT` defaults to 3000) |
| `npm run db:setup` | Create the database, tables and default accounts |
| `npm run typecheck` | TypeScript check of the whole project |

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Any hosted Postgres works (e.g. Supabase's connection string). Without it, the app runs in demo mode with the built-in accounts and nothing is saved. |
| `SESSION_SECRET` | Signs login sessions. If unset, a random one is generated per start and everyone is signed out on restart. |
| `PORT` | Server port (default 3000). |

Put machine-specific values in `.env.local`; it overrides `.env`, which is committed.

## Security

Sign-in returns a signed session token (12 hours). Every API route checks the caller's role: admins manage managers, super admins also manage admins and game rules, and managers only see their own game history. Passwords are stored as salted scrypt hashes, and repeated failed sign-ins are throttled.

## Deploying to Vercel

`api/index.ts` serves the API as a serverless function. Set `DATABASE_URL` and `SESSION_SECRET` in the project's environment variables. Serverless functions cannot hold WebSockets, so multiplayer signalling uses the public PeerJS cloud there.
