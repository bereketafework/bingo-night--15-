// Chooses the card to play a game with: a system card, one of "My cards", or a
// card designed for this game only (optionally saved to "My cards" too).
import React from 'react';
import { CARD_NAME_MAX_LENGTH, type PublicEconomyConfig } from '../../../shared/config';
import type { CardChoice } from '../../../shared/types';
import { Button, EmptyState, FieldLabel, MiniCard, SegmentedControl, TextField, cx } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { CoinLoader } from '../../components/CoinSpinner';
import { ShieldCheckIcon } from '../icons';
import { ErrorBox } from '../shared';
import CardGridEditor from './CardGridEditor';
import { CardThumb } from './CardThumb';
import { type CardDraft, draftToCard, emptyDraft } from './cardDraft';
import { useSavedCards } from './savedCardsStore';

export type PickerMode = 'random' | 'saved' | 'custom';

export interface CardPickerState {
  mode: PickerMode;
  savedId: string | null;
  draft: CardDraft;
  saveToLibrary: boolean;
  saveName: string;
}

export const initialCardPicker = (): CardPickerState => ({
  mode: 'random',
  savedId: null,
  draft: emptyDraft(),
  saveToLibrary: false,
  saveName: '',
});

/** The choice to send to the server, or null while the selection is incomplete. */
export function cardChoiceOf(state: CardPickerState, config: PublicEconomyConfig | null): CardChoice | null {
  if (!config?.customCardsEnabled || state.mode === 'random') return { source: 'random' };
  if (state.mode === 'saved') return state.savedId ? { source: 'saved', savedCardId: state.savedId } : null;
  const card = draftToCard(state.draft);
  if (!card) return null;
  if (!state.saveToLibrary) return { source: 'custom', card, saveAs: null };
  const name = state.saveName.trim();
  return name ? { source: 'custom', card, saveAs: name } : null;
}

const CardPicker: React.FC<{
  value: CardPickerState;
  onChange: (next: CardPickerState) => void;
  config: PublicEconomyConfig | null;
  /** Label of the system option (e.g. "New system card" when changing a card). */
  systemLabel?: string;
  className?: string;
}> = ({ value, onChange, config, systemLabel, className }) => {
  const { t, ago } = useV2Text();
  const { cards, loading, error, reload } = useSavedCards();
  const enabled = config?.customCardsEnabled ?? false;
  const update = (patch: Partial<CardPickerState>) => onChange({ ...value, ...patch });
  const count = cards?.length ?? 0;
  const atLimit = config ? count >= config.maxSavedCards : true;

  return (
    <div className={className}>
      <FieldLabel>{t('player.picker.label')}</FieldLabel>

      {!enabled ? (
        <div className="flex items-center gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10">
          <CardThumb card={null} className="w-20 shrink-0" />
          <div className="text-sm">
            <p className="font-semibold text-white">{systemLabel ?? t('player.picker.system')}</p>
            <p className="mt-0.5 text-gray-400">{t('player.picker.system_hint')}</p>
            <p className="mt-1 text-xs text-amber-200">{t('error.CUSTOM_CARDS_DISABLED')}</p>
          </div>
        </div>
      ) : (
        <>
          <SegmentedControl
            label={t('player.picker.mode_label')}
            value={value.mode}
            onChange={(mode) => update({ mode })}
            options={[
              { value: 'random', label: t('player.picker.system') },
              { value: 'saved', label: cards ? `${t('player.picker.saved')} (${count})` : t('player.picker.saved') },
              { value: 'custom', label: t('player.picker.custom') },
            ]}
          />

          <div className="mt-3">
            {value.mode === 'random' && (
              <div className="flex items-center gap-3 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10 animate-fade-in">
                <CardThumb card={null} className="w-20 shrink-0" />
                <div className="text-sm">
                  <p className="font-semibold text-white">{systemLabel ?? t('player.picker.system')}</p>
                  <p className="mt-0.5 text-gray-400">{t('player.picker.system_hint')}</p>
                </div>
              </div>
            )}

            {value.mode === 'saved' && (
              <div className="animate-fade-in">
                {loading ? (
                  <CoinLoader size="sm" className="py-8" />
                ) : error ? (
                  <ErrorBox message={t('player.cards.load_error')} onRetry={reload} retryLabel={t('common.retry')} />
                ) : count === 0 ? (
                  <div className="rounded-xl bg-white/[0.03] ring-1 ring-white/10">
                    <EmptyState title={t('player.picker.saved_empty')} description={t('player.picker.saved_empty_hint')} className="py-6" />
                    <div className="flex justify-center pb-5">
                      <Button size="sm" onClick={() => update({ mode: 'custom' })}>
                        {t('player.picker.design_now')}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="grid max-h-96 grid-cols-2 gap-3 overflow-y-auto p-1 sm:grid-cols-3" role="group" aria-label={t('player.picker.saved')}>
                      {cards!.map((saved) => (
                        <div key={saved.id}>
                          <MiniCard
                            card={saved.card}
                            label={saved.name}
                            selected={value.savedId === saved.id}
                            onSelect={() => update({ savedId: saved.id })}
                          />
                          <p className="mt-1 truncate px-1 text-[11px] text-gray-500">
                            {saved.lastUsedAt ? t('player.cards.last_used', { when: ago(saved.lastUsedAt) }) : t('player.cards.never_used')}
                          </p>
                        </div>
                      ))}
                    </div>
                    {!value.savedId && <p className="mt-2 text-xs text-gray-400">{t('player.picker.choose_saved')}</p>}
                  </>
                )}
              </div>
            )}

            {value.mode === 'custom' && (
              <div className="space-y-4 rounded-xl bg-white/[0.03] p-3 ring-1 ring-white/10 animate-fade-in sm:p-4">
                <p className="text-sm text-gray-400">{t('player.picker.custom_hint')}</p>
                <CardGridEditor draft={value.draft} onChange={(draft) => update({ draft })} />
                <div>
                  <label className={cx('flex items-start gap-3', atLimit ? 'cursor-not-allowed opacity-60' : 'cursor-pointer')}>
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-amber-400"
                      checked={value.saveToLibrary && !atLimit}
                      disabled={atLimit}
                      onChange={(e) =>
                        update({
                          saveToLibrary: e.target.checked,
                          saveName: e.target.checked && !value.saveName ? t('player.cards.default_name', { number: count + 1 }) : value.saveName,
                        })
                      }
                    />
                    <span className="text-sm font-medium text-white">{t('player.picker.also_save')}</span>
                  </label>
                  {atLimit && config && <p className="mt-1 pl-7 text-xs text-amber-200">{t('player.picker.save_limit', { max: config.maxSavedCards })}</p>}
                  {value.saveToLibrary && !atLimit && (
                    <TextField
                      className="mt-3"
                      label={t('player.cards.name')}
                      value={value.saveName}
                      maxLength={CARD_NAME_MAX_LENGTH}
                      onChange={(e) => update({ saveName: e.target.value })}
                      placeholder={t('player.cards.name_placeholder')}
                      error={value.saveName.trim() ? undefined : t('player.picker.name_required')}
                    />
                  )}
                </div>
              </div>
            )}
          </div>

          <p className="mt-3 flex items-start gap-2 text-xs text-gray-500">
            <ShieldCheckIcon className="mt-px size-4 shrink-0 text-emerald-400" />
            {t('player.picker.fair_note')}
          </p>
        </>
      )}
    </div>
  );
};

export default CardPicker;
