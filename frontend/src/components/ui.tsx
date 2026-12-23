'use client';
import { Check, CheckCircle2, Clock3, Copy, FilePenLine, Loader2, TriangleAlert, X, XCircle } from 'lucide-react';
import Link from 'next/link';
import {
  createContext, useCallback, useContext, useEffect, useId, useRef, useState,
  type ButtonHTMLAttributes, type ComponentProps, type FormEvent, type ReactNode,
} from 'react';
import { ApiError, messageOf } from '@/lib/api';
import { shortAddress, titleCase } from '@/lib/format';
import { formatMoney } from '@crewpay/shared/money';

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');

/* ---------- Buttons ---------- */

const VARIANTS = {
  primary: 'bg-blue text-white hover:bg-blue-deep disabled:bg-[#9db6ee]',
  secondary: 'bg-white text-ink border border-[#c3cddd] hover:bg-wash disabled:text-[#8893a8]',
  quiet: 'text-soft hover:bg-[#e8edf5] hover:text-ink disabled:text-[#9aa5b8]',
  danger: 'bg-bad text-white hover:bg-[#861414] disabled:bg-[#d9a0a0]',
};
type Variant = keyof typeof VARIANTS;
export const buttonClass = (variant: Variant = 'primary', small = false) =>
  cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-[9px] font-medium transition-colors whitespace-nowrap', small ? 'min-h-9 px-3 text-sm' : 'min-h-11 px-4', VARIANTS[variant]);

export function Button({ variant, small, busy, children, className, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; small?: boolean; busy?: boolean }) {
  return (
    <button type="button" {...rest} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(buttonClass(variant, small), className)}>
      {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}{children}
    </button>
  );
}
export const ButtonLink = ({ variant, small, className, ...rest }: ComponentProps<typeof Link> & { variant?: Variant; small?: boolean }) =>
  <Link {...rest} className={cx(buttonClass(variant, small), className)} />;

/* ---------- Text ---------- */

export function Money({ value, currency, className }: { value: string; currency?: string; className?: string }) {
  return <span className={cx('whitespace-nowrap', className)}>{formatMoney(value)}{currency && <span className="ml-1 text-[0.85em] font-normal opacity-70">{currency}</span>}</span>;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button" aria-label={copied ? 'Copied' : label} title={label}
      className="inline-grid size-8 shrink-0 place-items-center rounded-md text-soft hover:bg-[#e8edf5] hover:text-ink"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >{copied ? <Check className="size-4 text-good" /> : <Copy className="size-4" />}</button>
  );
}
export const Address = ({ value }: { value: string }) => (
  <span className="inline-flex items-center gap-0.5"><span className="font-mono text-[0.8125rem] text-soft" title={value}>{shortAddress(value)}</span><CopyButton value={value} label="Copy wallet address" /></span>
);

const STATUS: Record<string, { tone: 'good' | 'wait' | 'bad' | 'idle' | 'live'; label?: string }> = {
  completed: { tone: 'good' }, confirmed: { tone: 'good' }, paid: { tone: 'good' }, active: { tone: 'good' }, live: { tone: 'good' },
  pending_approval: { tone: 'wait' }, approved: { tone: 'live', label: 'Approved' }, awaiting_signature: { tone: 'wait' },
  processing: { tone: 'live', label: 'Confirming' }, submitting: { tone: 'live', label: 'Sending' }, submitted: { tone: 'live', label: 'Confirming' },
  partially_completed: { tone: 'bad', label: 'Partly paid' }, failed: { tone: 'bad' }, rejected: { tone: 'bad' }, overdue: { tone: 'bad' }, unavailable: { tone: 'bad' },
  unfunded: { tone: 'wait', label: 'Not activated' }, unpaid: { tone: 'idle', label: 'Not paid yet' }, draft: { tone: 'idle' }, inactive: { tone: 'idle' }, expired: { tone: 'idle' },
};
const TONES = {
  good: ['bg-good-wash text-good', CheckCircle2], wait: ['bg-wait-wash text-wait', Clock3], bad: ['bg-bad-wash text-bad', XCircle],
  idle: ['bg-[#e9edf4] text-soft', FilePenLine], live: ['bg-blue-wash text-blue-deep', Clock3],
} as const;
export function Status({ value }: { value: string }) {
  const { tone, label } = STATUS[value] ?? { tone: 'idle' };
  const [classes, Icon] = TONES[tone];
  return <span className={cx('inline-flex items-center gap-1 rounded-full py-0.5 pr-2.5 pl-1.5 text-[0.8125rem] font-medium whitespace-nowrap', classes)}><Icon className="size-3.5" aria-hidden />{label ?? titleCase(value)}</span>;
}

/* ---------- Layout ---------- */

