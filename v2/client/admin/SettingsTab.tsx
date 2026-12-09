// Super Admin: every rule of the coin economy and game hubs.
import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  ALL_PATTERNS,
  CALL_SPEEDS,
  type EconomyConfig,
  RETURNABLE_CANDIDATES,
  type WalletBucket,
  validateEconomyConfig,
} from '../../shared/config';
import { WinningPattern } from '../../../types';
import { PATTERN_TEXT } from '../../../constants';
import { adminApi, V2ApiError } from '../api';
import { Button, ConfirmDialog, Panel, PanelHeader, TextField, cx } from '../../../components/ui';
import { CloseIcon, Cog6ToothIcon, GamepadIcon, PrizeIcon, StakeIcon, UserPlusIcon } from '../../../components/icons';
import WinningPatternVisualizer from '../../../components/WinningPatternVisualizer';
import { useToast } from '../../../components/Toast';
import { useLanguage } from '../../../contexts/LanguageContext';
import { useV2Text } from '../i18n';
import { Callout, ErrorBlock, LoadingBlock, TextAreaField, ToggleField, useResource } from './kit';

type Key = keyof EconomyConfig;

/** A Dama piece, for the Dama settings section. */
const DamaIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} className={className} aria-hidden="true">
    <ellipse cx="12" cy="14.5" rx="8" ry="3.5" />
    <path d="M4 14.5v-3c0-1.9 3.6-3.5 8-3.5s8 1.6 8 3.5v3" />
    <ellipse cx="12" cy="11.5" rx="4" ry="1.6" />
  </svg>
);

/** Two fanned cards, for the Karta settings section. */
const KartaIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" className={className} aria-hidden="true">
    <rect x="3.5" y="5" width="10" height="14.5" rx="1.6" transform="rotate(-12 8.5 12.25)" />
    <rect x="10" y="4" width="10" height="14.5" rx="1.6" transform="rotate(10 15 11.25)" />
    <path d="M15 14.2s-2.6-1.6-2.6-3.3a1.3 1.3 0 0 1 2.6-.6 1.3 1.3 0 0 1 2.6.6c0 1.7-2.6 3.3-2.6 3.3Z" />
  </svg>
);

// --- Field components ---

const NumberSetting: React.FC<{
  field: Key | string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
  min?: number;
  suffix?: string;
  hintVars?: Record<string, string | number>;
}> = ({ field, value, onChange, step = 1, min = 0, suffix, hintVars }) => {
  const { t } = useV2Text();
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : '');
  useEffect(() => {
    // Follow outside changes (reset / reload) without fighting the user's typing.
    if (Number.isFinite(value) && Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <TextField
      label={t(`admin.cfg.${field}`)}
      hint={t(`admin.cfg.${field}.hint`, hintVars)}
      type="number"
      inputMode={step < 1 ? 'decimal' : 'numeric'}
      min={min}
      step={step}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        onChange(e.target.value === '' ? Number.NaN : Number(e.target.value));
      }}
      trailing={suffix ? <span className="pr-2 text-sm text-gray-400">{suffix}</span> : undefined}
    />
  );
};

