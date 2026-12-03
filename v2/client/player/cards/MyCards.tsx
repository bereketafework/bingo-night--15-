// "My cards": bingo cards the player designed and keeps for later games.
import React, { useState } from 'react';
import type { SavedCard } from '../../../shared/types';
import { useToast } from '../../../../components/Toast';
import { WarningIcon } from '../../../../components/icons';
import { Button, ConfirmDialog, EmptyState, Panel } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { CoinLoader } from '../../components/CoinSpinner';
import { CardsIcon, PlusIcon } from '../icons';
import { ErrorBox } from '../shared';
import CardEditorDialog from './CardEditorDialog';
import { CardThumb } from './CardThumb';
import { savedCardsStore, useSavedCards } from './savedCardsStore';

const MyCards: React.FC = () => {
  const { t, ago, errorText } = useV2Text();
  const { config } = useV2();
  const toast = useToast();
  const { cards, loading, error, reload } = useSavedCards();
  const [editor, setEditor] = useState<{ open: boolean; card: SavedCard | null }>({ open: false, card: null });
  const [deleteTarget, setDeleteTarget] = useState<SavedCard | null>(null);

  const count = cards?.length ?? 0;
  const max = config?.maxSavedCards ?? 0;
  const enabled = config?.customCardsEnabled ?? false;
  const atLimit = count >= max;
  const canCreate = enabled && !atLimit && cards !== null;

  const openCreate = () => setEditor({ open: true, card: null });

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-white sm:text-3xl">{t('player.cards.title')}</h1>
          <p className="mt-1 text-sm text-gray-400">{t('player.cards.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          {cards && <span className="text-sm text-gray-400">{t('player.cards.count', { count, max })}</span>}
          <Button variant="primary" icon={<PlusIcon />} onClick={openCreate} disabled={!canCreate}>
            {t('player.cards.create')}
          </Button>
        </div>
      </div>

      {!enabled && config && (
        <div className="flex gap-2 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/25" role="status">
          <WarningIcon className="size-5 shrink-0" />
          {t('player.cards.disabled_notice')}
        </div>
      )}
      {enabled && cards && atLimit && max > 0 && (
        <p className="rounded-xl bg-white/[0.04] px-3 py-2 text-sm text-gray-300 ring-1 ring-white/10">{t('player.cards.limit_reached', { max })}</p>
      )}

      {loading ? (
        <CoinLoader className="py-16" label={t('common.loading')} />
      ) : error ? (
        <ErrorBox message={t('player.cards.load_error')} onRetry={reload} retryLabel={t('common.retry')} />
      ) : count === 0 ? (
        <Panel>
          <EmptyState icon={<CardsIcon />} title={t('player.cards.empty')} description={t('player.cards.empty_hint')} />
          {canCreate && (
            <div className="flex justify-center pb-8">
              <Button variant="primary" icon={<PlusIcon />} onClick={openCreate}>
                {t('player.cards.create')}
              </Button>
            </div>
          )}
        </Panel>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {cards!.map((card) => (
            <li key={card.id} className="flex flex-col rounded-2xl bg-gray-900/70 p-4 shadow-xl shadow-black/20 ring-1 ring-white/10">
              <div className="flex items-start justify-between gap-2">
                <h2 className="min-w-0 truncate font-display text-base font-bold text-white" title={card.name}>
                  {card.name}
                </h2>
              </div>
              <p className="mt-0.5 text-xs text-gray-500">
                {card.timesUsed > 0 ? t('player.cards.used_times', { count: card.timesUsed }) : t('player.cards.never_used')}
                {card.lastUsedAt && ` · ${t('player.cards.last_used', { when: ago(card.lastUsedAt) })}`}
              </p>
              <CardThumb card={card.card} className="mx-auto mt-3 w-full max-w-60" />
              <div className="mt-4 flex gap-2">
                <Button size="sm" className="flex-1" onClick={() => setEditor({ open: true, card })}>
                  {t('player.cards.edit')}
                </Button>
                <Button size="sm" variant="ghost" className="text-rose-200" onClick={() => setDeleteTarget(card)}>
                  {t('player.cards.delete')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <CardEditorDialog
        open={editor.open}
        editing={editor.card}
        defaultName={t('player.cards.default_name', { number: count + 1 })}
        onClose={() => setEditor({ open: false, card: null })}
      />
      <ConfirmDialog
        open={deleteTarget !== null}
        title={t('player.cards.delete_title')}
        message={t('player.cards.delete_message', { name: deleteTarget?.name ?? '' })}
        confirmLabel={t('player.cards.delete')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            await playerApi.deleteCard(deleteTarget.id);
            savedCardsStore.remove(deleteTarget.id);
            toast.success(t('player.cards.deleted'));
            setDeleteTarget(null);
          } catch (err) {
            toast.error(errorText(err));
          }
        }}
      />
    </div>
  );
};

export default MyCards;