export const PageHeader = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
    <div className="min-w-0"><h1 className="text-[1.625rem] leading-tight">{title}</h1>{children && <p className="mt-1 max-w-prose text-soft">{children}</p>}</div>
    {action && <div className="flex flex-wrap gap-2">{action}</div>}
  </header>
);
export const Panel = ({ title, action, children, className, flush }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; flush?: boolean }) => (
  <section className={cx('panel min-w-0', className)}>
    {title && <div className="flex min-h-13 items-center justify-between gap-3 border-b border-line px-4 py-2 sm:px-5"><h2 className="text-base">{title}</h2>{action}</div>}
    <div className={flush ? '' : 'p-4 sm:p-5'}>{children}</div>
  </section>
);
export const Empty = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => (
  <div className="px-5 py-12 text-center"><h3 className="text-base">{title}</h3><p className="mx-auto mt-1 max-w-sm text-soft">{children}</p>{action && <div className="mt-5 flex justify-center gap-2">{action}</div>}</div>
);
export const Skeleton = ({ rows = 4 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="space-y-3 p-5">{Array.from({ length: rows }, (_, index) => <div key={index} className="h-9 animate-pulse rounded-lg bg-[#e9edf4]" style={{ width: `${100 - index * 9}%` }} />)}</div>
);
export const Notice = ({ tone = 'info', children, action }: { tone?: 'info' | 'wait' | 'bad'; children: ReactNode; action?: ReactNode }) => (
  <div role={tone === 'bad' ? 'alert' : undefined} className={cx('flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3 text-sm', tone === 'info' ? 'bg-blue-wash text-[#153a94]' : tone === 'wait' ? 'bg-wait-wash text-wait' : 'bg-bad-wash text-bad')}>
    <div className="min-w-0 flex-1 basis-60">{children}</div>{action}
  </div>
);
/** Shows loading, failure or content for one API resource. */
export function Load<T>({ of, rows, children }: { of: { data?: T; error?: ApiError; mutate: () => unknown }; rows?: number; children: (data: T) => ReactNode }) {
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error) return <div className="p-4"><Notice tone="bad" action={<Button small variant="secondary" onClick={() => of.mutate()}>Try again</Button>}>{of.error.message}</Notice></div>;
  return <Skeleton rows={rows} />;
}

