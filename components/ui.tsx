import React, { createContext, useContext, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BingoCard } from '../types';
import { BINGO_LETTERS } from '../constants';
import { CheckCircleIcon, CloseIcon, StarIcon } from './icons';

export const cx = (...classes: (string | false | null | undefined)[]) =>
  classes.filter(Boolean).join(' ');

// --- Buttons ---

type ButtonVariant = 'primary' | 'success' | 'danger' | 'secondary' | 'ghost' | 'info';
type ButtonSize = 'sm' | 'md' | 'lg' | 'xl';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-amber-400 text-gray-950 hover:bg-amber-300 shadow-lg shadow-amber-500/15',
  success: 'bg-emerald-500 text-gray-950 hover:bg-emerald-400 shadow-lg shadow-emerald-500/15',
  danger: 'bg-rose-600 text-white hover:bg-rose-500',
  secondary: 'bg-white/5 text-gray-100 ring-1 ring-inset ring-white/10 hover:bg-white/10',
  ghost: 'text-gray-300 hover:bg-white/5 hover:text-white',
  info: 'bg-sky-500 text-gray-950 hover:bg-sky-400 shadow-lg shadow-sky-500/15',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-sm',
  md: 'h-10 gap-2 rounded-lg px-4 text-sm',
  lg: 'h-12 gap-2 rounded-xl px-5 text-base',
  xl: 'h-14 gap-2.5 rounded-xl px-6 text-lg',
};

type ButtonProps = React.ComponentProps<'button'> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: React.ReactNode;
  loading?: boolean;
};

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  icon,
  loading,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}) => (
  <button
    type={type}
    disabled={disabled || loading}
    className={cx(
      'inline-flex shrink-0 select-none items-center justify-center font-semibold whitespace-nowrap transition-colors duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[1.15em] [&_svg]:shrink-0',
      BUTTON_VARIANTS[variant],
      BUTTON_SIZES[size],
      className,
    )}
    {...rest}
  >
    {loading ? <Spinner /> : icon}
    {children}
  </button>
);

type IconButtonProps = Omit<ButtonProps, 'children' | 'icon'> & { label: string; icon: React.ReactNode };

/** Square icon-only button; `label` becomes the accessible name and tooltip. */
export const IconButton: React.FC<IconButtonProps> = ({ label, icon, size = 'md', className, ...rest }) => (
  <Button
    aria-label={label}
    title={label}
    size={size}
    icon={icon}
    className={cx(size === 'sm' ? 'w-8 px-0' : size === 'md' ? 'w-10 px-0' : size === 'lg' ? 'w-12 px-0' : 'w-14 px-0', className)}
    {...rest}
  />
);

/**
 * Lets an app replace every loading indicator below it (v2 provides its
 * spinning coin). Without a provider, the classic ring is used.
 */
export const SpinnerContext = createContext<React.FC<{ className?: string }> | null>(null);

export const Spinner: React.FC<{ className?: string }> = ({ className }) => {
  const Custom = useContext(SpinnerContext);
  if (Custom) return <Custom className={className} />;
  return (
    <svg className={cx('size-4 animate-spin', className)} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
      <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
    </svg>
  );
};

// --- Surfaces ---

export const Panel: React.FC<React.ComponentProps<'section'>> = ({ className, children, ...rest }) => (
  <section
    className={cx('rounded-2xl bg-gray-900/70 shadow-xl shadow-black/20 ring-1 ring-white/10 backdrop-blur-sm', className)}
    {...rest}
  >
    {children}
  </section>
);

