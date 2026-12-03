import React, { useEffect, useState } from 'react';
import { CARD_NAME_MAX_LENGTH } from '../../../shared/config';
import type { SavedCard } from '../../../shared/types';
import { useToast } from '../../../../components/Toast';
import { Button, Modal, TextField } from '../../../../components/ui';
import { playerApi } from '../../api';
import { useV2Text } from '../../i18n';
import CardGridEditor from './CardGridEditor';
import { type CardDraft, draftFromCard, draftToCard, emptyDraft } from './cardDraft';
import { savedCardsStore } from './savedCardsStore';

/** Creates a card for "My cards", or edits one (name and numbers). */
const CardEditorDialog: React.FC<{
  open: boolean;
  onClose: () => void;
  editing: SavedCard | null;
  defaultName: string;
}> = ({ open, onClose, editing, defaultName }) => {
  const { t, errorText } = useV2Text();
  const toast = useToast();
  const [draft, setDraft] = useState<CardDraft>(emptyDraft);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setDraft(editing ? draftFromCard(editing.card) : emptyDraft());
    setName(editing?.name ?? defaultName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  const card = draftToCard(draft);
  const trimmed = name.trim();
  const valid = card !== null && trimmed.length > 0;

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy || !card) return;
    setBusy(true);
    try {
      const saved = editing ? await playerApi.updateCard(editing.id, { name: trimmed, card }) : await playerApi.saveCard({ name: trimmed, card });
      savedCardsStore.upsert(saved);
      toast.success(t(editing ? 'player.cards.updated_toast' : 'player.cards.saved_toast', { name: saved.name }));
      onClose();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const title = editing ? t('player.cards.editor_edit') : t('player.cards.editor_new');
  return (
    <Modal open={open} onClose={busy ? () => {} : onClose} title={title} size="md">
      <form onSubmit={save} className="p-5 sm:p-6">
        <h2 className="pr-8 font-display text-xl font-bold text-white">{title}</h2>
        <p className="mt-1 text-sm text-gray-400">{t('player.cards.editor_hint')}</p>
        <TextField
          className="mt-5"
          label={t('player.cards.name')}
          value={name}
          maxLength={CARD_NAME_MAX_LENGTH}
          onChange={(e) => setName(e.target.value)}
          placeholder={t('player.cards.name_placeholder')}
          error={trimmed ? undefined : t('player.picker.name_required')}
          required
        />
        <CardGridEditor className="mt-5" draft={draft} onChange={setDraft} />
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={busy} disabled={!valid}>
            {t('player.cards.save')}
          </Button>
        </div>
      </form>
    </Modal>
  );
};

export default CardEditorDialog;
