import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { CheckCircleIcon, CloseIcon, WarningIcon } from './icons';
import { cx } from './ui';

type ToastTone = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  tone: ToastTone;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const DISMISS_AFTER_MS = 4500;

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (tone: ToastTone, message: string) => {
      const id = nextId.current++;
      setToasts((current) => [...current.slice(-3), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), DISMISS_AFTER_MS);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      success: (m) => show('success', m),
      error: (m) => show('error', m),
      info: (m) => show('info', m),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className={cx(
              'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl bg-gray-900/95 p-3.5 text-sm shadow-2xl ring-1 backdrop-blur animate-fade-in-up',
              toast.tone === 'success' && 'ring-emerald-400/30',
              toast.tone === 'error' && 'ring-rose-400/40',
              toast.tone === 'info' && 'ring-white/15',
            )}
          >
            {toast.tone === 'error' ? (
              <WarningIcon className="mt-0.5 size-5 shrink-0 text-rose-400" />
            ) : (
              <CheckCircleIcon className={cx('mt-0.5 size-5 shrink-0', toast.tone === 'success' ? 'text-emerald-400' : 'text-sky-400')} />
            )}
            <p className="flex-1 text-gray-100">{toast.message}</p>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              className="-m-1 rounded-md p-1 text-gray-500 hover:text-gray-200"
              aria-label="Dismiss"
            >
              <CloseIcon className="size-4" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};

export const useToast = (): ToastApi => {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used within a ToastProvider');
  return context;
};