export const PanelHeader: React.FC<{
  icon?: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}> = ({ icon, title, description, actions, className }) => (
  <div className={cx('flex flex-wrap items-start justify-between gap-3', className)}>
    <div className="flex min-w-0 items-start gap-3">
      {icon && (
        <div className="grid size-9 shrink-0 place-items-center rounded-lg bg-amber-400/10 text-amber-300 ring-1 ring-amber-400/20 [&_svg]:size-5">
          {icon}
        </div>
      )}
      <div className="min-w-0">
        <h2 className="font-display text-lg font-bold text-white">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-gray-400">{description}</p>}
      </div>
    </div>
    {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

type BadgeTone = 'gray' | 'amber' | 'green' | 'red' | 'blue' | 'violet';
const BADGE_TONES: Record<BadgeTone, string> = {
  gray: 'bg-white/5 text-gray-300 ring-white/10',
  amber: 'bg-amber-400/10 text-amber-300 ring-amber-400/25',
  green: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/25',
  red: 'bg-rose-400/10 text-rose-300 ring-rose-400/25',
  blue: 'bg-sky-400/10 text-sky-300 ring-sky-400/25',
  violet: 'bg-violet-400/10 text-violet-300 ring-violet-400/25',
};

export const Badge: React.FC<{ tone?: BadgeTone; className?: string; children: React.ReactNode }> = ({
  tone = 'gray',
  className,
  children,
}) => (
  <span
    className={cx(
      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset',
      BADGE_TONES[tone],
      className,
    )}
  >
    {children}
  </span>
);

export const StatCard: React.FC<{
  icon: React.ReactNode;
  label: React.ReactNode;
  value: React.ReactNode;
  tone?: 'amber' | 'green' | 'red' | 'blue';
}> = ({ icon, label, value, tone = 'amber' }) => {
  const tones = {
    amber: 'bg-amber-400/10 text-amber-300 ring-amber-400/20',
    green: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/20',
    red: 'bg-rose-400/10 text-rose-300 ring-rose-400/20',
    blue: 'bg-sky-400/10 text-sky-300 ring-sky-400/20',
  };
  return (
    <Panel className="flex items-center gap-4 p-4 sm:p-5">
      <div className={cx('grid size-11 shrink-0 place-items-center rounded-xl ring-1 [&_svg]:size-6', tones[tone])}>{icon}</div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium text-gray-400">{label}</p>
        <p className="truncate font-display text-2xl font-bold text-white 3xl:text-3xl">{value}</p>
      </div>
    </Panel>
  );
};

export const EmptyState: React.FC<{ icon?: React.ReactNode; title: React.ReactNode; description?: React.ReactNode; className?: string }> = ({
  icon,
  title,
  description,
  className,
}) => (
  <div className={cx('flex flex-col items-center justify-center gap-2 px-4 py-12 text-center', className)}>
    {icon && <div className="mb-1 text-gray-600 [&_svg]:size-10">{icon}</div>}
    <p className="font-semibold text-gray-300">{title}</p>
    {description && <p className="max-w-sm text-sm text-gray-500">{description}</p>}
  </div>
);

// --- Form controls ---

type TextFieldProps = Omit<React.ComponentProps<'input'>, 'prefix'> & {
  label?: React.ReactNode;
  hint?: React.ReactNode;
  error?: React.ReactNode;
  leading?: React.ReactNode;
  trailing?: React.ReactNode;
  inputClassName?: string;
};

export const TextField: React.FC<TextFieldProps> = ({
  label,
  hint,
  error,
  leading,
  trailing,
  className,
  inputClassName,
  id,
  ...input
}) => {
  const autoId = useId();
  const inputId = id ?? autoId;
  const messageId = `${inputId}-message`;
  return (
    <div className={className}>
      {label && (
        <label htmlFor={inputId} className="mb-1.5 block text-sm font-medium text-gray-300">
          {label}
        </label>
      )}
      <div className="relative">
        {leading && (
          <span className="pointer-events-none absolute inset-y-0 left-0 flex items-center pl-3.5 text-gray-400">{leading}</span>
        )}
        <input
          id={inputId}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || hint ? messageId : undefined}
          className={cx(
            'block h-11 w-full rounded-xl bg-black/30 px-3.5 text-gray-100 ring-1 ring-inset placeholder:text-gray-500 transition focus:ring-2 focus:ring-amber-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60',
            error ? 'ring-rose-500/70' : 'ring-white/10',
            leading ? 'pl-8' : undefined,
            trailing ? 'pr-11' : undefined,
            inputClassName,
          )}
          {...input}
        />
        {trailing && <span className="absolute inset-y-0 right-0 flex items-center pr-1.5">{trailing}</span>}
      </div>
      {error ? (
        <p id={messageId} className="mt-1.5 text-sm text-rose-400">{error}</p>
      ) : hint ? (
        <p id={messageId} className="mt-1.5 text-xs text-gray-500">{hint}</p>
      ) : null}
    </div>
  );
};

/** A row of mutually exclusive options (radio-group semantics). */
export function SegmentedControl<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  className,
}: {
  label: string;
  value: T;
  options: { value: NoInfer<T>; label: React.ReactNode }[];
  onChange: (value: NoInfer<T>) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx('grid auto-cols-fr grid-flow-col gap-1 rounded-xl bg-black/30 p-1 ring-1 ring-white/5 ring-inset', className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            className={cx(
              'min-h-9 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed',
              active ? 'bg-amber-400 text-gray-950 shadow-sm' : 'text-gray-300 hover:bg-white/5 hover:text-white',
              disabled && !active && 'opacity-50',
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

export const FieldLabel: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className }) => (
  <p className={cx('mb-1.5 text-sm font-medium text-gray-300', className)}>{children}</p>
);

// --- Dialogs ---

const MODAL_SIZES = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-3xl', xl: 'max-w-6xl' };

// Open modals, innermost last: Escape only closes the top one when dialogs are stacked.
const openModals: number[] = [];
let nextModalId = 1;

export const Modal: React.FC<{
  open: boolean;
  onClose: () => void;
  title: string;
  size?: keyof typeof MODAL_SIZES;
  dismissible?: boolean;
  showClose?: boolean;
  className?: string;
  children: React.ReactNode;
}> = ({ open, onClose, title, size = 'md', dismissible = true, showClose = true, className, children }) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!open) return;
    const modalId = nextModalId++;
    openModals.push(modalId);
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && dismissible && openModals[openModals.length - 1] === modalId) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const focusTimer = window.setTimeout(() => {
      const target =
        dialogRef.current?.querySelector<HTMLElement>('[data-autofocus]') ??
        dialogRef.current?.querySelector<HTMLElement>('input, button:not([data-close])');
      (target ?? dialogRef.current)?.focus();
    }, 0);
    return () => {
      openModals.splice(openModals.indexOf(modalId), 1);
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
      clearTimeout(focusTimer);
      previouslyFocused?.focus?.();
    };
  }, [open, dismissible]);

  if (!open) return null;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex overflow-y-auto bg-black/75 p-4 backdrop-blur-sm animate-fade-in"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && dismissible) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cx(
          'relative m-auto w-full rounded-2xl bg-gray-900 shadow-2xl ring-1 ring-white/10 animate-pop-in focus:outline-none',
          MODAL_SIZES[size],
          className,
        )}
      >
        {showClose && dismissible && (
          <IconButton
            data-close
            label="Close"
            icon={<CloseIcon />}
            variant="ghost"
            size="sm"
            onClick={onClose}
            className="absolute top-3 right-3 z-10"
          />
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: React.ReactNode;
  confirmLabel: string;
  cancelLabel: string;
  tone?: 'danger' | 'primary';
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  children?: React.ReactNode;
}> = ({ open, title, message, confirmLabel, cancelLabel, tone = 'danger', onConfirm, onCancel, children }) => {
  const [busy, setBusy] = useState(false);
  const handleConfirm = async () => {
    setBusy(true);
    try {
      await onConfirm();
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open={open} onClose={busy ? () => {} : onCancel} title={title} size="sm" showClose={false}>
      <div className="p-6">
        <h2 className="font-display text-lg font-bold text-white">{title}</h2>
        <div className="mt-2 text-sm text-gray-300">{message}</div>
        {children}
        <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </Button>
          <Button variant={tone} onClick={handleConfirm} loading={busy} data-autofocus={tone === 'primary' ? true : undefined}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

// --- Bingo card preview ---

/** Compact, selectable preview of a bingo card (setup screen and player lobby). */
export const MiniCard: React.FC<{
  card: BingoCard;
  label?: React.ReactNode;
  selected: boolean;
  onSelect: () => void;
  badge?: React.ReactNode;
  disabled?: boolean;
}> = ({ card, label, selected, onSelect, badge, disabled }) => (
  <button
    type="button"
    onClick={onSelect}
    disabled={disabled}
    aria-pressed={selected}
    className={cx(
      'group relative rounded-xl bg-gray-900 p-2 text-left ring-2 transition duration-150 disabled:cursor-not-allowed disabled:opacity-60',
      selected ? 'ring-amber-400 shadow-lg shadow-amber-500/20' : 'ring-white/10 hover:-translate-y-0.5 hover:ring-amber-400/50',
    )}
  >
    {(label || badge) && (
      <div className="mb-1 flex items-center justify-between gap-1 px-0.5">
        <span className="truncate text-[11px] font-semibold text-gray-400">{label}</span>
        {badge}
      </div>
    )}
    <div className="grid grid-cols-5 gap-0.5">
      {BINGO_LETTERS.map((letter) => (
        <div key={letter} className="text-center font-display text-[10px] font-extrabold text-amber-400/80">
          {letter}
        </div>
      ))}
      {card.flat().map((cell, index) => (
        <div key={index} className="grid aspect-square place-items-center rounded-[3px] bg-white/5">
          {cell === 'FREE' ? (
            <StarIcon className="size-3 text-amber-400" />
          ) : (
            <span className="font-mono text-[10px] text-gray-200 sm:text-[11px]">{cell}</span>
          )}
        </div>
      ))}
    </div>
    {selected && (
      <div className="absolute -top-2 -right-2 rounded-full bg-gray-950 text-amber-400 animate-pop-in">
        <CheckCircleIcon className="size-6" />
      </div>
    )}
  </button>
);
