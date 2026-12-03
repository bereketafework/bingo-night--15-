import React, { useEffect, useId, useRef, useState } from 'react';
import { RETURN_REMARK_MAX_LENGTH, RETURN_REMARK_MIN_LENGTH, type PublicEconomyConfig } from '../../../shared/config';
import type { WalletBalances } from '../../../shared/types';
import { useToast } from '../../../../components/Toast';
import { Button, Modal, TextField, cx } from '../../../../components/ui';
import { newIdempotencyKey, playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { CoinAmount, CoinIcon } from '../../components/Coin';

const parseWhole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN);

/** Keeps one idempotency key per opened dialog, so a retried submit is applied once. */
function useDialogKey(open: boolean) {
  const key = useRef(newIdempotencyKey());
  useEffect(() => {
    if (open) key.current = newIdempotencyKey();
  }, [open]);
  return key;
}

const QuickAmounts: React.FC<{ amounts: number[]; onPick: (value: number) => void; active: number }> = ({ amounts, onPick, active }) => {
  const { coins } = useV2Text();
  return (
    <div className="flex flex-wrap gap-2">
      {amounts.map((amount) => (
        <button
          key={amount}
          type="button"
          onClick={() => onPick(amount)}
          className={cx(
            'flex items-center gap-1 rounded-full px-3 py-1 font-mono text-sm font-semibold ring-1 transition',
            active === amount ? 'bg-amber-400 text-gray-950 ring-amber-400' : 'bg-white/[0.04] text-gray-200 ring-white/10 hover:ring-amber-400/50',
          )}
        >
          <CoinIcon className="size-3.5" />
          {coins(amount)}
        </button>
      ))}
    </div>
  );
};

