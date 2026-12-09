# Night Games

Real-time multiplayer bingo, in two versions that ship together. Only one is served to players at a time, and a Super Admin can switch between them at any moment ([Choosing a version](#choosing-a-version)).

- **Version 1 - venue games.** A manager hosts a game, players join from their phones with a 4-digit Game ID (or a join link), and numbers are called automatically or by hand, with voice in English or Amharic. Admins get revenue reports and user management.
- **Version 2 - game hubs and coins.** Players register, see who is online, create or join game hubs and play for Night Games coins. The server calls the numbers, detects winners and pays out from a tamper-evident coin ledger. Admins approve coin purchases and returns from the admin console at `/admin`.

## Features (version 1)

- **Hosting** – choose the winning pattern, calling and marking modes, stake and voice language; play house cards alongside remote players; the lobby stays open between rounds.
- **Players** – join by link or Game ID, pick or create a card, automatic or manual marking, BINGO claims verified by the host.
- **Venue display** – full-screen mode with the current ball and the full 1–75 board for a TV or projector; <kbd>Space</kbd> calls the next number.
- **Admin dashboard** – stakes, prizes and profit by period and manager, a stakes-over-time chart, CSV export, per-game audit trails, user management (create, reset password, delete), prize percentage and winning-pattern settings.
- **English and Amharic** throughout.

## Features (version 2)

- **Player accounts** - register with a name and password; phone and email are optional. An email is confirmed with a magic link, and a confirmed email can also be used to sign in (by password or by emailed link).
- **Live lobby** - open game hubs and online players update in real time. Filter hubs by stake. Join public hubs directly, ask to join private ones, or invite online players to your hub.
- **Game hubs** - the creator picks the stake, winning pattern, player limit, calling speed and whether the hub starts by itself when full. Each player gets a unique card (they can change it a few times before the start). At most 5 open hubs can exist per stake amount (configurable); once that is reached, players join one of those.
- **Your own cards** - players design bingo cards and keep them in **My cards**. For every game they pick a system card (generated fresh by the server), one of their saved cards, or a custom card made just for that game (optionally saved). Cards must be valid 75-ball cards and no two players in a hub may hold the same card. Because the draw is fixed before anyone joins, picking your own numbers gives no advantage. A Super Admin can turn custom cards off and set how many cards a player can keep.
- **Server-run games** - the server calls the numbers and checks every card after each call. Everyone who completes the pattern on the same number splits the prize, so a slow tap or a dropped connection never costs a win.
- **Provably fair draws** - the draw order comes from a secret seed whose SHA-256 hash is shown before the game. The seed is revealed at the end, and the "Verify fairness" button recomputes the whole draw in the browser.
- **Coins** - every new player gets 100 coins (configurable). Stakes are held in escrow until the game ends; the winner(s) get the pot minus a house fee (10% by default) that goes to the admin vault. Players buy coins by sending a request that an admin approves, and can return coins to the vault the same way (a return needs a written remark, e.g. how the player wants to be paid). The signup bonus can be staked but never returned. Winnings and purchased coins can be returned; a Super Admin chooses which.
- **Dama** - Ethiopian checkers against another player online (free or for coins), or against the computer.
- **Karta** - the Ethiopian rummy games Konker and Seka for 2-5 players, online or against 1-4 computer players.
  - **Konker** is played with two decks and four jokers. A player's first melds must be worth at least 41 points. Once a player has opened, they can lay off on anyone's melds and swap a joker for the exact card it stands for. Going out with all 14 cards at once is a clean Konker.
  - **Seka** is played with one deck and no jokers. There is no opening minimum, and you lay off only on your own melds.
  - **Table options:**
    - the table creator chooses one round or elimination at 100, 200 or 300 points;
    - Konker can add a called wild (a rank and colour) and table policing, where other players can call out a broken rule;
    - Seka can play aces high.
  - **Online tables** can be public or private (joined with a code). Players can invite others who are online, and a turn timer keeps the game moving. A table can be free or for coins: every seat stakes the same amount, and the winner takes the pot minus the house fee (a tie splits it). A Super Admin can switch coin tables on or off in the admin console.
  - **Computer games** are kept on the device, with easy, medium and hard opponents.
- **Admin console** (`/admin`, staff accounts) - overview of the coin supply, a queue of purchase and return requests, player search with every coin movement of a player, suspend/reactivate, live and past hubs (with cancel and refund), the full ledger with an integrity check, economy settings, an audit log and the version switch.
- **English and Amharic** throughout, and the 3D Night Games coin in the wallet.

## Choosing a version

| How | Effect |
| --- | --- |
| `npm run dev:v1` / `npm run dev:v2` (or `npm run start:v1` / `start:v2`, or `--app-version=v2` on any start command) | Starts in that version. Overrides everything below until the next restart. |
| Super Admin: **Version** tab of the admin console, or **Settings** in the v1 dashboard | Switches immediately for everyone, without a restart. The choice is saved and used on later starts. **Use server default** clears it. |
| `APP_VERSION=v1` or `v2` (environment or `.env.local`) | The server default when nothing above applies. |
| Nothing set | v1 |

The startup log prints the active version and where it came from. Switching from v2 to v1 while hubs are open or running asks for confirmation, then cancels those hubs and refunds every stake. Players connected to v2 are sent back to the start page. The admin console at `/admin` stays available in both versions, so pending coin requests can still be reviewed while v1 is active.

Version 2 needs PostgreSQL and the Node server (`npm run dev`, `npm start` or Docker): it uses WebSockets, so it cannot run on serverless hosting such as Vercel. There, the app always serves v1.

## How coins are protected

All coin movements go through a double-entry ledger in PostgreSQL. A coin can only come into existence from the issuance account, through a signup bonus, an approved purchase or a Super Admin credit (each recorded with who did it and why). Every coin a player holds can therefore be traced back to one of those.

- **The database enforces the rules itself.** Balances change only through ledger entries, ledger history cannot be updated or deleted, every transaction must sum to zero, and no player, escrow or vault balance can go below zero. A bug or a stray SQL statement fails instead of quietly creating or losing coins.
- **Tamper evidence.** Each ledger transaction is signed with an HMAC of its contents and the previous transaction's signature (`LEDGER_SECRET`). The integrity check (admin console, Ledger tab) re-verifies the chain, every balance, the escrow of live hubs and the held coins of pending returns.
- **No double spending.** Coin movements are serialized, stakes are taken in the same database transaction that seats the player, and requests carry idempotency keys, so a double click or a retried request moves coins once.
- **Held returns.** Coins in a pending return request move to a hold account immediately, so they cannot be staked while an admin reviews the request.
- **Limits and approvals.** Minimum and maximum amounts, pending-request limits, a daily return limit, Super Admin approval above a threshold, registrations per IP per day, and rate limits on sign-in and other actions. Every admin action is written to an append-only audit log.

## Admin console (version 2)

Open `http://localhost:3000/admin` and sign in with a staff account (`admin` or `superadmin`; managers are not allowed). Admins review coin requests, look up players and their coin movements, suspend accounts and cancel hubs. Super Admins also see the ledger and its integrity check, can adjust balances or issue coins to the vault (always with a reason), edit every economy rule (signup bonus, house fee, stake options, open hubs per stake, player limits, timeouts, call speeds, custom cards and saved-card limit, purchase and return limits, which coins are returnable, payment instructions, maintenance pause) and switch the app version.

## Run locally

**Prerequisites:** Node.js 20+ and a PostgreSQL server (tested with PostgreSQL 18).

1. Install dependencies: `npm install`
2. Create `.env.local` (git-ignored) – see [.env.example](.env.example):
   ```
   DATABASE_URL=postgres://postgres:YOUR_PASSWORD@localhost:5432/bingo_night
   SESSION_SECRET=<long random string>
   ```
3. Create the database, tables and default accounts: `npm run db:setup`
4. Start the app: `npm run dev` → http://localhost:3000 (or `npm run dev:v2` to start in version 2)

Default accounts: `superadmin` / `superadmin123`, `admin` / `admin123`, `manager1` / `pass123`, `manager2` / `pass123`. The Super Admin cannot change their own password, so on a server set `SUPERADMIN_PASSWORD` before the first start instead: the new database then gets only `superadmin`, with that password. In version 2, players create their own accounts on the start page; staff use these accounts at `/admin`.

Without `SMTP_HOST`, magic-link emails are printed to the server log, so you can open the link from there while developing.

### Sending real email (version 2)

Confirmation and sign-in links go out over SMTP. Add the settings to `.env.local` and restart; the startup log then shows `Email: SMTP ready (...)`, or the reason the server could not log in. A production server without SMTP sends nothing (it never prints links to its log).

| Provider | Settings |
| --- | --- |
| Gmail (turn on 2-step verification, then create an app password at myaccount.google.com/apppasswords) | `SMTP_HOST=smtp.gmail.com` `SMTP_PORT=587` `SMTP_USER=you@gmail.com` `SMTP_PASS=<16-letter app password>` `SMTP_FROM="Night Games <you@gmail.com>"` |
| Brevo (free tier) | `SMTP_HOST=smtp-relay.brevo.com` `SMTP_PORT=587` `SMTP_USER=<SMTP login>` `SMTP_PASS=<SMTP key>` `SMTP_FROM="Night Games <a verified sender>"` |
| Any other provider (SendGrid, Mailgun, Amazon SES, your host) | Its SMTP host, port 587 (or 465 with `SMTP_SECURE=true`), username and password |

Also set `APP_BASE_URL` to the address players open (e.g. `http://192.168.1.10:3000` on a LAN, or your domain). Links in emails use it, so a link opened on a phone must not point to `localhost`.

### Playing on a local network

The server includes its own PeerJS signalling server (`/peerjs`), so a game only needs the machine running Night Games: players open `http://<host-computer-ip>:3000` (or the join link shown in the lobby) on the same Wi-Fi. When the app is hosted somewhere without WebSocket support, it falls back to the public PeerJS cloud.

## Run with Docker

**Prerequisites:** Docker with Compose v2 (e.g. Docker Desktop).

```
docker compose up -d --build
```

Open http://localhost:3000. This starts the app and a PostgreSQL 18 database. Tables and the default accounts are created on the first request, and data is kept in the `db-data` volume across restarts. Players on the same network join through `http://<host-computer-ip>:3000` as usual.

Before real use, set your own database password, session secret and ledger secret. Compose reads them from your shell or from an env file. For example, add them to `.env.local` (git-ignored):

```
POSTGRES_PASSWORD=<letters and digits only, it goes into a connection URL>
SESSION_SECRET=<long random string>
LEDGER_SECRET=<another long random string, never changed>
SUPERADMIN_PASSWORD=<used once, when the database is created>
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

## Deploy on an Ubuntu server

These steps run the app with Docker Compose on Ubuntu 22.04 or 24.04. Building the image needs about 2 GB of memory; on a smaller server, add swap first.

1. Install Docker and let your account use it (sign out and back in afterwards):

   ```
   curl -fsSL https://get.docker.com | sudo sh
   sudo usermod -aG docker $USER
   ```

2. Get the code: `git clone <repository-url> bingo-night && cd bingo-night`

3. Create `.env.local` with random secrets, before the first start:

   ```
   cat > .env.local <<EOF
   POSTGRES_PASSWORD=$(openssl rand -hex 16)
   SESSION_SECRET=$(openssl rand -hex 32)
   LEDGER_SECRET=$(openssl rand -hex 32)
   SUPERADMIN_PASSWORD=$(openssl rand -base64 12)
   APP_VERSION=v2
   APP_BASE_URL=http://<server-ip>:3000
   EOF
   chmod 600 .env.local
   grep SUPERADMIN_PASSWORD .env.local
   ```

   Note the `SUPERADMIN_PASSWORD`, add the `SMTP_*` settings (see [Sending real email](#sending-real-email-version-2)), and keep a copy of the file somewhere safe: without `LEDGER_SECRET` the coin ledger can no longer be verified.

4. Start it and check the log for `App version: v2` and the `Email:` line:

   ```
   docker compose --env-file .env.local up -d --build
   docker compose logs -f app
   ```

   Open `http://<server-ip>:3000` (on a cloud server, also allow TCP port 3000 in the provider's firewall). Sign in at `/admin` as `superadmin` and add the other staff accounts from the dashboard.

5. To update: `git pull`, then the `up -d --build` command again. Running games resume after the restart. Or turn on [automatic deployment](#automatic-deployment).

**HTTPS with a domain.** Point the domain's DNS `A` record at the server and install [Caddy](https://caddyserver.com/docs/install) (`sudo apt install caddy` on Ubuntu 24.04). It gets the certificate itself and passes WebSockets through. Put this in `/etc/caddy/Caddyfile` and run `sudo systemctl reload caddy`:

```
bingo.example.com {
    reverse_proxy 127.0.0.1:3000
}
```

Then set `APP_BASE_URL=https://bingo.example.com`, `TRUST_PROXY=1` and `BIND_ADDRESS=127.0.0.1` in `.env.local` and run the `up -d` command again. `BIND_ADDRESS` closes port 3000 to the outside, so players only come in over HTTPS.

**Put it on the internet (Cloudflare Tunnel).** This works from any network, even a VM at home behind a router, with no open ports or public IP address. You need a free Cloudflare account and a domain that uses Cloudflare's nameservers.

1. In the Cloudflare dashboard, go to **Zero Trust → Networks → Tunnels → Create a tunnel**, choose **Cloudflared**, name it, and copy the token from the install command (the long text after `--token`).
2. Under **Public hostnames**, add e.g. `bingo.example.com` with service type `HTTP` and URL `app:3000`.
3. Add to `.env.local`, then run the `up -d` command again:

   ```
   COMPOSE_PROFILES=tunnel
   CLOUDFLARE_TUNNEL_TOKEN=<token>
   APP_BASE_URL=https://bingo.example.com
   TRUST_PROXY=1
   ```

The tunnel container keeps running across restarts and deploys. Cloudflare provides HTTPS and passes WebSockets through. To try it without a domain, run `docker run --rm --network bingo-night_default cloudflare/cloudflared:latest tunnel --no-autoupdate --url http://app:3000`: it prints a random `https://….trycloudflare.com` address that lasts until you stop it (set `APP_BASE_URL` to it for email links to work).

**Staff passwords.** Change them before the server is reachable from the internet. The Super Admin's password (which the dashboard cannot change) and any other staff account's are set with `docker compose exec app node scripts/set-staff-password.cjs superadmin`, which asks for the new password.

**Backups.** The database holds every coin balance. Copy a dump off the server regularly, for example daily from cron:

```
docker compose exec -T db pg_dump -U bingo bingo_night | gzip > ~/bingo-$(date +%F).sql.gz
```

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
| `npm run dev` | Development server (Vite + API + signalling) in the configured version |
| `npm run dev:v1` / `npm run dev:v2` | Development server started in version 1 / version 2 |
| `npm run build` | Production build into `dist/` |
| `npm start` | Run the production build (`PORT` defaults to 3000) |
| `npm run start:v1` / `npm run start:v2` | Run the production build in version 1 / version 2 |
| `npm run db:setup` | Create the database, tables and default accounts |
| `npm run typecheck` | TypeScript check of the whole project |
| `npm test` | Version 2 tests against PostgreSQL (ledger, wallet, hubs, game engine, HTTP + WebSocket) |

### Tests

`npm test` creates a throwaway database per test file (`bingo_night_test_*`) on the PostgreSQL server in `TEST_DATABASE_URL`, or in `DATABASE_URL` if that is unset, and never touches the database named in the URL. The database user needs permission to create databases. CI runs the same suite against PostgreSQL 18 before every release.

## Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string. Any hosted Postgres works (e.g. Supabase's connection string). Without it, the app runs in demo mode with the built-in accounts and nothing is saved. |
| `SESSION_SECRET` | Signs login sessions. If unset, a random one is generated per start and everyone is signed out on restart. |
| `PORT` | Server port (default 3000). |
| `SUPERADMIN_PASSWORD` | Set on a server before the first start: a new database gets only the `superadmin` account, with this password (10+ characters), instead of the demo accounts. Used only when the database is created. |
| `BIND_ADDRESS` | Docker Compose only: `127.0.0.1` serves the app to the same machine only, behind a reverse proxy such as Caddy. |
| `APP_VERSION` | `v1` or `v2`: the version served when nothing else picks one (see [Choosing a version](#choosing-a-version)). |
| `LEDGER_SECRET` | Signs the coin ledger so tampering is detected. **Set it before real use and never change it** (to rotate, move the old value to `LEDGER_PREVIOUS_SECRETS`). Falls back to `SESSION_SECRET`. |
| `APP_BASE_URL` | Public address used in emailed links, e.g. `https://bingo.example.com`. Required in production. |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Outgoing email for magic links. Without `SMTP_HOST`, links are printed to the server log. |
| `TRUST_PROXY` | Behind a reverse proxy, the number of proxies (usually `1`), so rate limits and the audit log see players' real IP addresses. |
| `TEST_DATABASE_URL` | PostgreSQL server used by `npm test` (defaults to `DATABASE_URL`). |

Put machine-specific values in `.env.local`; it overrides `.env`, which is committed.

## Security

Sign-in returns a signed session token (12 hours). Every API route checks the caller's role: admins manage managers, super admins also manage admins and game rules, and managers only see their own game history. Passwords are stored as salted scrypt hashes, and repeated failed sign-ins are throttled.

Version 2 player sessions are random tokens stored hashed on the server (30 days). Signing out, changing the password or a suspension ends them. Player and staff tokens are not interchangeable. Magic links are single-use, expire (15 minutes to sign in, 24 hours to confirm an email) and are only built from `APP_BASE_URL` in production. Players only ever see their own card; other cards are shown only for the winners once a game is over.

Version 2 keeps its game state in the database and runs one game engine per server process, so run a single app instance (as the Docker setup does). Running games resume after a restart.

## When something goes wrong

- **No internet, or the server is down.** A page opened or reloaded in that state shows a Night Games page (English and Amharic) instead of the browser's error. It keeps checking and opens the app by itself when the server answers. This page comes from a service worker, which browsers allow only on `https://` and `localhost`, so a plain-HTTP LAN address shows the browser's own error instead. Inside the open app, a banner says when you are offline or the server is not answering, and when you are back.
- **Accidental reloads.** Pull-to-refresh and double-tap zoom are off. While you are in a running Bingo game, a live Dama match or Karta table, or hosting or playing a v1 game, the browser asks before reloading or closing the tab. Games run on the server, so after a reload you are back in your game; manual Bingo marks are kept for that tab.
- **Flaky network.** Requests time out instead of hanging. Reads, and coin requests that carry an idempotency key, retry by themselves, and the game socket reconnects with backoff.
- **Server problems.** If PostgreSQL is unreachable, the API answers `503` ("try again") rather than a generic error, and players are never signed out because of it. Stray errors in background tasks are logged without stopping the server. A crash shuts down cleanly and exits, so Docker (`restart: unless-stopped`) starts it again and games resume.
- **Health check.** `GET /api/health` answers `200 {"ok":true,"db":"up"}`, or `503` when the database cannot be reached. Point an uptime monitor at it.

## Deploying to Vercel

`api/index.ts` serves the API as a serverless function. Set `DATABASE_URL` and `SESSION_SECRET` in the project's environment variables. Serverless functions cannot hold WebSockets, so multiplayer signalling uses the public PeerJS cloud there, and only version 1 is available.
