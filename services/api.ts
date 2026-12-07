import { User, GameAuditLog, FilterPeriod, UserRole, WinningPattern } from '../types';
import { isServerDownStatus, reportServerFailure, reportServerOk } from '../components/connectivity';

// --- Session storage ---

const SESSION_KEY = 'bingo_session';

export interface Session {
  token: string;
  user: User;
}

export const loadSession = (): Session | null => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Session) : null;
  } catch {
    return null;
  }
};

const saveSession = (session: Session) => {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Storage unavailable (private mode): the session just won't survive a reload.
  }
};

export const clearSession = () => {
  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore
  }
};

// Lets the app return to the login screen when the server rejects the session.
let unauthorizedHandler: (() => void) | null = null;
export const onUnauthorized = (handler: (() => void) | null) => {
  unauthorizedHandler = handler;
};

// --- Requests ---

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

async function request<T>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const session = loadSession();
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? 'GET',
      headers: {
        'Content-Type': 'application/json',
        ...(session ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    });
  } catch {
    reportServerFailure();
    throw new ApiError(
      navigator.onLine === false ? "You're offline. Check your internet connection." : 'Cannot reach the server. Check your connection.',
      0,
    );
  }

  const data = await response.json().catch(() => ({}));
  // Tell the connection banner whether the server answered (a proxy's 502/503/504 means it did not).
  if (isServerDownStatus(response.status) && !(data as { code?: string })?.code) reportServerFailure();
  else reportServerOk();
  if (response.status === 401 && session) {
    clearSession();
    unauthorizedHandler?.();
  }
  if (!response.ok) {
    throw new ApiError(data?.error || `Request failed (${response.status})`, response.status);
  }
  return data as T;
}

// --- Auth ---

/** Checks that the server is up (used on app start). */
export const pingServer = () => request<WinningPattern[]>('/winning-patterns');

export const login = async (name: string, password: string): Promise<User> => {
  const session = await request<Session>('/auth/login', { method: 'POST', body: { name, password } });
  saveSession(session);
  return session.user;
};

/** Returns the stored session's user if the server still accepts it. */
export const restoreSession = async (): Promise<User | null> => {
  if (!loadSession()) return null;
  try {
    const { user } = await request<{ user: User }>('/auth/me');
    return user;
  } catch {
    return null;
  }
};

export const logout = () => clearSession();

// --- Users ---

export const getUsers = (role?: UserRole) =>
  request<User[]>(role ? `/users?role=${role}` : '/users');

export const createUser = (name: string, password: string, role: 'manager' | 'admin') =>
  request<{ message: string }>('/users', { method: 'POST', body: { name, password, role } });

export const deleteUser = (id: string) =>
  request<{ message: string }>(`/users/${encodeURIComponent(id)}`, { method: 'DELETE' });

export const resetUserPassword = (id: string, password: string) =>
  request<{ message: string }>(`/users/${encodeURIComponent(id)}/password`, {
    method: 'PUT',
    body: { password },
  });

// --- Game logs ---

export const getGameLogs = (filters: { period?: FilterPeriod; managerId?: string } = {}) => {
  const params = new URLSearchParams();
  if (filters.period) params.set('period', filters.period);
  if (filters.managerId) params.set('managerId', filters.managerId);
  return request<GameAuditLog[]>(`/game-logs?${params}`);
};

export const saveGameLog = (log: GameAuditLog) =>
  request<{ success: boolean }>('/game-logs', { method: 'POST', body: { log } });

export const clearGameLogs = (olderThanDays?: number) =>
  request<{ message: string; deletedCount: number }>('/game-logs/clear', {
    method: 'POST',
    body: { olderThanDays },
  });

// --- Settings ---

export const getSetting = async (key: string): Promise<string | null> => {
  const { value } = await request<{ value: string | null }>(`/settings/${encodeURIComponent(key)}`);
  return value;
};

export const setSetting = (key: string, value: string) =>
  request<{ success: boolean }>('/settings', { method: 'POST', body: { key, value } });

export const getEnabledWinningPatterns = async (): Promise<WinningPattern[]> => {
  try {
    return await request<WinningPattern[]>('/winning-patterns');
  } catch {
    return Object.values(WinningPattern);
  }
};
