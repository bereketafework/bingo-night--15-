import React, { useEffect } from 'react';
import type { HubDetail } from '../../../shared/types';
import { cancelSpeech } from '../../../../services/gameLogic';
import { WarningIcon } from '../../../../components/icons';
import { Button, Panel } from '../../../../components/ui';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import HubWaiting from './HubWaiting';
import HubLive from './HubLive';
import HubResults from './HubResults';
import { HubHeader } from './parts';

/** The player's current hub, in whatever phase it is. */
const HubRoom: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  useEffect(() => () => cancelSpeech(), []);

  // Remount per hub so per-game state (manual marks, spoken numbers) starts fresh.
  switch (hub.status) {
    case 'waiting':
      return <HubWaiting key={hub.id} hub={hub} />;
    case 'running':
      return <HubLive key={hub.id} hub={hub} />;
    case 'finished':
      return <HubResults key={hub.id} hub={hub} />;
    default:
      return <HubCancelled hub={hub} />;
  }
};

const HubCancelled: React.FC<{ hub: HubDetail }> = ({ hub }) => {
  const { t } = useV2Text();
  const { dismissHub } = useV2();
  const reasonKey = `cancel_reason.${hub.cancelReason ?? ''}`;
  const reason = hub.cancelReason ? (t(reasonKey) === reasonKey ? hub.cancelReason : t(reasonKey)) : null;
  return (
    <div className="space-y-6">
      <HubHeader hub={hub} />
      <Panel className="flex flex-col items-center gap-3 p-8 text-center">
        <WarningIcon className="size-10 text-amber-400" />
        <h2 className="font-display text-2xl font-bold text-white">{t('player.cancelled.title')}</h2>
        {reason && <p className="text-gray-300">{t('player.cancelled.reason', { reason })}</p>}
        <p className="text-gray-400">{t('player.cancelled.refunded')}</p>
        <Button variant="primary" className="mt-2" onClick={dismissHub}>
          {t('player.results.back')}
        </Button>
      </Panel>
    </div>
  );
};

export default HubRoom;