const StakeOptionsEditor: React.FC<{ value: number[]; onChange: (value: number[]) => void }> = ({ value, onChange }) => {
  const { t, coins } = useV2Text();
  const [text, setText] = useState('');
  const id = useId();
  const amount = Number(text);
  const valid = Number.isSafeInteger(amount) && amount > 0 && !value.includes(amount);
  const add = () => {
    if (!valid) return;
    onChange([...value, amount].sort((a, b) => a - b));
    setText('');
  };
  return (
    <div className="sm:col-span-2">
      <p id={id} className="mb-1.5 text-sm font-medium text-gray-300">
        {t('admin.cfg.stakeOptions')}
      </p>
      <ul aria-labelledby={id} className="flex flex-wrap gap-2">
        {value.map((stake) => (
          <li key={stake} className="inline-flex items-center gap-1 rounded-full bg-amber-400/10 py-1 pr-1 pl-3 text-sm font-semibold text-amber-200 ring-1 ring-amber-400/25">
            {coins(stake)}
            <button
              type="button"
              onClick={() => onChange(value.filter((s) => s !== stake))}
              className="rounded-full p-0.5 text-amber-300/70 hover:bg-amber-400/20 hover:text-amber-100"
              aria-label={t('admin.settings.remove_stake', { stake })}
            >
              <CloseIcon className="size-3.5" />
            </button>
          </li>
        ))}
        {value.length === 0 && <li className="text-sm text-rose-300">{t('admin.settings.no_stakes')}</li>}
      </ul>
      <div className="mt-2 flex max-w-xs gap-2">
        <TextField
          aria-label={t('admin.settings.add_stake')}
          className="flex-1"
          type="number"
          inputMode="numeric"
          min={1}
          step={1}
          value={text}
          placeholder={t('admin.settings.add_stake')}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              add();
            }
          }}
        />
        <Button onClick={add} disabled={!valid} className="h-11">
          {t('admin.settings.add')}
        </Button>
      </div>
      <p className="mt-1.5 text-xs text-gray-500">{t('admin.cfg.stakeOptions.hint')}</p>
    </div>
  );
};

const PatternsEditor: React.FC<{ value: string[]; onChange: (value: string[]) => void }> = ({ value, onChange }) => {
  const { t } = useV2Text();
  const { t_str } = useLanguage();
  const toggle = (pattern: string) =>
    onChange(value.includes(pattern) ? value.filter((p) => p !== pattern) : ALL_PATTERNS.filter((p) => p === pattern || value.includes(p)));
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-1.5 text-sm font-medium text-gray-300">{t('admin.cfg.enabledPatterns')}</legend>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {ALL_PATTERNS.map((pattern) => {
          const checked = value.includes(pattern);
          const text = PATTERN_TEXT[pattern as WinningPattern];
          return (
            <label
              key={pattern}
              className={cx(
                'flex cursor-pointer items-center gap-3 rounded-xl p-3 ring-1 transition',
                checked ? 'bg-amber-400/10 ring-amber-400/40' : 'bg-white/[0.03] ring-white/10 hover:bg-white/[0.06]',
              )}
            >
              <input type="checkbox" checked={checked} onChange={() => toggle(pattern)} className="size-4 accent-amber-400" />
              <WinningPatternVisualizer pattern={pattern as WinningPattern} size="tiny" />
              <span className="font-medium text-white">{text ? t_str(text.name) : pattern}</span>
            </label>
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-gray-500">{t('admin.cfg.enabledPatterns.hint')}</p>
    </fieldset>
  );
};

const ReturnableEditor: React.FC<{ value: WalletBucket[]; onChange: (value: WalletBucket[]) => void }> = ({ value, onChange }) => {
  const { t } = useV2Text();
  return (
    <fieldset className="sm:col-span-2">
      <legend className="mb-1.5 text-sm font-medium text-gray-300">{t('admin.cfg.returnableBuckets')}</legend>
      <div className="flex flex-wrap gap-2">
        {RETURNABLE_CANDIDATES.map((bucket) => {
          const checked = value.includes(bucket);
          return (
            <label
              key={bucket}
              className={cx(
                'flex cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 ring-1 transition',
                checked ? 'bg-amber-400/10 ring-amber-400/40' : 'bg-white/[0.03] ring-white/10 hover:bg-white/[0.06]',
              )}
            >
              <input
                type="checkbox"
                checked={checked}
                onChange={() =>
                  onChange(checked ? value.filter((b) => b !== bucket) : RETURNABLE_CANDIDATES.filter((b) => b === bucket || value.includes(b)))
                }
                className="size-4 accent-amber-400"
              />
              <span className="font-medium text-white">{t(`bucket.${bucket}`)}</span>
            </label>
          );
        })}
        <span className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-gray-500 ring-1 ring-white/5" aria-disabled="true">
          <input type="checkbox" checked={false} disabled className="size-4" readOnly />
          {t('bucket.bonus')}
        </span>
      </div>
      <p className="mt-1.5 text-xs text-gray-500">{t('admin.cfg.returnableBuckets.hint')}</p>
    </fieldset>
  );
};

