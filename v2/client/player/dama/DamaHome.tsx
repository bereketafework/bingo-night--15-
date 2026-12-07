// Dama inside the player app: the online match I am in comes first, then a game on
// this device I opened, else the Dama lobby. Loaded on demand (board, rules engine
// and computer opponent are not needed for Bingo).
import React, { useCallback, useMemo, useState } from 'react';
import { damaApi } from '../../api';
import { useV2 } from '../../realtime';
import { useAction } from '../shared';
import DamaLobby from './DamaLobby';
import { type LocalGame as LocalGameData, type LocalSetup, loadLocalGame, newLocalGame, rebuildLocalGame, saveLocalGame } from './engine';
import LocalGame from './LocalGame';
import OnlineMatch from './OnlineMatch';
import { RulesSheet } from './parts';
import SetupDialog, { type SetupChoice, type SetupKind } from './SetupDialog';

interface SetupRequest {
  kind: SetupKind;
  opponent?: { id: string; name: string };
}

const DamaHome: React.FC = () => {
  const { player, dama, setDamaMatch } = useV2();
  const { run, busy } = useAction();
  const playerId = player?.id ?? 'guest';

  const [local, setLocal] = useState<LocalGameData | null>(() => loadLocalGame(playerId));
  const [view, setView] = useState<'lobby' | 'local'>('lobby');
  const [setup, setSetup] = useState<SetupRequest | null>(null);
  const [rulesOpen, setRulesOpen] = useState(false);

  const saveLocal = useCallback(
    (game: LocalGameData | null) => {
      setLocal(game);
      saveLocalGame(playerId, game);
    },
    [playerId],
  );

  const localInfo = useMemo(() => {
    if (!local) return null;
    const { state } = rebuildLocalGame(local);
    return { finished: !!state.result, moves: state.ply };
  }, [local]);

  const startLocal = (localSetup: LocalSetup) => {
    saveLocal(newLocalGame(localSetup));
    setView('local');
    setSetup(null);
  };

  const start = (choice: SetupChoice) => {
    const request = setup;
    if (!request) return;
    if (request.kind === 'computer' || request.kind === 'local') {
      const humanSide = choice.color === 'random' ? (Math.random() < 0.5 ? 'light' : 'dark') : choice.color;
      startLocal({ kind: request.kind, rules: choice.rules, level: choice.level, humanSide, options: choice.options });
      return;
    }
    run('create', async () => {
      const match = await damaApi.create({
        rules: choice.rules,
        timeControl: choice.timeControl,
        color: choice.color,
        visibility: request.kind === 'challenge' ? 'private' : choice.visibility,
        opponentId: request.opponent?.id ?? null,
        stake: choice.stake,
        options: choice.options,
      });
      setDamaMatch(match);
      setSetup(null);
    });
  };

  const leaveLocal = () => {
    if (localInfo?.finished) saveLocal(null);
    setView('lobby');
  };

  let screen: React.ReactNode;
  if (dama.current) {
    screen = <OnlineMatch match={dama.current} />;
  } else if (view === 'local' && local) {
    screen = (
      <LocalGame
        game={local}
        onChange={saveLocal}
        onLeave={leaveLocal}
        onRestart={() => startLocal(local.setup)}
        onNewGame={() => setSetup({ kind: local.setup.kind })}
      />
    );
  } else {
    screen = (
      <DamaLobby
        resume={local && localInfo && !localInfo.finished ? { game: local, moves: localInfo.moves } : null}
        onResume={() => setView('local')}
        onSetup={(kind, opponent) => setSetup({ kind, opponent })}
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
        opponentName={setup?.opponent?.name}
        busy={busy === 'create'}
        onClose={() => setSetup(null)}
        onStart={start}
      />
      <RulesSheet open={rulesOpen} onClose={() => setRulesOpen(false)} />
    </>
  );
};

export default DamaHome;