export const BuyCoinsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  config: PublicEconomyConfig;
  onDone: () => void;
}> = ({ open, onClose, config, onDone }) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const key = useDialogKey(open);
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setAmount('');
      setReference('');
      setNote('');
    }
  }, [open]);

  const value = parseWhole(amount);
  const valid = Number.isFinite(value) && value >= config.purchaseMin && value <= config.purchaseMax;
  const quick = [config.purchaseMin, 100, 250, 500, 1000, 5000].filter((n, i, all) => n >= config.purchaseMin && n <= config.purchaseMax && all.indexOf(n) === i);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    setBusy(true);
    try {
      await playerApi.requestPurchase({
        amount: value,
        paymentReference: reference.trim() || undefined,
        note: note.trim() || undefined,
        idempotencyKey: key.current,
      });
      toast.success(t('player.wallet.buy_sent'));
      onDone();
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={t('player.wallet.buy_title')}>
      <form onSubmit={submit} className="p-5 sm:p-6">
        <h2 className="pr-8 font-display text-xl font-bold text-white">{t('player.wallet.buy_title')}</h2>
        <p className="mt-1 text-sm text-gray-400">{t('player.wallet.buy_intro')}</p>

        {config.paymentInstructions.trim() && (
          <div className="mt-4 rounded-xl bg-sky-400/10 p-3 text-sm ring-1 ring-sky-400/20">
            <p className="font-semibold text-sky-200">{t('player.wallet.how_to_pay')}</p>
            <p className="mt-1 whitespace-pre-wrap text-sky-100/90">{config.paymentInstructions}</p>
          </div>
        )}

        <div className="mt-5 space-y-4">
          <QuickAmounts amounts={quick} active={value} onPick={(n) => setAmount(String(n))} />
          <TextField
            label={t('common.amount')}
            type="number"
            inputMode="numeric"
            min={config.purchaseMin}
            max={config.purchaseMax}
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            leading={<CoinIcon className="size-4" />}
            hint={t('player.wallet.range', { min: config.purchaseMin, max: config.purchaseMax })}
            error={amount && !valid ? t('error.AMOUNT_OUT_OF_RANGE', { min: config.purchaseMin, max: config.purchaseMax }) : undefined}
            required
            data-autofocus
          />
          <TextField
            label={t('player.wallet.payment_reference')}
            value={reference}
            maxLength={120}
            onChange={(e) => setReference(e.target.value)}
            hint={t('player.wallet.payment_reference_hint')}
          />
          <TextField
            label={
              <>
                {t('common.note')} <span className="text-gray-500">({t('common.optional')})</span>
              </>
            }
            value={note}
            maxLength={500}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!valid}>
            {t('player.wallet.send_request')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export const ReturnCoinsDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  config: PublicEconomyConfig;
  wallet: WalletBalances;
  onDone: () => void;
}> = ({ open, onClose, config, wallet, onDone }) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const key = useDialogKey(open);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [noteTouched, setNoteTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const remarkId = useId();

  useEffect(() => {
    if (open) {
      setAmount('');
      setNote('');
      setNoteTouched(false);
    }
  }, [open]);

  const max = Math.min(wallet.returnable, config.returnMax);
  const value = parseWhole(amount);
  const inRange = Number.isFinite(value) && value >= config.returnMin && value <= config.returnMax;
  const affordable = Number.isFinite(value) && value <= wallet.returnable;
  const remark = note.trim();
  const remarkValid = remark.length >= RETURN_REMARK_MIN_LENGTH;
  const remarkError = noteTouched && !remarkValid ? t('error.REMARK_REQUIRED', { min: RETURN_REMARK_MIN_LENGTH }) : null;
  const valid = inRange && affordable && remarkValid;
  const purchasedReturnable = config.returnableBuckets.includes('purchased');

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setNoteTouched(true);
    if (!valid || busy) return;
    setBusy(true);
    try {
      await playerApi.requestReturn({ amount: value, note: remark, idempotencyKey: key.current });
      toast.success(t('player.wallet.return_sent'));
      onDone();
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={t('player.wallet.return_title')}>
      <form onSubmit={submit} className="p-5 sm:p-6">
        <h2 className="pr-8 font-display text-xl font-bold text-white">{t('player.wallet.return_title')}</h2>
        <p className="mt-1 text-sm text-gray-400">
          {purchasedReturnable ? t('player.wallet.return_rules_purchased') : t('player.wallet.return_rules_winnings')}
        </p>
        <div className="mt-4 flex items-center justify-between gap-3 rounded-xl bg-white/[0.04] p-3 ring-1 ring-white/10">
          <span className="text-sm text-gray-300">{t('player.wallet.returnable_now')}</span>
          <CoinAmount value={wallet.returnable} className="text-lg text-emerald-300" />
        </div>
        {wallet.returnable < config.returnMin ? (
          <p className="mt-4 rounded-xl bg-amber-400/10 p-3 text-sm text-amber-100 ring-1 ring-amber-400/25">
            {t('player.wallet.return_minimum', { min: config.returnMin })}
          </p>
        ) : (
          <div className="mt-5 space-y-4">
            <TextField
              label={t('common.amount')}
              type="number"
              inputMode="numeric"
              min={config.returnMin}
              max={max}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              leading={<CoinIcon className="size-4" />}
              inputClassName="pr-20"
              trailing={
                <Button size="sm" variant="ghost" onClick={() => setAmount(String(max))}>
                  {t('player.wallet.max')}
                </Button>
              }
              hint={t('player.wallet.range', { min: config.returnMin, max })}
              error={
                amount && !inRange
                  ? t('error.AMOUNT_OUT_OF_RANGE', { min: config.returnMin, max: config.returnMax })
                  : amount && !affordable
                    ? t('player.wallet.return_too_much', { amount: wallet.returnable })
                    : undefined
              }
              required
              data-autofocus
            />
            <div>
              <label htmlFor={remarkId} className="mb-1.5 block text-sm font-medium text-gray-300">
                {t('player.wallet.remark')} <span className="text-rose-300">*</span>
                <span className="sr-only"> ({t('player.wallet.required')})</span>
              </label>
              <textarea
                id={remarkId}
                rows={3}
                value={note}
                maxLength={RETURN_REMARK_MAX_LENGTH}
                required
                aria-required="true"
                aria-invalid={remarkError ? true : undefined}
                aria-describedby={`${remarkId}-message`}
                onChange={(e) => setNote(e.target.value)}
                onBlur={() => setNoteTouched(true)}
                className={cx(
                  'block w-full resize-y rounded-xl bg-black/30 px-3.5 py-2.5 text-gray-100 ring-1 ring-inset placeholder:text-gray-500 focus:ring-2 focus:ring-amber-400 focus:outline-none',
                  remarkError ? 'ring-rose-500/70' : 'ring-white/10',
                )}
              />
              <div id={`${remarkId}-message`} className="mt-1.5 flex justify-between gap-3 text-xs">
                <span className={remarkError ? 'text-sm text-rose-400' : 'text-gray-500'}>{remarkError ?? t('player.wallet.return_note_hint')}</span>
                <span className="shrink-0 font-mono text-gray-600">
                  {note.length}/{RETURN_REMARK_MAX_LENGTH}
                </span>
              </div>
            </div>
            <p className="text-xs text-gray-500">{t('player.wallet.return_hold_note')}</p>
          </div>
        )}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!valid}>
            {t('player.wallet.send_request')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
