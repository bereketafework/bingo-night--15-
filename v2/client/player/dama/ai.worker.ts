// Runs the computer opponent off the main thread, so the board stays smooth while it thinks.
import { type AiOptions, chooseAction } from '../../../shared/dama/ai';
import type { DamaState } from '../../../shared/dama/rules';

interface Request {
  id: number;
  state: DamaState;
  options: AiOptions;
}

self.onmessage = (event: MessageEvent<Request>) => {
  const { id, state, options } = event.data;
  let action = null;
  try {
    action = chooseAction(state, options);
  } catch (err) {
    console.error('[dama] The computer could not choose a move:', err);
  }
  self.postMessage({ id, action });
};
