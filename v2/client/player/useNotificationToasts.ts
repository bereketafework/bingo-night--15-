import { useEffect, useRef } from 'react';
import { useToast } from '../../../components/Toast';
import type { PlayerNotification } from '../../shared/types';
import { useV2Text } from '../i18n';
import { useV2 } from '../realtime';

const SUCCESS = new Set(['game_won', 'request_approved', 'join_approved']);
const ERROR = new Set(['request_rejected', 'kicked', 'account_suspended', 'hub_cancelled']);

/** Turns pushed notifications into toasts, once each. */
export function useNotificationToasts() {
  const { notifications, dropNotification } = useV2();
  const toast = useToast();
  const { t, coins } = useV2Text();
  const shown = useRef(new Set<string>());

  useEffect(() => {
    for (const notification of notifications) {
      if (shown.current.has(notification.id)) continue;
      shown.current.add(notification.id);
      const message = notificationText(notification, t, coins);
      if (SUCCESS.has(notification.kind)) toast.success(message);
      else if (ERROR.has(notification.kind)) toast.error(message);
      else toast.info(message);
      dropNotification(notification.id);
    }
  }, [notifications, dropNotification, toast, t, coins]);
}

export function notificationText(
  notification: PlayerNotification,
  t: (key: string, vars?: Record<string, string | number>) => string,
  coins: (value: number) => string,
): string {
  const params = { ...notification.params };
  for (const key of ['amount', 'stake']) {
    if (typeof params[key] === 'number') params[key] = coins(Math.abs(params[key] as number));
  }
  if (notification.kind === 'hub_cancelled' && typeof params.reason === 'string') {
    const reasonKey = `cancel_reason.${params.reason}`;
    const translated = t(reasonKey);
    params.reason = translated === reasonKey ? String(notification.params.reason) : translated;
  }
  // Karta invitations name the game (Konker or Seka).
  if (notification.kind === 'karta_invite' && typeof params.mode === 'string') {
    params.mode = t(`karta.mode.${params.mode}`);
  }
  switch (notification.kind) {
    case 'request_approved':
    case 'request_rejected':
      return t(`player.notify.${notification.kind}_${notification.params.type === 'return' ? 'return' : 'purchase'}`, params);
    case 'join_declined':
      return t(notification.params.player ? 'player.notify.invite_declined' : 'player.notify.join_declined', params);
    case 'balance_adjusted':
      return t(Number(notification.params.amount) >= 0 ? 'player.notify.balance_credited' : 'player.notify.balance_debited', params);
    default:
      return t(`player.notify.${notification.kind}`, params);
  }
}
