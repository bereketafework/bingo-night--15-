import type { PeerOptions } from 'peerjs';

/** Host peers register as `bingo-game-<4-digit id>` on the signalling server. */
export const hostPeerId = (gameId: string) => `bingo-game-${gameId}`;

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  // Public TURN relay as a fallback for restrictive NATs.
  { urls: 'turn:openrelay.metered.ca:80', username: 'openrelayproject', credential: 'openrelayproject' },
  { urls: 'turn:openrelay.metered.ca:443', username: 'openrelayproject', credential: 'openrelayproject' },
];

const SELF_HOSTED_PATH = '/peerjs';

const cloudOptions = (): PeerOptions => ({
  host: '0.peerjs.com',
  port: 443,
  secure: true,
  debug: 1, // errors only
  config: { iceServers: ICE_SERVERS },
});

const selfHostedOptions = (): PeerOptions => {
  const secure = window.location.protocol === 'https:';
  return {
    host: window.location.hostname,
    port: Number(window.location.port) || (secure ? 443 : 80),
    secure,
    path: SELF_HOSTED_PATH,
    debug: 1,
    config: { iceServers: ICE_SERVERS },
  };
};

let optionsPromise: Promise<PeerOptions> | null = null;

/**
 * Uses the signalling server built into our own backend when it is running
 * (`npm run dev` / `npm start`), and the public PeerJS cloud otherwise
 * (e.g. serverless hosting without WebSockets).
 */
export const getPeerOptions = (): Promise<PeerOptions> => {
  optionsPromise ??= (async () => {
    try {
      const response = await fetch(SELF_HOSTED_PATH, { headers: { Accept: 'application/json' } });
      const data = response.ok && response.headers.get('content-type')?.includes('json') ? await response.json() : null;
      if (data?.name === 'PeerJS Server') return selfHostedOptions();
    } catch {
      // fall through to the cloud server
    }
    return cloudOptions();
  })();
  return optionsPromise;
};

/** Link that opens the player screen with the Game ID filled in. */
export const joinLink = (gameId: string) => `${window.location.origin}/?game=${gameId}`;
