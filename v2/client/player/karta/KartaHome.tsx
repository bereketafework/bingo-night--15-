// Karta inside the player app: the online table I sit at comes first, then a game
// against the computer on this device that I opened, else the Karta lobby. Loaded
// on demand (cards, rules engine and computer players are not needed elsewhere).
import React, { useCallback, useState } from 'react';
import { kartaApi } from '../../api';
import { useV2 } from '../../realtime';
import { useAction } from '../shared';
import KartaLobby from './KartaLobby';
import { type LocalKarta, loadLocalKarta, newLocalKarta, saveLocalKarta } from './local';
import LocalTable from './LocalTable';
import OnlineTable from './OnlineTable';
import { RulesSheet } from './parts';
import SetupDialog, { type SetupChoice, type SetupKind } from './SetupDialog';

interface SetupRequest {
  kind: SetupKind;
  invite?: { id: string; name: string };
}

const KartaHome: React.FC = () => {
  const { player, karta, setKartaTable } = useV2();
  const { run, busy } = useAction();
  const playerId = player?.id ?? 'guest';

  const [local, setLocal] = useState<LocalKarta | null>(() => loadLocalKarta(playerId));
  const [view, setView] = useState<'lobby' | 'local'>('lobby');
  const [setup, setSetup] = useState<SetupRequest | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const saveLocal = useCallback(
    (game: LocalKarta | null) => {
      setLocal(game);
      saveLocalKarta(playerId, game);
    },
    [playerId],
  );

  const startLocal = (rules: LocalKarta['rules'], players: number, level: LocalKarta['level']) => {
    saveLocal(newLocalKarta(rules, players, level, player?.name ?? 'You'));
    setView('local');
    setSetup(null);
  };

  const start = (choice: SetupChoice) => {
    const request = setup;
    if (!request) return;
    if (request.kind === 'computer') {
      startLocal(choice.rules, choice.players, choice.level);
      return;
    }
    run('create', async () => {
      const table = await kartaApi.create({
        rules: choice.rules,
        seats: choice.players,
        turnSeconds: choice.turnSeconds,
        visibility: choice.visibility,
        stake: choice.stake,
        invite: request.invite ? [request.invite.id] : [],
      });
      setKartaTable(table);
      setSetup(null);
    });
  };

  const finished = !!local && local.state.phase === 'over';
  const leaveLocal = () => {
    if (finished) saveLocal(null);
    setView('lobby');
  };

  let screen: React.ReactNode;
  if (karta.current) {
    screen = <OnlineTable table={karta.current} />;
  } else if (view === 'local' && local) {
    screen = (
      <LocalTable
        game={local}
        onChange={saveLocal}
        onLeave={leaveLocal}
        onRestart={() => startLocal(local.rules, local.names.length, local.level)}
        onNewGame={() => setSetup({ kind: 'computer' })}
      />
    );
  } else {
    screen = (
      <KartaLobby
        resume={local && !finished ? local : null}
        onResume={() => setView('local')}
        onSetup={(kind, invite) => setSetup({ kind, invite })}
        onRules={() => setRulesOpen(true)}
      />
    );
  }

  return (
    <>
      {screen}
      <SetupDialog
        open={setup !== null}
        kind={setup?.kind ?? 'online'}
        invite={setup?.invite ?? null}
        busy={busy === 'create'}
        onClose={() => setSetup(null)}
        onStart={start}
      />
      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </>
  );
};

export default KartaHome;
