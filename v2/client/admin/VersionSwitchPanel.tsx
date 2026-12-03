// Super Admin switch between v1 (manager-hosted games) and v2 (player hubs and
// coins). Used in the admin console and in the v1 Super Admin dashboard.
import React, { useState } from 'react';
import type { AppVersion } from '../../shared/types';
import { versionApi, V2ApiError } from '../api';
import { Badge, Button, ConfirmDialog, Panel, PanelHeader, cx } from '../../../components/ui';
import { AdminIcon, CheckCircleIcon, LinkIcon, RefreshIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { useV2Text } from '../i18n';
import { Callout, ErrorBlock, LoadingBlock, useResource } from './kit';

type Target = AppVersion | 'default';

const VersionCard: React.FC<{ version: AppVersion; active: boolean; title: string; description: string }> = ({ version, active, title, description }) => {
  const { t } = useV2Text();
  return (
    <div className={cx('rounded-2xl p-4 ring-1', active ? 'bg-amber-400/10 ring-amber-400/40' : 'bg-black/20 ring-white/10')}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-lg font-extrabold text-white">
          {version.toUpperCase()} <span className="font-sans text-sm font-semibold text-gray-300">· {title}</span>
        </p>
        {active && (
          <Badge tone="amber">
            <CheckCircleIcon className="size-3.5" /> {t('admin.version.active')}
          </Badge>
        )}
      </div>
      <p className="mt-1.5 text-sm text-gray-400">{description}</p>
    </div>
  );
};

/** Shows the active version and lets a Super Admin switch without restarting the server. */
const VersionSwitchPanel: React.FC<{ className?: string; showConsoleLink?: boolean }> = ({ className, showConsoleLink }) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const { data: config, setData, loading, error, reload } = useResource(() => versionApi.appConfig(), []);
  const [busy, setBusy] = useState<Target | null>(null);
  const [confirm, setConfirm] = useState<{ target: Target; liveHubs: number } | null>(null);
  const [switched, setSwitched] = useState(false);

  const doSwitch = async (target: Target, force = false) => {
    setBusy(target);
    try {
      const result = await versionApi.switchVersion(target, force);
      setData(result);
      setConfirm(null);
      setSwitched(true);
      toast.success(
        result.cancelledHubs > 0
          ? t('admin.version.switched_cancelled', { version: result.version.toUpperCase(), count: result.cancelledHubs })
          : t('admin.version.switched', { version: result.version.toUpperCase() }),
      );
    } catch (err) {
      if (err instanceof V2ApiError && err.code === 'LIVE_HUBS' && !force) {
        setConfirm({ target, liveHubs: Number(err.details?.liveHubs ?? 0) });
      } else {
        setConfirm(null);
        toast.error(errorText(err));
      }
    } finally {
      setBusy(null);
    }
  };

  const sourceText = config ? t(`admin.version.source.${config.source}`) : '';

  return (
    <Panel className={cx('p-5 sm:p-6', className)}>
      <PanelHeader
        icon={<AdminIcon />}
        title={t('admin.version.title')}
        description={t('admin.version.description')}
        actions={
          showConsoleLink && (
            <a
              href="/admin"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-white/5 px-3 text-sm font-semibold text-gray-100 ring-1 ring-white/10 ring-inset hover:bg-white/10 [&_svg]:size-4"
            >
              <LinkIcon /> {t('admin.version.open_console')}
            </a>
          )
        }
      />

      <div className="mt-5">
        {loading && !config ? (
          <LoadingBlock className="py-8" />
        ) : error && !config ? (
          <ErrorBlock error={error} onRetry={() => reload()} className="py-6" />
        ) : config ? (
          <div className="space-y-4">
            <div className="grid gap-3 md:grid-cols-2">
              <VersionCard version="v1" active={config.version === 'v1'} title={t('admin.version.v1_title')} description={t('admin.version.v1_description')} />
              <VersionCard version="v2" active={config.version === 'v2'} title={t('admin.version.v2_title')} description={t('admin.version.v2_description')} />
            </div>

            <dl className="grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
              <dt className="text-gray-500">{t('admin.version.source_label')}</dt>
              <dd className="text-gray-200">{sourceText}</dd>
              <dt className="text-gray-500">{t('admin.version.server_default')}</dt>
              <dd className="text-gray-200">{config.serverDefault.toUpperCase()}</dd>
              <dt className="text-gray-500">{t('admin.version.v2_supported')}</dt>
              <dd className="text-gray-200">{config.v2Supported ? t('common.yes') : t('common.no')}</dd>
            </dl>

            {!config.v2Supported && <Callout tone="red">{t('admin.version.v2_unsupported')}</Callout>}
            {config.source === 'cli' && <Callout tone="amber">{t('admin.version.cli_note')}</Callout>}

            <div className="flex flex-wrap gap-2">
              <Button
                variant={config.version === 'v1' ? 'secondary' : 'primary'}
                disabled={config.version === 'v1' || busy !== null}
                loading={busy === 'v1'}
                onClick={() => doSwitch('v1')}
              >
                {t('admin.version.use_v1')}
              </Button>
              <Button
                variant={config.version === 'v2' ? 'secondary' : 'primary'}
                disabled={config.version === 'v2' || !config.v2Supported || busy !== null}
                loading={busy === 'v2'}
                onClick={() => doSwitch('v2')}
                title={!config.v2Supported ? t('admin.version.v2_unsupported') : undefined}
              >
                {t('admin.version.use_v2')}
              </Button>
              <Button disabled={busy !== null || config.source === 'env' || config.source === 'fallback'} loading={busy === 'default'} onClick={() => doSwitch('default')}>
                {t('admin.version.use_default', { version: config.serverDefault.toUpperCase() })}
              </Button>
            </div>

            {switched && (
              <Callout tone="blue" icon={<RefreshIcon className="mt-0.5 size-5 shrink-0" />}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p>{t('admin.version.reload_hint')}</p>
                  <Button size="sm" variant="info" onClick={() => window.location.reload()}>
                    {t('admin.version.reload')}
                  </Button>
                </div>
              </Callout>
            )}

            <div className="rounded-xl bg-black/20 p-3.5 text-xs text-gray-400 ring-1 ring-white/5">
              <p className="font-semibold text-gray-300">{t('admin.version.startup_title')}</p>
              <p className="mt-1">{t('admin.version.startup_hint')}</p>
              <pre className="mt-2 overflow-x-auto font-mono text-[11px] leading-relaxed text-gray-300">
                {'npm run dev:v1      npm run dev:v2\nnpm run start:v1    npm run start:v2\nnode dist/server.cjs --app-version=v2\nAPP_VERSION=v2  (.env.local / docker)'}
              </pre>
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={t('admin.version.confirm_title')}
        message={t('admin.version.confirm_message', { count: confirm?.liveHubs ?? 0 })}
        confirmLabel={t('admin.version.confirm_switch')}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirm(null)}
        onConfirm={() => (confirm ? doSwitch(confirm.target, true) : undefined)}
      />
    </Panel>
  );
};

export default VersionSwitchPanel;
