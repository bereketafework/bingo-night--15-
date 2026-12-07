// Is this device online, and does the game server answer? The API clients (v1 and
// v2) and the v2 game socket report what they see here. While the server looks
// unreachable, a light health check runs with backoff until it answers again;
// the connection banner and the status pages show this state.
import { useSyncExternalStore } from 'react';

export interface Connectivity {
  /** The device has a network connection (navigator.onLine; false is reliable, true is a hint). */
  online: boolean;
  /** 'down' after a request failed and a health check confirmed it. */
  server: 'up' | 'down';
  /** A health check is running. */
  checking: boolean;
  /** When the next automatic check runs (epoch ms), while the server is down. */
  nextCheckAt: number | null;
}

const HEALTH_URL = '/api/health';
const CHECK_DELAYS = [2_000, 4_000, 8_000, 15_000, 30_000];
const CHECK_TIMEOUT_MS = 6_000;

const browserOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;

let state: Connectivity = { online: browserOnline(), server: 'up', checking: false, nextCheckAt: null };
const listeners = new Set<() => void>();
let attempt = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let started = false;

function set(patch: Partial<Connectivity>) {
  const next = { ...state, ...patch };
  if ((Object.keys(patch) as (keyof Connectivity)[]).every((key) => next[key] === state[key])) return;
  state = next;
  listeners.forEach((listener) => listener());
}

/** Proxies (Cloudflare, nginx) answer these when the app server behind them is down. */
export const isServerDownStatus = (status: number) => status === 502 || status === 503 || status === 504 || (status >= 520 && status <= 530);

export class RequestTimeoutError extends Error {
  constructor() {
    super('The request timed out.');
    this.name = 'TimeoutError';
  }
}

/** fetch that gives up after `ms`, so a hung server never leaves a spinner turning forever. */
export async function fetchWithTimeout(input: string, init: RequestInit = {}, ms = 20_000): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), ms);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err) {
    if (controller.signal.aborted) throw new RequestTimeoutError();
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

function schedule() {
  clearTimeout(timer);
  const delay = CHECK_DELAYS[Math.min(attempt, CHECK_DELAYS.length - 1)];
  attempt++;
  set({ nextCheckAt: Date.now() + delay });
  timer = setTimeout(check, delay);
}

async function check() {
  clearTimeout(timer);
  if (state.checking) return;
  if (!browserOnline()) {
    // Nothing to try until the device is back online (the 'online' event checks again).
    set({ online: false, checking: false, nextCheckAt: null });
    return;
  }
  set({ online: true, checking: true, nextCheckAt: null });
  let ok = false;
  try {
    ok = (await fetchWithTimeout(HEALTH_URL, { cache: 'no-store' }, CHECK_TIMEOUT_MS)).ok;
  } catch {
    ok = false;
  }
  set({ checking: false });
  if (ok) markUp();
  else {
    set({ server: 'down', online: browserOnline() });
    if (state.online) schedule();
  }
}

function markUp() {
  attempt = 0;
  clearTimeout(timer);
  set({ server: 'up', online: true, checking: false, nextCheckAt: null });
}

function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  window.addEventListener('offline', () => {
    clearTimeout(timer);
    set({ online: false, checking: false, nextCheckAt: null });
  });
  window.addEventListener('online', () => {
    attempt = 0;
    set({ online: true });
    // Coming back online: confirm the server answers (and clear "offline") right away.
    void check();
  });
}

/** A request could not reach the server (network error, time-out or a proxy's "server down"). */
export function reportServerFailure() {
  if (typeof window === 'undefined') return;
  start();
  if (!browserOnline()) {
    set({ online: false });
    return;
  }
  // One failure is not proof: confirm with a health check (unless one is already scheduled).
  if (state.server === 'up' && !state.checking) void check();
}

/** A request got an answer from the server. */
export function reportServerOk() {
  if (state.server === 'down' || !state.online) markUp();
}

/** "Try again" buttons: check now instead of waiting for the next scheduled check. */
export function retryNow() {
  if (typeof window === 'undefined') return;
  start();
  attempt = 0;
  void check();
}

export const getConnectivity = () => state;

export function subscribeConnectivity(listener: () => void) {
  start();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const useConnectivity = (): Connectivity => useSyncExternalStore(subscribeConnectivity, getConnectivity, getConnectivity);
