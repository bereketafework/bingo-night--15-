import React, { useEffect, useState } from 'react';
import type { HubDetail } from '../../../shared/types';
import { useToast } from '../../../../components/Toast';
import { Button, Modal } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import { useV2 } from '../../realtime';
import { useAction } from '../shared';
import CardPicker, { type CardPickerState, cardChoiceOf, initialCardPicker } from './CardPicker';
import { savedCardsStore } from './savedCardsStore';

/** Swaps my card before the game starts; every change counts toward the hub's limit. */
const ChangeCardDialog: React.FC<{ hub: HubDetail; open: boolean; onClose: () => void }> = ({ hub, open, onClose }) => {
  const { t } = useV2Text();
  const { config, setCurrentHub } = useV2();
  const toast = useToast();
  const { run, busy } = useAction();
  const [picker, setPicker] = useState<CardPickerState>(initialCardPicker);

  useEffect(() => {
    if (open) setPicker(initialCardPicker());
  }, [open]);

  const left = hub.me?.shufflesLeft ?? 0;
  const choice = cardChoiceOf(picker, config);
  const canSubmit = choice !== null && left > 0 && busy === null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || !choice) return;
    run('change', async () => {
      setCurrentHub(await playerApi.changeCard(hub.id, choice));
      if (choice.source === 'custom' && choice.saveAs) savedCardsStore.invalidate();
      toast.success(t('player.hub.card_changed'));
      onClose();
    });
  };

  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={t('player.hub.change_title')} size="lg">
      <form onSubmit={submit} className="p-5 sm:p-6">
        <h2 className="pr-8 font-display text-xl font-bold text-white">{t('player.hub.change_title')}</h2>
        <p className="mt-1 text-sm text-gray-400">{left > 0 ? t('player.hub.changes_left', { count: left }) : t('player.hub.no_changes_left')}</p>
        <CardPicker className="mt-5" value={picker} onChange={setPicker} config={config} systemLabel={t('player.hub.new_system_card')} />
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy !== null}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy === 'change'} disabled={!canSubmit}>
            {t('player.hub.change_submit')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default ChangeCardDialog;
