// Player-designed bingo cards: the "My cards" library and the card a player
// picks for a game (system card, saved card, or a one-off custom card).
//
// Fairness: the draw order of every hub is fixed by a secret seed committed
// before anyone joins, so choosing your own numbers gives no advantage. Cards
// must still be valid 75-ball cards, and no two seats in a hub may hold the
// same card (they would always tie).
import type { BingoCard } from '../../types';
import { isValidCard } from '../../services/gameLogic';
import { CARD_NAME_MAX_LENGTH, type EconomyConfig } from '../../v2/shared/config';
import type { CardChoice, CardSource, SavedCard } from '../../v2/shared/types';
import { iso, pool, withTransaction, type Db, type Tx } from './db';
import { badRequest, conflict, forbidden, notFound, PG } from './errors';
import { getConfig } from './config';
import { cardKey } from './fairness';
import { rateLimit } from './rateLimit';

const isUuid = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);

interface PlayerRef {
  id: string;
  name: string;
}

// --- Validation ---

/** Accepts only a well-formed 5x5 card (numbers in each column's range, unique, FREE centre). */
export function parseCard(raw: unknown): BingoCard {
  if (!isValidCard(raw)) {
    throw badRequest(
      'INVALID_CARD',
      'That card is not valid: each column needs 5 different numbers from its range (B 1-15, I 16-30, N 31-45, G 46-60, O 61-75) and the centre is FREE.',
    );
  }
  // Copy so nothing but numbers and "FREE" is stored.
  return raw.map((row) => row.map((cell) => (cell === 'FREE' ? 'FREE' : Number(cell))));
}

function parseName(raw: unknown, fallback: string): string {
  const name = String(raw ?? '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (name.length > CARD_NAME_MAX_LENGTH) {
    throw badRequest('INVALID_CARD_NAME', `Card names can be at most ${CARD_NAME_MAX_LENGTH} characters.`);
  }
  return name || fallback;
}

/** Turns request input into a card choice; anything missing means a system card. */
export function parseCardChoice(raw: unknown): CardChoice {
  if (raw == null || typeof raw !== 'object') return { source: 'random' };
  const input = raw as Record<string, unknown>;
  switch (input.source) {
    case undefined:
    case 'random':
      return { source: 'random' };
    case 'saved': {
      const id = String(input.savedCardId ?? '');
      if (!isUuid(id)) throw badRequest('INVALID_CARD_CHOICE', 'Choose one of your saved cards.');
      return { source: 'saved', savedCardId: id };
    }
    case 'custom': {
      const saveAs = input.saveAs == null || input.saveAs === '' ? null : parseName(input.saveAs, '');
      return { source: 'custom', card: parseCard(input.card), saveAs: saveAs || null };
    }
    default:
      throw badRequest('INVALID_CARD_CHOICE', 'Unknown card choice.');
  }
}

export function assertCustomCardsAllowed(choice: CardChoice, config: EconomyConfig): void {
  if (choice.source !== 'random' && !config.customCardsEnabled) {
    throw forbidden('Only system cards can be used right now.', 'CUSTOM_CARDS_DISABLED');
  }
}

// --- "My cards" ---

const mapSaved = (row: any): SavedCard => ({
  id: row.id,
  name: row.name,
  card: row.card,
  timesUsed: row.times_used,
  lastUsedAt: iso(row.last_used_at),
  createdAt: iso(row.created_at)!,
  updatedAt: iso(row.updated_at)!,
});

export async function listSavedCards(playerId: string): Promise<SavedCard[]> {
  const { rows } = await pool().query('SELECT * FROM v2_saved_cards WHERE player_id = $1 ORDER BY created_at DESC', [playerId]);
  return rows.map(mapSaved);
}

/** Saves a card inside the caller's transaction (limits and duplicates enforced). */
async function insertSavedCard(tx: Tx, player: PlayerRef, name: string, card: BingoCard, config: EconomyConfig): Promise<SavedCard> {
  await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`saved-cards:${player.id}`]);
  const key = cardKey(card);
  const { rows: existing } = await tx.query('SELECT id, name FROM v2_saved_cards WHERE player_id = $1 AND card_key = $2', [player.id, key]);
  if (existing[0]) {
    throw conflict('CARD_ALREADY_SAVED', `You already saved this card as "${existing[0].name}".`, { id: existing[0].id, name: existing[0].name });
  }
  const { rows: count } = await tx.query('SELECT count(*)::int AS n FROM v2_saved_cards WHERE player_id = $1', [player.id]);
  if (count[0].n >= config.maxSavedCards) {
    throw conflict('SAVED_CARD_LIMIT', `You can keep up to ${config.maxSavedCards} cards. Delete one to save another.`, {
      max: config.maxSavedCards,
    });
  }
  const { rows } = await tx.query(
    'INSERT INTO v2_saved_cards (player_id, name, card, card_key) VALUES ($1, $2, $3::jsonb, $4) RETURNING *',
    [player.id, name || `Card ${count[0].n + 1}`, JSON.stringify(card), key],
  );
  return mapSaved(rows[0]);
}

export async function createSavedCard(player: PlayerRef, input: { name?: unknown; card?: unknown }): Promise<SavedCard> {
  rateLimit(`cards:${player.id}`, 60, 60_000);
  const config = await getConfig();
  if (!config.customCardsEnabled) throw forbidden('Saving cards is turned off right now.', 'CUSTOM_CARDS_DISABLED');
  const card = parseCard(input.card);
  const name = parseName(input.name, '');
  return withTransaction((tx) => insertSavedCard(tx, player, name, card, config));
}

