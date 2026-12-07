// Catches a screen that crashes while rendering, so players see a way out instead
// of a blank page. The whole-app boundary shows a full page; `inline` boundaries
// (around a tab's content) keep the header and navigation usable.
import React from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import StatusScreen from './StatusScreen';
import { statusText } from './statusText';
import { Button } from './ui';

const CHUNK_ERROR =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS|ChunkLoadError|Loading chunk \S+ failed/i;
const RELOAD_KEY = 'night_games_chunk_reload_at';
const RELOAD_GUARD_MS = 30_000;

/** A lazily loaded part of the app could not be downloaded (offline, or replaced by a new deploy). */
export const isChunkLoadError = (error: unknown) =>
  error instanceof Error && (error.name === 'ChunkLoadError' || CHUNK_ERROR.test(error.message));

let reloadedThisPage = false;

/** Reloads once to fetch the new version's files; false if it already tried a moment ago. */
function reloadForNewVersion(): boolean {
  let last = 0;
  try {
    last = Number(sessionStorage.getItem(RELOAD_KEY)) || 0;
  } catch {
    // Storage unavailable: still reload once (this page load's flag below prevents a loop).
  }
  if (Date.now() - last < RELOAD_GUARD_MS || reloadedThisPage) return false;
  reloadedThisPage = true;
  try {
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // ignore
  }
  window.location.reload();
  return true;
}

const InlineError: React.FC<{ chunk: boolean; onReset: () => void }> = ({ chunk, onReset }) => {
  const { language } = useLanguage();
  return (
    <div role="alert" className="mx-auto my-10 max-w-md rounded-2xl bg-gray-900/70 p-6 text-center ring-1 ring-rose-400/25">
      <p className="font-display text-lg font-bold text-white">{statusText(language, chunk ? 'update_title' : 'crash_inline')}</p>
      <p className="mt-1.5 text-sm text-gray-400">{statusText(language, chunk ? 'update_body' : 'crash_body')}</p>
      <p className="mt-2 text-xs text-emerald-300/90">{statusText(language, 'safe')}</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="primary" onClick={() => window.location.reload()}>
          {statusText(language, 'reload')}
        </Button>
        {!chunk && <Button onClick={onReset}>{statusText(language, 'try_again')}</Button>}
      </div>
    </div>
  );
};

interface Props {
  children: React.ReactNode;
  /** Show a compact card in place of the failed part instead of a full page. */
  inline?: boolean;
  /** Clears the error when it changes (e.g. the open tab), so moving on recovers. */
  resetKey?: unknown;
}

export default class AppErrorBoundary extends React.Component<Props, { error: unknown }> {
  state: { error: unknown } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo) {
    console.error('[app] A screen crashed:', error, info.componentStack);
    // A failed lazy import after a deploy: the old file names are gone, so reload for the new ones.
    if (isChunkLoadError(error) && navigator.onLine !== false) reloadForNewVersion();
  }

  componentDidUpdate(previous: Props) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error);
    if (this.props.inline) return <InlineError chunk={chunk} onReset={() => this.setState({ error: null })} />;
    // React keeps a failed lazy import failed, so getting back means loading the page again.
    if (chunk) return <StatusScreen kind={navigator.onLine === false ? 'connection' : 'update'} onRetry={() => window.location.reload()} />;
    return <StatusScreen kind="crash" error={error} />;
  }
}