const Section: React.FC<{ icon: React.ReactNode; title: string; description: string; children: React.ReactNode }> = ({
  icon,
  title,
  description,
  children,
}) => (
  <Panel className="p-5 sm:p-6">
    <PanelHeader icon={icon} title={title} description={description} />
    <div className="mt-5 grid gap-x-5 gap-y-5 sm:grid-cols-2">{children}</div>
  </Panel>
);

const Toggle: React.FC<{ field: Key; draft: EconomyConfig; set: <K extends Key>(key: K, value: EconomyConfig[K]) => void; tone?: 'amber' | 'red' }> = ({
  field,
  draft,
  set,
  tone,
}) => {
  const { t } = useV2Text();
  return (
    <div className="rounded-xl bg-black/20 p-3.5 ring-1 ring-white/5 sm:col-span-2">
      <ToggleField
        label={t(`admin.cfg.${field}`)}
        hint={t(`admin.cfg.${field}.hint`)}
        checked={draft[field] as boolean}
        onChange={(checked) => set(field, checked as any)}
        tone={tone}
      />
    </div>
  );
};

// --- Tab ---

const formatValue = (value: unknown) => (Array.isArray(value) ? value.join(', ') : typeof value === 'object' && value ? JSON.stringify(value) : String(value));

const SettingsTab: React.FC = () => {
  const { t, dateTime, errorText } = useV2Text();
  const toast = useToast();
  const { data: meta, setData, loading, error, reload } = useResource(() => adminApi.config(), []);
  const [draft, setDraft] = useState<EconomyConfig | null>(null);
  const [serverErrors, setServerErrors] = useState<string[]>([]);
  const [stale, setStale] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (meta) {
      setDraft(JSON.parse(JSON.stringify(meta.config)));
      setStale(false);
      setServerErrors([]);
    }
  }, [meta]);

  const changes = useMemo(() => {
    if (!meta || !draft) return {} as Partial<EconomyConfig>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(draft) as Key[]) {
      if (JSON.stringify(draft[key]) !== JSON.stringify(meta.config[key])) out[key] = draft[key];
    }
    return out as Partial<EconomyConfig>;
  }, [draft, meta]);
  const changedKeys = Object.keys(changes) as Key[];
  const validation = useMemo(
    () => (meta && changedKeys.length ? validateEconomyConfig(changes, meta.config) : { ok: true, errors: [] as string[] }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [changes, meta],
  );

  if (loading && !meta) return <LoadingBlock />;
  if (error && !meta) return <ErrorBlock error={error} onRetry={() => reload()} />;
  if (!meta || !draft) return null;

  const set = <K extends Key>(key: K, value: EconomyConfig[K]) => setDraft((d) => (d ? { ...d, [key]: value } : d));
  const setCallInterval = (speed: (typeof CALL_SPEEDS)[number], value: number) =>
    setDraft((d) => (d ? { ...d, callIntervalsMs: { ...d.callIntervalsMs, [speed]: value } } : d));

  const save = async () => {
    try {
      const updated = await adminApi.updateConfig(changes, meta.revision);
      setData(updated);
      setConfirming(false);
      toast.success(t('admin.settings.saved', { revision: updated.revision }));
    } catch (err) {
      setConfirming(false);
      if (err instanceof V2ApiError && err.code === 'CONFIG_CHANGED') {
        setStale(true);
      } else if (err instanceof V2ApiError && err.code === 'INVALID_CONFIG' && Array.isArray(err.details)) {
        setServerErrors(err.details as string[]);
      } else {
        toast.error(errorText(err));
      }
    }
  };

  const fieldLabel = (key: Key) => t(`admin.cfg.${key}`);
  const errors = [...validation.errors, ...serverErrors];

  return (
    <div className="space-y-6 pb-28">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-400">
          {meta.updatedAt
            ? t('admin.settings.last_updated', { name: meta.updatedBy ?? '?', date: dateTime(meta.updatedAt), revision: meta.revision })
            : t('admin.settings.defaults')}
        </p>
        <Button size="sm" variant="ghost" onClick={() => reload()}>
          {t('admin.settings.reload')}
        </Button>
      </div>

      {stale && (
        <Callout tone="red">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{t('error.CONFIG_CHANGED')}</p>
            <Button size="sm" onClick={() => reload()}>
              {t('admin.settings.reload')}
            </Button>
          </div>
        </Callout>
      )}

      <Section icon={<UserPlusIcon />} title={t('admin.settings.registration')} description={t('admin.settings.registration_hint')}>
        <Toggle field="registrationOpen" draft={draft} set={set} />
        <NumberSetting field="signupBonus" value={draft.signupBonus} onChange={(v) => set('signupBonus', v)} />
        <NumberSetting field="maxRegistrationsPerIpPerDay" value={draft.maxRegistrationsPerIpPerDay} onChange={(v) => set('maxRegistrationsPerIpPerDay', v)} />
        <Toggle field="signupBonusRequiresVerifiedEmail" draft={draft} set={set} />
      </Section>

      <Section icon={<GamepadIcon />} title={t('admin.settings.hubs')} description={t('admin.settings.hubs_hint')}>
        <Toggle field="newHubsPaused" draft={draft} set={set} tone="red" />
        <NumberSetting field="houseFeePercent" value={draft.houseFeePercent} onChange={(v) => set('houseFeePercent', v)} step={0.01} suffix="%" />
        <NumberSetting field="maxOpenHubsPerStake" value={draft.maxOpenHubsPerStake} onChange={(v) => set('maxOpenHubsPerStake', v)} min={1} />
        <StakeOptionsEditor value={draft.stakeOptions} onChange={(v) => set('stakeOptions', v)} />
        <Toggle field="allowCustomStake" draft={draft} set={set} />
        <NumberSetting field="minStake" value={draft.minStake} onChange={(v) => set('minStake', v)} min={1} />
        <NumberSetting field="maxStake" value={draft.maxStake} onChange={(v) => set('maxStake', v)} min={1} />
        <NumberSetting field="minPlayersToStart" value={draft.minPlayersToStart} onChange={(v) => set('minPlayersToStart', v)} min={2} />
        <NumberSetting field="maxPlayersPerHub" value={draft.maxPlayersPerHub} onChange={(v) => set('maxPlayersPerHub', v)} min={2} />
        <NumberSetting field="hubWaitTimeoutMinutes" value={draft.hubWaitTimeoutMinutes} onChange={(v) => set('hubWaitTimeoutMinutes', v)} min={1} />
        <NumberSetting field="startCountdownSeconds" value={draft.startCountdownSeconds} onChange={(v) => set('startCountdownSeconds', v)} />
        <Toggle field="customCardsEnabled" draft={draft} set={set} />
        <NumberSetting field="maxSavedCards" value={draft.maxSavedCards} onChange={(v) => set('maxSavedCards', v)} />
        {CALL_SPEEDS.map((speed) => (
          <NumberSetting
            key={speed}
            field={`callIntervalsMs.${speed}`}
            value={draft.callIntervalsMs[speed]}
            onChange={(v) => setCallInterval(speed, v)}
            min={1000}
            step={100}
            suffix="ms"
            hintVars={{ seconds: Number.isFinite(draft.callIntervalsMs[speed]) ? (draft.callIntervalsMs[speed] / 1000).toFixed(1) : '—' }}
          />
        ))}
        <PatternsEditor value={draft.enabledPatterns} onChange={(v) => set('enabledPatterns', v)} />
      </Section>

      <Section icon={<DamaIcon />} title={t('admin.settings.dama')} description={t('admin.settings.dama_hint')}>
        <Toggle field="damaStakesEnabled" draft={draft} set={set} />
        <Toggle field="damaFeeOnDraw" draft={draft} set={set} />
      </Section>

      <Section icon={<KartaIcon />} title={t('admin.settings.karta')} description={t('admin.settings.karta_hint')}>
        <Toggle field="kartaStakesEnabled" draft={draft} set={set} />
      </Section>

      <Section icon={<StakeIcon />} title={t('admin.settings.buying')} description={t('admin.settings.buying_hint')}>
        <NumberSetting field="purchaseMin" value={draft.purchaseMin} onChange={(v) => set('purchaseMin', v)} min={1} />
        <NumberSetting field="purchaseMax" value={draft.purchaseMax} onChange={(v) => set('purchaseMax', v)} min={1} />
        <NumberSetting field="purchaseMaxPending" value={draft.purchaseMaxPending} onChange={(v) => set('purchaseMaxPending', v)} min={1} />
        <NumberSetting field="purchaseSuperAdminAbove" value={draft.purchaseSuperAdminAbove} onChange={(v) => set('purchaseSuperAdminAbove', v)} />
        <TextAreaField
          className="sm:col-span-2"
          label={t('admin.cfg.paymentInstructions')}
          hint={t('admin.cfg.paymentInstructions.hint')}
          value={draft.paymentInstructions}
          onChange={(v) => set('paymentInstructions', v)}
          rows={4}
          maxLength={2000}
        />
      </Section>

      <Section icon={<PrizeIcon />} title={t('admin.settings.returning')} description={t('admin.settings.returning_hint')}>
        <Toggle field="returnsEnabled" draft={draft} set={set} />
        <ReturnableEditor value={draft.returnableBuckets} onChange={(v) => set('returnableBuckets', v)} />
        <NumberSetting field="returnMin" value={draft.returnMin} onChange={(v) => set('returnMin', v)} min={1} />
        <NumberSetting field="returnMax" value={draft.returnMax} onChange={(v) => set('returnMax', v)} min={1} />
        <NumberSetting field="returnMaxPending" value={draft.returnMaxPending} onChange={(v) => set('returnMaxPending', v)} min={1} />
        <NumberSetting field="returnDailyLimit" value={draft.returnDailyLimit} onChange={(v) => set('returnDailyLimit', v)} />
        <NumberSetting field="returnSuperAdminAbove" value={draft.returnSuperAdminAbove} onChange={(v) => set('returnSuperAdminAbove', v)} />
      </Section>

      {/* Save bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-gray-950/90 backdrop-blur-lg">
        <div className="mx-auto flex max-w-[110rem] flex-col gap-3 px-4 py-3 sm:px-6 md:flex-row md:items-center">
          <div className="min-w-0 flex-1 text-sm">
            {errors.length > 0 ? (
              <ul className="max-h-20 list-disc space-y-0.5 overflow-auto pl-5 text-rose-300" role="alert">
                {errors.map((message, index) => (
                  <li key={index}>{message}</li>
                ))}
              </ul>
            ) : changedKeys.length ? (
              <p className="text-amber-200">{t('admin.settings.unsaved', { count: changedKeys.length })}</p>
            ) : (
              <p className="flex items-center gap-2 text-gray-500">
                <Cog6ToothIcon className="size-4" /> {t('admin.settings.no_changes')}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Button
              disabled={!changedKeys.length}
              onClick={() => {
                setDraft(JSON.parse(JSON.stringify(meta.config)));
                setServerErrors([]);
              }}
            >
              {t('admin.settings.discard')}
            </Button>
            <Button variant="primary" disabled={!changedKeys.length || !validation.ok || stale} onClick={() => setConfirming(true)}>
              {t('admin.settings.save')}
            </Button>
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t('admin.settings.confirm_title')}
        message={
          <div className="space-y-2">
            <p>{t('admin.settings.confirm_message')}</p>
            <ul className="max-h-60 space-y-1 overflow-auto rounded-xl bg-black/30 p-3 text-xs">
              {changedKeys.map((key) => (
                <li key={key}>
                  <span className="font-semibold text-white">{fieldLabel(key)}</span>
                  <span className="block font-mono break-all text-gray-400">
                    {formatValue(meta.config[key])} → <span className="text-amber-200">{formatValue(draft[key])}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        }
        confirmLabel={t('admin.settings.save')}
        cancelLabel={t('common.cancel')}
        tone="primary"
        onCancel={() => setConfirming(false)}
        onConfirm={save}
      />
    </div>
  );
};

export default SettingsTab;
