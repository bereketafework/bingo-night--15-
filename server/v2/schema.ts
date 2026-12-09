// Version 2 database schema, applied as numbered migrations.
//
// The coin ledger protects itself at the database level, so even a bug in the
// application (or a stray SQL statement) cannot create or destroy coins quietly:
//   - account balances change only through ledger entries (trigger-maintained);
//   - ledger transactions and entries are append-only (no UPDATE/DELETE/TRUNCATE);
//   - every ledger transaction must sum to zero (checked at COMMIT);
//   - player, escrow and vault balances can never go negative (CHECK constraint).
// On top of that each transaction is chained with an HMAC (see ledger.ts), so
// edits made by someone with direct database access are detected by the
// integrity check.
import { pool } from './db';

const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'players, sessions, ledger, hubs, requests, config, audit',
    sql: `
-- Players -------------------------------------------------------------------
CREATE TABLE v2_players (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name              TEXT NOT NULL,
  name_key          TEXT NOT NULL UNIQUE,
  password_hash     TEXT NOT NULL,
  email             TEXT,
  email_verified_at TIMESTAMPTZ,
  phone             TEXT,
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  status_reason     TEXT,
  bonus_pending     BOOLEAN NOT NULL DEFAULT false,
  registration_ip   TEXT,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at      TIMESTAMPTZ
);
CREATE UNIQUE INDEX v2_players_verified_email_uniq ON v2_players (email) WHERE email_verified_at IS NOT NULL;
CREATE INDEX v2_players_registration_ip_idx ON v2_players (registration_ip, created_at);
CREATE INDEX v2_players_created_idx ON v2_players (created_at DESC);

CREATE TABLE v2_sessions (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id    UUID NOT NULL REFERENCES v2_players(id) ON DELETE CASCADE,
  token_hash   TEXT NOT NULL UNIQUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_used_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip           TEXT,
  user_agent   TEXT,
  revoked_at   TIMESTAMPTZ
);
CREATE INDEX v2_sessions_player_idx ON v2_sessions (player_id);

CREATE TABLE v2_email_tokens (
  token_hash TEXT PRIMARY KEY,
  player_id  UUID NOT NULL REFERENCES v2_players(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  purpose    TEXT NOT NULL CHECK (purpose IN ('verify', 'login')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ
);
CREATE INDEX v2_email_tokens_player_idx ON v2_email_tokens (player_id, created_at DESC);

-- Ledger --------------------------------------------------------------------
CREATE TABLE v2_accounts (
  id             BIGSERIAL PRIMARY KEY,
  code           TEXT NOT NULL UNIQUE,
  owner_type     TEXT NOT NULL CHECK (owner_type IN ('player', 'system', 'hub')),
  owner_id       TEXT,
  kind           TEXT NOT NULL CHECK (kind IN ('bonus', 'purchased', 'winnings', 'held', 'escrow', 'issuance', 'vault')),
  balance        BIGINT NOT NULL DEFAULT 0,
  allow_negative BOOLEAN NOT NULL DEFAULT false,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT v2_accounts_non_negative CHECK (allow_negative OR balance >= 0)
);
CREATE INDEX v2_accounts_owner_idx ON v2_accounts (owner_type, owner_id);
CREATE INDEX v2_accounts_kind_idx ON v2_accounts (kind);

CREATE SEQUENCE v2_ledger_tx_id_seq;
CREATE TABLE v2_ledger_tx (
  id              BIGINT PRIMARY KEY,
  tx_type         TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  reference_type  TEXT,
  reference_id    TEXT,
  actor_type      TEXT NOT NULL CHECK (actor_type IN ('system', 'player', 'staff')),
  actor_id        TEXT,
  actor_name      TEXT,
  memo            TEXT,
  created_at      TIMESTAMPTZ NOT NULL,
  key_id          TEXT NOT NULL,
  prev_hash       TEXT NOT NULL,
  hash            TEXT NOT NULL UNIQUE
);
ALTER SEQUENCE v2_ledger_tx_id_seq OWNED BY v2_ledger_tx.id;
CREATE INDEX v2_ledger_tx_type_idx ON v2_ledger_tx (tx_type, id DESC);
CREATE INDEX v2_ledger_tx_reference_idx ON v2_ledger_tx (reference_type, reference_id);
CREATE INDEX v2_ledger_tx_created_idx ON v2_ledger_tx (created_at DESC);

CREATE TABLE v2_ledger_entries (
  id            BIGSERIAL PRIMARY KEY,
  tx_id         BIGINT NOT NULL REFERENCES v2_ledger_tx(id),
  account_id    BIGINT NOT NULL REFERENCES v2_accounts(id),
  amount        BIGINT NOT NULL CHECK (amount <> 0),
  balance_after BIGINT NOT NULL
);
CREATE INDEX v2_ledger_entries_account_idx ON v2_ledger_entries (account_id, id DESC);
CREATE INDEX v2_ledger_entries_tx_idx ON v2_ledger_entries (tx_id);

-- Entries maintain balances; nothing else may change one.
CREATE FUNCTION v2_apply_ledger_entry() RETURNS trigger LANGUAGE plpgsql AS $fn$
DECLARE new_balance BIGINT;
BEGIN
  PERFORM set_config('bingo.ledger_write', 'on', true);
  UPDATE v2_accounts SET balance = balance + NEW.amount WHERE id = NEW.account_id RETURNING balance INTO new_balance;
  PERFORM set_config('bingo.ledger_write', 'off', true);
  IF new_balance IS NULL THEN
    RAISE EXCEPTION 'ledger account % does not exist', NEW.account_id;
  END IF;
  NEW.balance_after := new_balance;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER v2_ledger_entries_apply BEFORE INSERT ON v2_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION v2_apply_ledger_entry();

CREATE FUNCTION v2_guard_account_update() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.balance IS DISTINCT FROM OLD.balance
     AND coalesce(current_setting('bingo.ledger_write', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'account balances can only change through ledger entries';
  END IF;
  IF NEW.code <> OLD.code OR NEW.kind <> OLD.kind OR NEW.owner_type <> OLD.owner_type
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id OR NEW.allow_negative <> OLD.allow_negative THEN
    RAISE EXCEPTION 'ledger accounts are immutable';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER v2_accounts_guard_update BEFORE UPDATE ON v2_accounts
  FOR EACH ROW EXECUTE FUNCTION v2_guard_account_update();

CREATE FUNCTION v2_guard_account_insert() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  IF NEW.balance <> 0 THEN
    RAISE EXCEPTION 'new ledger accounts must start at zero';
  END IF;
  RETURN NEW;
END
$fn$;
CREATE TRIGGER v2_accounts_guard_insert BEFORE INSERT ON v2_accounts
  FOR EACH ROW EXECUTE FUNCTION v2_guard_account_insert();

CREATE FUNCTION v2_append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION '% is append-only (% rejected)', TG_TABLE_NAME, TG_OP;
END
$fn$;
CREATE TRIGGER v2_accounts_no_delete BEFORE DELETE ON v2_accounts
  FOR EACH ROW EXECUTE FUNCTION v2_append_only();
CREATE TRIGGER v2_accounts_no_truncate BEFORE TRUNCATE ON v2_accounts
  FOR EACH STATEMENT EXECUTE FUNCTION v2_append_only();
CREATE TRIGGER v2_ledger_tx_append_only BEFORE UPDATE OR DELETE ON v2_ledger_tx
  FOR EACH ROW EXECUTE FUNCTION v2_append_only();
CREATE TRIGGER v2_ledger_tx_no_truncate BEFORE TRUNCATE ON v2_ledger_tx
  FOR EACH STATEMENT EXECUTE FUNCTION v2_append_only();
CREATE TRIGGER v2_ledger_entries_append_only BEFORE UPDATE OR DELETE ON v2_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION v2_append_only();
CREATE TRIGGER v2_ledger_entries_no_truncate BEFORE TRUNCATE ON v2_ledger_entries
  FOR EACH STATEMENT EXECUTE FUNCTION v2_append_only();

-- Every ledger transaction must have 2+ entries that sum to zero (checked at COMMIT).
CREATE FUNCTION v2_assert_tx_balanced(tx BIGINT) RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE total NUMERIC; n INT;
BEGIN
  SELECT coalesce(sum(amount), 0), count(*) INTO total, n FROM v2_ledger_entries WHERE tx_id = tx;
  IF n < 2 THEN
    RAISE EXCEPTION 'ledger transaction % needs at least two entries', tx;
  END IF;
  IF total <> 0 THEN
    RAISE EXCEPTION 'ledger transaction % is unbalanced (sum %)', tx, total;
  END IF;
END
$fn$;
CREATE FUNCTION v2_check_entry_tx_balanced() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM v2_assert_tx_balanced(NEW.tx_id);
  RETURN NULL;
END
$fn$;
CREATE FUNCTION v2_check_header_tx_balanced() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  PERFORM v2_assert_tx_balanced(NEW.id);
  RETURN NULL;
END
$fn$;
CREATE CONSTRAINT TRIGGER v2_ledger_entries_balanced AFTER INSERT ON v2_ledger_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v2_check_entry_tx_balanced();
CREATE CONSTRAINT TRIGGER v2_ledger_tx_has_entries AFTER INSERT ON v2_ledger_tx
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION v2_check_header_tx_balanced();

-- Coin requests -------------------------------------------------------------
CREATE TABLE v2_coin_requests (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id            UUID NOT NULL REFERENCES v2_players(id),
  type                 TEXT NOT NULL CHECK (type IN ('purchase', 'return')),
  amount               BIGINT NOT NULL CHECK (amount > 0),
  status               TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  payment_reference    TEXT,
  note                 TEXT,
  admin_note           TEXT,
  breakdown            JSONB,
  requires_super_admin BOOLEAN NOT NULL DEFAULT false,
  idempotency_key      TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  reviewed_at          TIMESTAMPTZ,
  reviewed_by_id       TEXT,
  reviewed_by_name     TEXT,
  ledger_tx_id         BIGINT REFERENCES v2_ledger_tx(id),
  UNIQUE (player_id, idempotency_key)
);
CREATE INDEX v2_coin_requests_status_idx ON v2_coin_requests (status, type, created_at);
CREATE INDEX v2_coin_requests_player_idx ON v2_coin_requests (player_id, created_at DESC);

-- Hubs ----------------------------------------------------------------------
CREATE TABLE v2_hubs (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code             TEXT NOT NULL UNIQUE,
  name             TEXT NOT NULL,
  owner_id         UUID NOT NULL REFERENCES v2_players(id),
  stake            BIGINT NOT NULL CHECK (stake > 0),
  pattern          TEXT NOT NULL,
  visibility       TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  min_players      INT NOT NULL CHECK (min_players >= 2),
  max_players      INT NOT NULL CHECK (max_players >= min_players),
  speed            TEXT NOT NULL,
  call_interval_ms INT NOT NULL CHECK (call_interval_ms >= 500),
  fee_bps          INT NOT NULL CHECK (fee_bps BETWEEN 0 AND 10000),
  auto_start       BOOLEAN NOT NULL DEFAULT true,
  status           TEXT NOT NULL CHECK (status IN ('waiting', 'running', 'finished', 'cancelled')),
  seed             TEXT NOT NULL,
  seed_hash        TEXT NOT NULL,
  calls_made       INT NOT NULL DEFAULT 0 CHECK (calls_made BETWEEN 0 AND 75),
  pot              BIGINT NOT NULL DEFAULT 0,
  fee              BIGINT NOT NULL DEFAULT 0,
  prize_each       BIGINT NOT NULL DEFAULT 0,
  winning_number   INT,
  cancel_reason    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  starts_at        TIMESTAMPTZ,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ
);
CREATE INDEX v2_hubs_status_stake_idx ON v2_hubs (status, stake);
CREATE INDEX v2_hubs_owner_idx ON v2_hubs (owner_id);
CREATE INDEX v2_hubs_finished_idx ON v2_hubs (finished_at DESC);

CREATE TABLE v2_hub_entries (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id          UUID NOT NULL REFERENCES v2_hubs(id),
  player_id       UUID NOT NULL REFERENCES v2_players(id),
  card            JSONB NOT NULL,
  card_key        TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('active', 'left', 'kicked', 'refunded', 'completed')),
  stake_bonus     BIGINT NOT NULL DEFAULT 0 CHECK (stake_bonus >= 0),
  stake_purchased BIGINT NOT NULL DEFAULT 0 CHECK (stake_purchased >= 0),
  stake_winnings  BIGINT NOT NULL DEFAULT 0 CHECK (stake_winnings >= 0),
  card_shuffles   INT NOT NULL DEFAULT 0,
  joined_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at         TIMESTAMPTZ,
  is_winner       BOOLEAN NOT NULL DEFAULT false,
  payout          BIGINT NOT NULL DEFAULT 0,
  winning_cells   JSONB
);
CREATE INDEX v2_hub_entries_hub_idx ON v2_hub_entries (hub_id);
CREATE INDEX v2_hub_entries_player_idx ON v2_hub_entries (player_id, joined_at DESC);
-- A player is in at most one live hub, holds one seat per hub, and cards are unique per hub.
CREATE UNIQUE INDEX v2_hub_entries_one_live_hub ON v2_hub_entries (player_id) WHERE status = 'active';
CREATE UNIQUE INDEX v2_hub_entries_unique_card ON v2_hub_entries (hub_id, card_key) WHERE status = 'active';

CREATE TABLE v2_hub_invites (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  hub_id       UUID NOT NULL REFERENCES v2_hubs(id),
  player_id    UUID NOT NULL REFERENCES v2_players(id),
  kind         TEXT NOT NULL CHECK (kind IN ('request', 'invite')),
  status       TEXT NOT NULL CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'cancelled')),
  created_by   UUID NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  responded_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX v2_hub_invites_one_pending ON v2_hub_invites (hub_id, player_id) WHERE status = 'pending';
CREATE INDEX v2_hub_invites_player_idx ON v2_hub_invites (player_id, status);

-- Configuration & audit -------------------------------------------------------
CREATE TABLE v2_config (
  id         INT PRIMARY KEY CHECK (id = 1),
  data       JSONB NOT NULL,
  revision   INT NOT NULL DEFAULT 1,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by TEXT
);

CREATE TABLE v2_admin_audit (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    TEXT,
  actor_name  TEXT,
  actor_role  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  details     JSONB,
  ip          TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX v2_admin_audit_created_idx ON v2_admin_audit (created_at DESC);
CREATE INDEX v2_admin_audit_target_idx ON v2_admin_audit (target_type, target_id);
CREATE TRIGGER v2_admin_audit_append_only BEFORE UPDATE OR DELETE ON v2_admin_audit
  FOR EACH ROW EXECUTE FUNCTION v2_append_only();

CREATE TABLE v2_integrity_checks (
  id         BIGSERIAL PRIMARY KEY,
  checked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ok         BOOLEAN NOT NULL,
  report     JSONB NOT NULL
);

-- System accounts: issuance (source of every coin) and the admin vault.
INSERT INTO v2_accounts (code, owner_type, owner_id, kind, allow_negative) VALUES
  ('system:issuance', 'system', NULL, 'issuance', true),
  ('system:vault',    'system', NULL, 'vault',    false);
`,
  },
  {
    version: 2,
    name: 'saved cards and card choice per seat',
    sql: `
-- "My cards": bingo cards a player designed and kept for later games.
CREATE TABLE v2_saved_cards (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id    UUID NOT NULL REFERENCES v2_players(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  card         JSONB NOT NULL,
  card_key     TEXT NOT NULL,
  times_used   INT NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (player_id, card_key)
);
CREATE INDEX v2_saved_cards_player_idx ON v2_saved_cards (player_id, created_at DESC);

-- Where each seat's card came from (a copy of the card is always kept on the seat,
-- so editing or deleting a saved card never changes a game).
ALTER TABLE v2_hub_entries
  ADD COLUMN card_source TEXT NOT NULL DEFAULT 'random' CHECK (card_source IN ('random', 'saved', 'custom')),
  ADD COLUMN saved_card_id UUID;

-- The card a player picked when asking to join a private hub (used once approved).
ALTER TABLE v2_hub_invites ADD COLUMN card_choice JSONB;
`,
  },
  {
    version: 3,
    name: 'password reset links',
    sql: `
ALTER TABLE v2_email_tokens DROP CONSTRAINT v2_email_tokens_purpose_check;
ALTER TABLE v2_email_tokens ADD CONSTRAINT v2_email_tokens_purpose_check CHECK (purpose IN ('verify', 'login', 'reset'));
`,
  },
  {
    version: 4,
    name: 'dama matches',
    sql: `
-- Ethiopian Dama: two-player matches, free to play. The board state and the move
-- list are kept as JSON; the server replays every move through the shared rules.
CREATE TABLE v2_dama_matches (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code             TEXT NOT NULL UNIQUE,
  owner_id         UUID NOT NULL REFERENCES v2_players(id),
  light_id         UUID REFERENCES v2_players(id),
  dark_id          UUID REFERENCES v2_players(id),
  invited_id       UUID REFERENCES v2_players(id),
  visibility       TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  rules            JSONB NOT NULL,
  time_control     TEXT NOT NULL,
  base_ms          INT NOT NULL CHECK (base_ms > 0),
  increment_ms     INT NOT NULL CHECK (increment_ms >= 0),
  status           TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'finished', 'cancelled')),
  state            JSONB NOT NULL,
  moves            JSONB NOT NULL DEFAULT '[]'::jsonb,
  clock_light_ms   INT NOT NULL,
  clock_dark_ms    INT NOT NULL,
  turn_started_at  TIMESTAMPTZ,
  draw_offer_by    TEXT CHECK (draw_offer_by IN ('light', 'dark')),
  light_offer_ply  INT NOT NULL DEFAULT -1,
  dark_offer_ply   INT NOT NULL DEFAULT -1,
  rematch_light    BOOLEAN NOT NULL DEFAULT false,
  rematch_dark     BOOLEAN NOT NULL DEFAULT false,
  rematch_id       UUID,
  winner           TEXT CHECK (winner IN ('light', 'dark')),
  result_reason    TEXT,
  cancel_reason    TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at       TIMESTAMPTZ NOT NULL,
  started_at       TIMESTAMPTZ,
  finished_at      TIMESTAMPTZ,
  CHECK (light_id IS NULL OR dark_id IS NULL OR light_id <> dark_id)
);
CREATE INDEX v2_dama_matches_open_idx ON v2_dama_matches (status, visibility, created_at);
CREATE INDEX v2_dama_matches_light_idx ON v2_dama_matches (light_id, created_at DESC);
CREATE INDEX v2_dama_matches_dark_idx ON v2_dama_matches (dark_id, created_at DESC);
CREATE INDEX v2_dama_matches_invited_idx ON v2_dama_matches (invited_id) WHERE status = 'waiting';
`,
  },
  {
    version: 5,
    name: 'dama stakes, options and take-backs',
    sql: `
-- Staked matches keep both stakes in their own escrow account ("dama:<id>:escrow").
ALTER TABLE v2_accounts DROP CONSTRAINT v2_accounts_owner_type_check;
ALTER TABLE v2_accounts ADD CONSTRAINT v2_accounts_owner_type_check CHECK (owner_type IN ('player', 'system', 'hub', 'dama'));

-- stake: coins per player (0 = free). fee_bps/fee_on_draw: the house fee rules fixed
-- when the match was created. light_stake/dark_stake: which wallet buckets paid
-- each seat's stake (refunds go back to the same buckets). light_payout/dark_payout:
-- coins paid back to each side when the match closed (prize or refund).
ALTER TABLE v2_dama_matches
  ADD COLUMN stake         INT NOT NULL DEFAULT 0 CHECK (stake >= 0),
  ADD COLUMN fee_bps       INT NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 5000),
  ADD COLUMN fee_on_draw   BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN light_stake   JSONB,
  ADD COLUMN dark_stake    JSONB,
  ADD COLUMN light_payout  INT,
  ADD COLUMN dark_payout   INT,
  ADD COLUMN options       JSONB NOT NULL DEFAULT '{"guides": true, "takeBack": false}'::jsonb,
  ADD COLUMN takeback_by   TEXT CHECK (takeback_by IN ('light', 'dark')),
  ADD COLUMN takeback_ply  INT NOT NULL DEFAULT -1,
  ADD COLUMN takebacks     INT NOT NULL DEFAULT 0;
CREATE INDEX v2_dama_matches_stake_idx ON v2_dama_matches (stake) WHERE status = 'waiting';
`,
  },
  {
    version: 6,
    name: 'karta card tables',
    sql: `
-- Karta (Konker and Seka): card tables for 2 to 5 players, free or played for coins.
-- state: the whole game (every hand and the stock order) as the shared rules keep it;
-- players only ever receive their own view of it. deadline: when the player to move
-- runs out of time, or when the next round is dealt.
CREATE TABLE v2_karta_tables (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code           TEXT NOT NULL UNIQUE,
  owner_id       UUID NOT NULL REFERENCES v2_players(id),
  mode           TEXT NOT NULL CHECK (mode IN ('konker', 'seka')),
  rules          JSONB NOT NULL,
  seats          INT NOT NULL CHECK (seats BETWEEN 2 AND 5),
  turn_seconds   INT NOT NULL CHECK (turn_seconds BETWEEN 10 AND 600),
  visibility     TEXT NOT NULL CHECK (visibility IN ('public', 'private')),
  status         TEXT NOT NULL CHECK (status IN ('waiting', 'active', 'finished', 'cancelled')),
  state          JSONB,
  deadline       TIMESTAMPTZ,
  stake          INT NOT NULL DEFAULT 0 CHECK (stake >= 0),
  fee_bps        INT NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 5000),
  invited        UUID[] NOT NULL DEFAULT '{}',
  rematch_id     UUID,
  cancel_reason  TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at     TIMESTAMPTZ NOT NULL,
  started_at     TIMESTAMPTZ,
  finished_at    TIMESTAMPTZ
);
CREATE INDEX v2_karta_tables_open_idx ON v2_karta_tables (status, visibility, created_at);
CREATE INDEX v2_karta_tables_invited_idx ON v2_karta_tables USING gin (invited) WHERE status = 'waiting';

-- One row per player at a table. entry_id: names this seating in the ledger (a
-- player who leaves an open table and comes back gets a new one). seat: their
-- place once the game starts. stake: which wallet buckets paid their stake (refunds
-- go back to the same buckets). payout: coins paid to them when the table closed
-- (prize or refund). left_at: they left or were dropped; in a running game their
-- stake stays in the pot.
CREATE TABLE v2_karta_seats (
  table_id   UUID NOT NULL REFERENCES v2_karta_tables(id) ON DELETE CASCADE,
  entry_id   UUID NOT NULL DEFAULT gen_random_uuid(),
  player_id  UUID NOT NULL REFERENCES v2_players(id),
  seat       INT,
  stake      JSONB,
  payout     INT,
  left_at    TIMESTAMPTZ,
  joined_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (table_id, player_id)
);
CREATE INDEX v2_karta_seats_player_idx ON v2_karta_seats (player_id, joined_at DESC);

-- Staked tables keep every stake in their own escrow account ("karta:<id>:escrow").
ALTER TABLE v2_accounts DROP CONSTRAINT v2_accounts_owner_type_check;
ALTER TABLE v2_accounts ADD CONSTRAINT v2_accounts_owner_type_check CHECK (owner_type IN ('player', 'system', 'hub', 'dama', 'karta'));
`,
  },
];

const MIGRATION_LOCK = 0x6269_6e67; // "bing"

let ready: Promise<void> | null = null;

/** Applies pending migrations once per process (safe to call concurrently and from many instances). */
export function ensureV2Schema(): Promise<void> {
  ready ??= migrate().catch((err) => {
    ready = null;
    throw err;
  });
  return ready;
}

async function migrate(): Promise<void> {
  const client = await pool().connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    await client.query(`CREATE TABLE IF NOT EXISTS v2_schema_migrations (
      version    INT PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);
    const { rows } = await client.query('SELECT version FROM v2_schema_migrations');
    const applied = new Set(rows.map((r) => r.version as number));
    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      await client.query('BEGIN');
      try {
        await client.query(migration.sql);
        await client.query('INSERT INTO v2_schema_migrations (version, name) VALUES ($1, $2)', [migration.version, migration.name]);
        await client.query('COMMIT');
        console.log(`[v2] Applied database migration ${migration.version}: ${migration.name}`);
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      }
    }
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]).catch(() => {});
    client.release();
  }
}
