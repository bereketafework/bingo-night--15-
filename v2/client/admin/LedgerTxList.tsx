// Ledger transactions with their entries; used by the ledger explorer, player
// coin movements and hub details.
import React, { useState } from 'react';
import type { LedgerEntryView, LedgerTxView } from '../../shared/types';
import { Badge, cx } from '../../../components/ui';
import { ChevronDownIcon, ChevronUpIcon } from '../../../components/icons';
import { useV2Text } from '../i18n';
import { CopyButton, Mono, TxTypeBadge, useAdminNav } from './kit';

export const accountKindLabel = (t: (key: string) => string, kind: string) =>
  ['bonus', 'purchased', 'winnings', 'held'].includes(kind) ? t(`bucket.${kind}`) : t(`admin.account.${kind}`);

const EntryOwner: React.FC<{ entry: LedgerEntryView }> = ({ entry }) => {
  const { t } = useV2Text();
  const nav = useAdminNav();
  if (entry.ownerType === 'player' && entry.ownerId) {
    return (
      <button
        type="button"
        onClick={() => nav.openPlayer(entry.ownerId!)}
        className="truncate text-left font-medium text-sky-300 hover:underline"
        title={entry.accountCode}
      >
        {entry.ownerName ?? entry.ownerId.slice(0, 8)}
      </button>
    );
  }
  if (entry.ownerType === 'hub' && entry.ownerId) {
    return (
      <button
        type="button"
        onClick={() => nav.openHub(entry.ownerId!)}
        className="truncate text-left font-medium text-amber-200 hover:underline"
        title={entry.accountCode}
      >
        {entry.ownerName ?? entry.ownerId.slice(0, 8)}
      </button>
    );
  }
  if (entry.ownerType === 'dama') {
    return (
      <span className="truncate font-medium text-teal-200" title={entry.accountCode}>
        {entry.ownerName ?? t('admin.ref.dama')}
      </span>
    );
  }
  if (entry.ownerType === 'karta') {
    return (
      <span className="truncate font-medium text-emerald-200" title={entry.accountCode}>
        {entry.ownerName ?? t('admin.ref.karta')}
      </span>
    );
  }
  return <span className="font-medium text-violet-200">{t('admin.account.system')}</span>;
};

const TxCard: React.FC<{ tx: LedgerTxView; highlightOwnerId?: string; defaultOpen?: boolean }> = ({ tx, highlightOwnerId, defaultOpen }) => {
  const { t, dateTime, signedCoins, coins, ago } = useV2Text();
  const [open, setOpen] = useState(!!defaultOpen);
  const actor =
    tx.actorType === 'system'
      ? t('admin.actor.system')
      : tx.actorType === 'player'
        ? t('admin.actor.player', { name: tx.actorName ?? '?' })
        : t('admin.actor.staff', { name: tx.actorName ?? '?' });
  const own = highlightOwnerId ? tx.entries.filter((e) => e.ownerType === 'player' && e.ownerId === highlightOwnerId) : [];
  const net = own.reduce((total, e) => total + e.amount, 0);
  const moved = tx.entries.filter((e) => e.amount > 0).reduce((total, e) => total + e.amount, 0);

  return (
    <li className="px-4 py-3 sm:px-5">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1.5 text-left"
      >
        <Mono className="w-14 shrink-0">#{tx.id}</Mono>
        <TxTypeBadge type={tx.type} />
        <span className="min-w-0 flex-1 truncate text-sm text-gray-300">
          {tx.memo ?? <span className="text-gray-500">{actor}</span>}
        </span>
        {highlightOwnerId ? (
          <span className={cx('font-mono text-sm font-bold tabular-nums', net > 0 ? 'text-emerald-300' : net < 0 ? 'text-rose-300' : 'text-gray-400')}>
            {signedCoins(net)}
          </span>
        ) : (
          <span className="font-mono text-sm font-semibold text-gray-200 tabular-nums">{coins(moved)}</span>
        )}
        <span className="w-28 shrink-0 text-right text-xs text-gray-500" title={dateTime(tx.createdAt)}>
          {ago(tx.createdAt)}
        </span>
        {open ? <ChevronUpIcon className="size-4 text-gray-500" /> : <ChevronDownIcon className="size-4 text-gray-500" />}
      </button>

      {open && (
        <div className="mt-3 space-y-3 rounded-xl bg-black/20 p-3 ring-1 ring-white/5 animate-fade-in">
          <div className="grid gap-x-6 gap-y-1 text-xs text-gray-400 sm:grid-cols-2">
            <p>
              <span className="text-gray-500">{t('admin.ledger.actor')}: </span>
              {actor}
            </p>
            <p>
              <span className="text-gray-500">{t('common.date')}: </span>
              {dateTime(tx.createdAt)}
            </p>
            {tx.referenceType && (
              <p className="truncate">
                <span className="text-gray-500">{t('admin.ledger.reference')}: </span>
                {t(`admin.ref.${tx.referenceType}`)} <Mono>{tx.referenceId?.slice(0, 8)}</Mono>
              </p>
            )}
            <p className="flex items-center gap-1 truncate">
              <span className="text-gray-500">{t('admin.ledger.hash')}: </span>
              <Mono title={tx.hash}>{tx.hash.slice(0, 16)}…</Mono>
              <CopyButton value={tx.hash} label={t('admin.ledger.copy_hash')} />
            </p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[30rem] text-left text-xs">
              <thead className="text-gray-500">
                <tr>
                  <th className="py-1.5 pr-3 font-medium">{t('admin.ledger.account')}</th>
                  <th className="py-1.5 pr-3 font-medium">{t('admin.ledger.owner')}</th>
                  <th className="py-1.5 pr-3 text-right font-medium">{t('common.amount')}</th>
                  <th className="py-1.5 text-right font-medium">{t('admin.ledger.balance_after')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {tx.entries.map((entry, index) => {
                  const mine = !!highlightOwnerId && entry.ownerType === 'player' && entry.ownerId === highlightOwnerId;
                  return (
                    <tr key={index} className={cx(mine && 'bg-amber-400/[0.07]')}>
                      <td className="py-1.5 pr-3">
                        <Badge tone={mine ? 'amber' : 'gray'}>{accountKindLabel(t, entry.accountKind)}</Badge>
                      </td>
                      <td className="max-w-48 py-1.5 pr-3">
                        <EntryOwner entry={entry} />
                      </td>
                      <td
                        className={cx(
                          'py-1.5 pr-3 text-right font-mono font-semibold tabular-nums',
                          entry.amount > 0 ? 'text-emerald-300' : 'text-rose-300',
                        )}
                      >
                        {signedCoins(entry.amount)}
                      </td>
                      <td className="py-1.5 text-right font-mono text-gray-400 tabular-nums">{coins(entry.balanceAfter)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </li>
  );
};

/** A list of ledger transactions; `highlightOwnerId` marks one player's entries and shows their net change. */
const LedgerTxList: React.FC<{ items: LedgerTxView[]; highlightOwnerId?: string; className?: string }> = ({ items, highlightOwnerId, className }) => (
  <ul className={cx('divide-y divide-white/5', className)}>
    {items.map((tx) => (
      <TxCard key={tx.id} tx={tx} highlightOwnerId={highlightOwnerId} />
    ))}
  </ul>
);

export default LedgerTxList;
