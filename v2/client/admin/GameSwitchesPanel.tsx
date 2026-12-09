// Super Admin on/off switches that take effect at once, laid out like the app
// version switch: coin returns to the admin, and Dama matches and Karta tables played for coins.
import React, { useState } from 'react';
import type { EconomyConfig } from '../../shared/config';
import { adminApi, V2ApiError } from '../api';
import { Badge, Button, ConfirmDialog, Panel, PanelHeader, cx } from '../../../components/ui';
import { CheckCircleIcon, Cog6ToothIcon } from '../../../components/icons';
import { useToast } from '../../../components/Toast';
import { useV2Text } from '../i18n';
import { ErrorBlock, LoadingBlock, useResource } from './kit';

type SwitchKey = Extract<keyof EconomyConfig, 'returnsEnabled' | 'damaStakesEnabled' | 'kartaStakesEnabled'>;
const SWITCHES: SwitchKey[] = ['returnsEnabled', 'damaStakesEnabled', 'kartaStakesEnabled'];

const ChoiceCard: React.FC<{ active: boolean; title: string; description: string; tone: 'on' | 'off' }> = ({ active, title, description, tone }) => {
  const { t } = useV2Text();
  return (
    <div
      className={cx(
        'rounded-2xl p-4 ring-1',
        active ? (tone === 'on' ? 'bg-emerald-400/10 ring-emerald-400/40' : 'bg-rose-400/10 ring-rose-400/40') : 'bg-black/20 ring-white/10',
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="font-display text-lg font-extrabold text-white">{title}</p>
        {active && (
          <Badge tone={tone === 'on' ? 'green' : 'red'}>
            <CheckCircleIcon className="size-3.5" /> {t('admin.version.active')}
          </Badge>
        )}
      </div>
      <p className="mt-1.5 text-sm text-gray-400">{description}</p>
    </div>
  );
};

const GameSwitchesPanel: React.FC<{ className?: string }> = ({ className }) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const { data, setData, loading, error, reload } = useResource(() => adminApi.config(), []);
  const [busy, setBusy] = useState<SwitchKey | null>(null);
  const [confirm, setConfirm] = useState<{ key: SwitchKey; value: boolean } | null>(null);

  const apply = async (key: SwitchKey, value: boolean) => {
    if (!data) return;
    setBusy(key);
    try {
      const updated = await adminApi.updateConfig({ [key]: value }, data.revision);
      setData(updated);
      toast.success(t(`admin.switch.${key}.${value ? 'turned_on' : 'turned_off'}`));
    } catch (err) {
      if (err instanceof V2ApiError && err.code === 'CONFIG_CHANGED') {
        // Someone saved settings meanwhile: load the latest and let the admin try again.
        await reload(true);
      }
      toast.error(errorText(err));
    } finally {
      setBusy(null);
      setConfirm(null);
    }
  };

  return (
    <Panel className={cx('p-5 sm:p-6', className)}>
      <PanelHeader icon={<Cog6ToothIcon />} title={t('admin.switch.title')} description={t('admin.switch.description')} />
      <div className="mt-5">
        {loading && !data ? (
          <LoadingBlock className="py-8" />
        ) : error && !data ? (
          <ErrorBlock error={error} onRetry={() => reload()} className="py-6" />
        ) : data ? (
          <div className="space-y-6">
            {SWITCHES.map((key) => {
              const on = data.config[key];
              return (
                <section key={key} aria-labelledby={`switch-${key}`} className="space-y-3">
                  <div>
                    <h3 id={`switch-${key}`} className="font-semibold text-white">
                      {t(`admin.switch.${key}.title`)}
                    </h3>
                    <p className="text-sm text-gray-400">{t(`admin.switch.${key}.hint`)}</p>
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <ChoiceCard active={on} tone="on" title={t(`admin.switch.${key}.on`)} description={t(`admin.switch.${key}.on_hint`)} />
                    <ChoiceCard active={!on} tone="off" title={t(`admin.switch.${key}.off`)} description={t(`admin.switch.${key}.off_hint`)} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button variant={on ? 'secondary' : 'primary'} disabled={on || busy !== null} loading={busy === key && !on} onClick={() => apply(key, true)}>
                      {t(`admin.switch.${key}.turn_on`)}
                    </Button>
                    <Button
                      variant={on ? 'danger' : 'secondary'}
                      disabled={!on || busy !== null}
                      loading={busy === key && on}
                      onClick={() => setConfirm({ key, value: false })}
                    >
                      {t(`admin.switch.${key}.turn_off`)}
                    </Button>
                  </div>
                </section>
              );
            })}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirm !== null}
        title={confirm ? t(`admin.switch.${confirm.key}.turn_off`) : ''}
        message={confirm ? t(`admin.switch.${confirm.key}.confirm`) : ''}
        confirmLabel={confirm ? t(`admin.switch.${confirm.key}.turn_off`) : ''}
        cancelLabel={t('common.cancel')}
        onCancel={() => setConfirm(null)}
        onConfirm={() => (confirm ? apply(confirm.key, confirm.value) : undefined)}
      />
    </Panel>
  );
};

export default GameSwitchesPanel;