export async function updateSavedCard(player: PlayerRef, id: string, input: { name?: unknown; card?: unknown }): Promise<SavedCard> {
  rateLimit(`cards:${player.id}`, 60, 60_000);
  if (!isUuid(id)) throw notFound('Card not found.', 'CARD_NOT_FOUND');
  const card = input.card === undefined ? null : parseCard(input.card);
  return withTransaction(async (tx) => {
    const { rows } = await tx.query('SELECT * FROM v2_saved_cards WHERE id = $1 AND player_id = $2 FOR UPDATE', [id, player.id]);
    if (!rows[0]) throw notFound('Card not found.', 'CARD_NOT_FOUND');
    const name = input.name === undefined ? rows[0].name : parseName(input.name, rows[0].name);
    try {
      const { rows: updated } = await tx.query(
        `UPDATE v2_saved_cards SET name = $3, card = coalesce($4::jsonb, card), card_key = coalesce($5, card_key), updated_at = now()
          WHERE id = $1 AND player_id = $2 RETURNING *`,
        [id, player.id, name, card ? JSON.stringify(card) : null, card ? cardKey(card) : null],
      );
      return mapSaved(updated[0]);
    } catch (err: any) {
      if (err?.code === PG.uniqueViolation) throw conflict('CARD_ALREADY_SAVED', 'You already saved a card with exactly these numbers.');
      throw err;
    }
  });
}

/** Deleting a saved card never affects games: seats keep their own copy. */
export async function deleteSavedCard(player: PlayerRef, id: string): Promise<void> {
  if (!isUuid(id)) throw notFound('Card not found.', 'CARD_NOT_FOUND');
  const { rowCount } = await pool().query('DELETE FROM v2_saved_cards WHERE id = $1 AND player_id = $2', [id, player.id]);
  if (!rowCount) throw notFound('Card not found.', 'CARD_NOT_FOUND');
}

// --- Choosing a card for a seat ---

export interface ResolvedCard {
  card: BingoCard;
  key: string;
  source: CardSource;
  savedCardId: string | null;
}

/**
 * Resolves a choice to a concrete card for a seat in `hubId` (inside the seating
 * transaction). `taken` holds the card keys already used in the hub.
 * With `fallbackToRandom`, an unusable choice (deleted saved card, card already
 * taken) quietly becomes a system card instead of failing - used when an owner
 * approves a request that was made earlier.
 */
export async function resolveCardChoice(
  tx: Tx,
  player: PlayerRef,
  choice: CardChoice,
  taken: Set<string>,
  randomCard: () => { card: BingoCard; key: string },
  options: { fallbackToRandom?: boolean } = {},
): Promise<ResolvedCard> {
  const random = (): ResolvedCard => ({ ...randomCard(), source: 'random', savedCardId: null });
  const unusable = (code: string, message: string): ResolvedCard => {
    if (options.fallbackToRandom) return random();
    throw conflict(code, message);
  };

  if (choice.source === 'random') return random();

  if (choice.source === 'saved') {
    const { rows } = await tx.query('SELECT id, card, card_key FROM v2_saved_cards WHERE id = $1 AND player_id = $2', [
      choice.savedCardId,
      player.id,
    ]);
    if (!rows[0]) return unusable('CARD_NOT_FOUND', 'That saved card no longer exists.');
    if (taken.has(rows[0].card_key)) return unusable('CARD_TAKEN', 'Another player in this hub already has this exact card. Choose a different one.');
    await tx.query('UPDATE v2_saved_cards SET times_used = times_used + 1, last_used_at = now() WHERE id = $1', [rows[0].id]);
    return { card: rows[0].card, key: rows[0].card_key, source: 'saved', savedCardId: rows[0].id };
  }

  const key = cardKey(choice.card);
  if (taken.has(key)) return unusable('CARD_TAKEN', 'Another player in this hub already has this exact card. Choose a different one.');
  let savedCardId: string | null = null;
  if (choice.saveAs) {
    const { rows: existing } = await tx.query('SELECT id FROM v2_saved_cards WHERE player_id = $1 AND card_key = $2', [player.id, key]);
    if (existing[0]) {
      savedCardId = existing[0].id;
    } else {
      const saved = await insertSavedCard(tx, player, choice.saveAs, choice.card, await getConfig());
      savedCardId = saved.id;
    }
    await tx.query('UPDATE v2_saved_cards SET times_used = times_used + 1, last_used_at = now() WHERE id = $1', [savedCardId]);
  }
  return { card: choice.card, key, source: savedCardId ? 'saved' : 'custom', savedCardId };
}

/** Stored with a join request: a one-off card is kept as is, saving happens when the request is made. */
export async function prepareChoiceForRequest(tx: Tx, player: PlayerRef, choice: CardChoice): Promise<CardChoice> {
  if (choice.source !== 'custom' || !choice.saveAs) return choice;
  const key = cardKey(choice.card);
  const { rows } = await tx.query('SELECT id FROM v2_saved_cards WHERE player_id = $1 AND card_key = $2', [player.id, key]);
  if (rows[0]) return { source: 'saved', savedCardId: rows[0].id };
  const saved = await insertSavedCard(tx, player, choice.saveAs, choice.card, await getConfig());
  return { source: 'saved', savedCardId: saved.id };
}

export type { Db };
