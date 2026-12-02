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

## Run with Docker

**Prerequisites:** Docker with Compose v2 (e.g. Docker Desktop).

```
docker compose up -d --build
```

Open http://localhost:3000. This starts the app and a PostgreSQL 18 database. Tables and the default accounts are created on the first request, and data is kept in the `db-data` volume across restarts. Players on the same network join through `http://<host-computer-ip>:3000` as usual.

Before real use, set your own database password and session secret. Compose reads them from your shell or from an env file. For example, add them to `.env.local` (git-ignored):

```
POSTGRES_PASSWORD=<letters and digits only, it goes into a connection URL>
SESSION_SECRET=<long random string>
```

and start with `docker compose --env-file .env.local up -d --build`. Set `PORT` the same way to serve on a port other than 3000.

PostgreSQL applies `POSTGRES_PASSWORD` only when the volume is first created. To change it later, run `ALTER USER bingo PASSWORD '...'` in the database, or start over with `docker compose down -v` (this deletes all data).

| Command | What it does |
| --- | --- |
| `docker compose logs -f app` | Follow the app's logs |
| `docker compose down` | Stop everything (data is kept) |
| `docker compose down -v` | Stop and delete the database volume |
| `docker compose exec db psql -U bingo bingo_night` | Open a SQL shell |

**Image only** (with a PostgreSQL you already have):

```
docker build -t bingo-night .
docker run -d -p 3000:3000 -e DATABASE_URL=postgres://... -e SESSION_SECRET=... bingo-night
```

Inside a container `localhost` is the container itself. To reach a PostgreSQL running on the host, use `host.docker.internal` in `DATABASE_URL` (on Linux, also pass `--add-host=host.docker.internal:host-gateway`).

## Automatic deployment

Every pull request and every push to `main` runs the [CI/CD workflow](.github/workflows/ci-cd.yml): typecheck, production build and Docker image build. When a commit on `main` passes, the workflow moves the `production` branch to it.

A Linux server running the app with Docker Compose (see "Run with Docker") can deploy each release on its own. It checks the `production` branch every 2 minutes and rebuilds the containers when it moves, so it needs no open ports and no GitHub runner. To turn this on, run once on the server, from the cloned repository:

```
git pull
sudo bash scripts/install-auto-deploy.sh
```

The server must already have `.env.local`, and its user must be in the `docker` group. If a new version fails to build, the running one stays up and the server tries again on the next check.

| Command (on the server) | What it does |
| --- | --- |
| `journalctl -u bingo-auto-deploy -f` | Follow deploys as they happen |
| `bash scripts/auto-deploy.sh` | Deploy the latest release now |
| `sudo systemctl disable --now bingo-auto-deploy.timer` | Turn automatic deployment off |

The server's checkout follows `production`, so don't edit tracked files there; local changes are discarded on the next deploy.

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