export interface Column<T> { head: string; cell: (row: T) => ReactNode; right?: boolean; /** Leads the card on small screens. */ lead?: boolean }
/** A table on wide screens; the same rows as labelled cards on a phone. */
export function DataTable<T extends { id: string }>({ rows, columns, href, caption }: { rows: T[]; columns: Column<T>[]; href?: (row: T) => string; caption: string }) {
  const linked = (row: T, content: ReactNode) => href ? <Link href={href(row)} className="font-medium hover:text-blue hover:underline hover:underline-offset-3">{content}</Link> : content;
  return (
    <>
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-left">
          <caption className="sr-only">{caption}</caption>
          <thead><tr className="border-b border-line text-[0.8125rem] text-soft">{columns.map((column) => <th key={column.head} scope="col" className={cx('px-3 py-2.5 font-medium first:pl-5 last:pr-5', column.right && 'text-right')}>{column.head}</th>)}</tr></thead>
          <tbody>{rows.map((row) => <tr key={row.id} className="border-b border-line last:border-0 hover:bg-wash">{columns.map((column) => <td key={column.head} className={cx('px-3 py-3 align-middle first:pl-5 last:pr-5', column.right && 'text-right')}>{column.lead ? linked(row, column.cell(row)) : column.cell(row)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="divide-y divide-line md:hidden">
        {rows.map((row) => (
          <li key={row.id} className="px-4 py-3.5">
            {columns.filter((column) => column.lead).map((column) => <div key={column.head} className="mb-1.5">{linked(row, column.cell(row))}</div>)}
            <dl className="space-y-1 text-sm">{columns.filter((column) => !column.lead).map((column) => <div key={column.head} className="flex min-h-7 items-center justify-between gap-4"><dt className="text-soft">{column.head}</dt><dd className="min-w-0 text-right">{column.cell(row)}</dd></div>)}</dl>
          </li>
        ))}
      </ul>
    </>
  );
}

/* ---------- Forms ---------- */

const Errors = createContext<Record<string, string>>({});
interface FieldProps { label: string; name: string; hint?: ReactNode; optional?: boolean; className?: string }
function FieldShell({ label, name, hint, optional, className, children }: FieldProps & { children: (props: { id: string; name: string; 'aria-invalid'?: boolean; 'aria-describedby'?: string }) => ReactNode }) {
  const id = useId();
  const error = useContext(Errors)[name];
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium">{label}{optional && <span className="font-normal text-soft"> (optional)</span>}</label>
      {children({ id, name, 'aria-invalid': error ? true : undefined, 'aria-describedby': error || hint ? `${id}-note` : undefined })}
      {(error || hint) && <p id={`${id}-note`} className={cx('mt-1.5 text-[0.8125rem]', error ? 'font-medium text-bad' : 'text-soft')}>{error ?? hint}</p>}
    </div>
  );
}
export const Input = ({ label, name, hint, optional, className, ...rest }: FieldProps & Omit<ComponentProps<'input'>, 'name'>) =>
  <FieldShell {...{ label, name, hint, optional, className }}>{(props) => <input required={!optional} {...rest} {...props} className="input" />}</FieldShell>;
export const TextArea = ({ label, name, hint, optional, className, ...rest }: FieldProps & Omit<ComponentProps<'textarea'>, 'name'>) =>
  <FieldShell {...{ label, name, hint, optional, className }}>{(props) => <textarea required={!optional} rows={3} {...rest} {...props} className="input" />}</FieldShell>;
export const Select = ({ label, name, hint, optional, className, options, ...rest }: FieldProps & Omit<ComponentProps<'select'>, 'name'> & { options: readonly (string | { value: string; label: string })[] }) => (
  <FieldShell {...{ label, name, hint, optional, className }}>{(props) => (
    <select required={!optional} {...rest} {...props} className="input">
      {options.map((option) => typeof option === 'string' ? <option key={option}>{option}</option> : <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>
  )}</FieldShell>
);
export const AmountInput = (props: Omit<ComponentProps<typeof Input>, 'inputMode'>) => <Input inputMode="decimal" autoComplete="off" placeholder="0.00" {...props} />;

/** Collects fields by name, shows server-side field errors inline and everything else above the button. */
export function Form({ onSubmit, submit, children, onCancel, danger, disabled }: {
  onSubmit: (values: Record<string, string>) => Promise<unknown>; submit: string; children?: ReactNode; onCancel?: () => void; danger?: boolean; disabled?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const run = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries([...new FormData(form)].filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    setBusy(true);
    setError(null);
    try {
      await onSubmit(values);
    } catch (thrown) {
      const fields = thrown instanceof ApiError ? thrown.fields : {};
      setError({ message: messageOf(thrown), fields });
      const first = Object.keys(fields).find((name) => form.elements.namedItem(name));
      if (first) (form.elements.namedItem(first) as HTMLElement).focus();
    } finally {
      setBusy(false);
    }
  };
  const inline = error && Object.keys(error.fields).length > 0;
  return (
    <form onSubmit={run} className="space-y-4">
      <Errors.Provider value={error?.fields ?? {}}>{children}</Errors.Provider>
      {error && !inline && <Notice tone="bad">{error.message}</Notice>}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        {onCancel && <Button variant="secondary" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" busy={busy} disabled={disabled} variant={danger ? 'danger' : 'primary'} className={onCancel ? '' : 'w-full'}>{submit}</Button>
      </div>
    </form>
  );
}

/* ---------- Dialogs and toasts ---------- */

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); onClose(); }} className={cx('m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] overflow-y-auto rounded-2xl bg-white p-0 text-ink', wide ? 'max-w-2xl' : 'max-w-lg')}>
      <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-line bg-white py-2 pr-2 pl-5"><h2 id={id} className="text-lg">{title}</h2><button type="button" onClick={onClose} aria-label="Close" className="grid size-11 place-items-center rounded-lg text-soft hover:bg-wash"><X className="size-5" /></button></div>
      <div className="p-5">{children}</div>
    </dialog>
  );
}
export const Confirm = ({ title, children, action, onConfirm, onClose, danger }: { title: string; children: ReactNode; action: string; onConfirm: () => Promise<unknown>; onClose: () => void; danger?: boolean }) => (
  <Dialog title={title} onClose={onClose}><div className="mb-5 text-soft">{children}</div><Form submit={action} danger={danger} onCancel={onClose} onSubmit={async () => { await onConfirm(); onClose(); }} /></Dialog>
);

type Toast = { id: number; message: string; bad: boolean };
const ToastContext = createContext<(message: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastContext);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const show = useCallback((message: string, bad = false) => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current.filter((toast) => toast.bad).slice(-2), { id, message, bad }]);
    setTimeout(() => setToasts((current) => current.filter((toast) => toast.id !== id)), bad ? 7000 : 4000);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className="no-print pointer-events-none fixed inset-x-3 top-3 z-50 flex flex-col items-center gap-2">
        {toasts.map((toast) => <div key={toast.id} className="animate-rise pointer-events-auto flex max-w-md items-start gap-2.5 rounded-xl bg-navy px-4 py-3 text-sm text-white shadow-lg">{toast.bad ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[#ff9d9d]" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#6ee7a8]" />}{toast.message}</div>)}
      </div>
    </ToastContext.Provider>
  );
}
/** Runs a one-click action with a busy flag and a toast if it fails. */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const toast = useToast();
  const run = async (name: string, work: () => Promise<unknown>, done?: string) => {
    setBusy(name);
    try {
      await work();
      if (done) toast(done);
    } catch (error) {
      toast(messageOf(error), true);
    } finally {
      setBusy(null);
    }
  };
  return { busy, run };
}
