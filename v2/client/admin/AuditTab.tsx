import React from 'react';
import type { AdminAuditEntry } from '../../shared/types';
import { adminApi } from '../api';
import { Badge, Panel, PanelHeader } from '../../../components/ui';
import { AuditLogIcon } from '../../../components/icons';
import { useV2Text } from '../i18n';
import { ListState, LoadMore, Mono, TableWrap, Td, Th, THead, useAdminNav, usePaged } from './kit';

const KNOWN_ACTIONS = [
  'request.approve',
  'request.reject',
  'balance.adjust',
  'player.suspend',
  'player.reactivate',
  'hub.cancel',
  'config.update',
  'ledger.verify',
  'vault.mint',
  'app.version_switch',
];

const ACTION_TONES: Record<string, 'gray' | 'amber' | 'green' | 'red' | 'blue' | 'violet'> = {
  'request.approve': 'green',
  'request.reject': 'red',
  'balance.adjust': 'amber',
  'player.suspend': 'red',
  'player.reactivate': 'green',
  'hub.cancel': 'red',
  'config.update': 'violet',
  'ledger.verify': 'blue',
  'vault.mint': 'violet',
  'app.version_switch': 'violet',
};

const renderValue = (value: unknown): string => {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

/** Compact key/value view of an audit record's details (config changes shown as from → to). */
const Details: React.FC<{ details: Record<string, unknown> | null }> = ({ details }) => {
  if (!details || Object.keys(details).length === 0) return <span className="text-gray-600">—</span>;
  const entries = Object.entries(details);
  return (
    <dl className="space-y-0.5 text-xs">
      {entries.map(([key, value]) => {
        if (key === 'changed' && value && typeof value === 'object') {
          return (
            <div key={key} className="space-y-0.5">
              {Object.entries(value as Record<string, { from: unknown; to: unknown }>).map(([field, change]) => (
                <div key={field} className="break-all">
                  <dt className="inline font-semibold text-gray-300">{field}: </dt>
                  <dd className="inline font-mono text-gray-400">
                    {renderValue(change?.from)} → <span className="text-amber-200">{renderValue(change?.to)}</span>
                  </dd>
                </div>
              ))}
            </div>
          );
        }
        return (
          <div key={key} className="break-all">
            <dt className="inline text-gray-500">{key}: </dt>
            <dd className="inline font-mono text-gray-300">{renderValue(value)}</dd>
          </div>
        );
      })}
    </dl>
  );
};

const Target: React.FC<{ entry: AdminAuditEntry }> = ({ entry }) => {
  const { t } = useV2Text();
  const nav = useAdminNav();
  if (!entry.targetType) return <span className="text-gray-600">—</span>;
  const label = t(`admin.audit.target.${entry.targetType}`);
  if (entry.targetType === 'player' && entry.targetId) {
    return (
      <button type="button" onClick={() => nav.openPlayer(entry.targetId!)} className="text-left text-sky-300 hover:underline">
        {label} <Mono>{entry.targetId.slice(0, 8)}</Mono>
      </button>
    );
  }
  if (entry.targetType === 'hub' && entry.targetId) {
    return (
      <button type="button" onClick={() => nav.openHub(entry.targetId!)} className="text-left text-amber-200 hover:underline">
        {label} <Mono>{entry.targetId.slice(0, 8)}</Mono>
      </button>
    );
  }
  return (
    <span className="text-gray-300">
      {label} {entry.targetId && <Mono>{entry.targetId.length > 12 ? entry.targetId.slice(0, 8) : entry.targetId}</Mono>}
    </span>
  );
};

const AuditTab: React.FC = () => {
  const { t, ago, dateTime } = useV2Text();
  const list = usePaged((cursor) => adminApi.audit({ cursor }), []);

  return (
    <Panel className="overflow-hidden">
      <div className="p-5 sm:p-6">
        <PanelHeader icon={<AuditLogIcon />} title={t('admin.audit.title')} description={t('admin.audit.description')} />
      </div>
      <ListState loading={list.loading} error={list.error} empty={list.items.length === 0} emptyTitle={t('admin.audit.empty')} onRetry={list.reload}>
        <TableWrap minWidth="64rem" className="border-t border-white/5">
          <THead>
            <Th>{t('common.date')}</Th>
            <Th>{t('admin.audit.actor')}</Th>
            <Th>{t('admin.audit.action')}</Th>
            <Th>{t('admin.audit.target')}</Th>
            <Th>{t('common.details')}</Th>
            <Th>IP</Th>
          </THead>
          <tbody className="divide-y divide-white/5">
            {list.items.map((entry) => (
              <tr key={entry.id} className="align-top">
                <Td className="whitespace-nowrap text-xs text-gray-400">
                  <span title={dateTime(entry.createdAt)}>{ago(entry.createdAt)}</span>
                </Td>
                <Td>
                  <p className="font-medium text-white">{entry.actorName ?? '—'}</p>
                  {entry.actorRole && <p className="text-[11px] text-gray-500">{t(`admin.role.${entry.actorRole}`)}</p>}
                </Td>
                <Td>
                  <Badge tone={ACTION_TONES[entry.action] ?? 'gray'}>
                    {KNOWN_ACTIONS.includes(entry.action) ? t(`admin.audit.action.${entry.action}`) : entry.action}
                  </Badge>
                </Td>
                <Td className="text-xs">
                  <Target entry={entry} />
                </Td>
                <Td className="max-w-md">
                  <Details details={entry.details} />
                </Td>
                <Td>
                  <Mono>{entry.ip ?? '—'}</Mono>
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        <LoadMore hasMore={list.hasMore} loading={list.loadingMore} onClick={list.loadMore} />
      </ListState>
    </Panel>
  );
};

export default AuditTab;
