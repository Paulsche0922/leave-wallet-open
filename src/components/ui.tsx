import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';
import { ChevronDown, X } from 'lucide-react';

/** 共用 UI 元件（Mobile-First，按鈕熱區 ≥ 44px） */
export function Card({ title, right, children, className = '' }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200 ${className}`}>
      {(title || right) && (
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-stone-800">{title}</h2>
          {right}
        </div>
      )}
      {children}
    </section>
  );
}

type Variant = 'primary' | 'secondary' | 'danger' | 'ghost';
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 disabled:bg-stone-300',
  secondary: 'bg-white text-stone-800 ring-1 ring-stone-300 hover:bg-stone-50 disabled:text-stone-400',
  danger: 'bg-red-600 text-white hover:bg-red-700 disabled:bg-stone-300',
  ghost: 'text-brand-700 hover:bg-brand-50',
};

export function Button({ variant = 'primary', className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button {...rest} className={`tap inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-4 text-sm font-semibold transition disabled:cursor-not-allowed ${VARIANTS[variant]} ${className}`} />;
}

export function Field({ label, hint, error, children }: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <label className="block w-full min-w-0 max-w-full">
      <span className="mb-1 block text-sm font-medium text-stone-700">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-stone-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-red-600">{error}</span>}
    </label>
  );
}

const DATE_TIME_TYPES = new Set(['date', 'time', 'datetime-local', 'month', 'week']);
const baseBoxCls = 'tap h-11 w-full min-w-0 max-w-full rounded-xl border border-stone-300 bg-white text-base text-stone-900';
const inputCls = `${baseBoxCls} block appearance-none px-3 outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100`;
const shellCls = `${baseBoxCls} flex items-center overflow-hidden focus-within:border-brand-600 focus-within:ring-2 focus-within:ring-brand-100`;
const dateInnerCls = 'lw-datetime-input block h-full w-full min-w-0 max-w-full flex-1 appearance-none border-0 bg-transparent px-3 py-0 text-left text-[length:inherit] text-inherit outline-none';
const selectInnerCls = 'block h-full w-full min-w-0 max-w-full flex-1 appearance-none overflow-hidden text-ellipsis border-0 bg-transparent pl-3 pr-9 text-[length:inherit] text-inherit outline-none';

export function Input({ className = '', ...props }: InputHTMLAttributes<HTMLInputElement>) {
  if (DATE_TIME_TYPES.has(props.type ?? '')) {
    return (
      <div data-input-shell="datetime" className={`${shellCls} ${props.disabled ? 'bg-stone-50 opacity-70' : ''} ${className}`}>
        <input {...props} className={dateInnerCls} />
      </div>
    );
  }
  return <input {...props} className={`${inputCls} ${className}`} />;
}

export function Select({ className = '', ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div data-input-shell="select" className={`relative ${shellCls} ${props.disabled ? 'bg-stone-50 opacity-70' : ''} ${className}`}>
      <select {...props} className={selectInnerCls} />
      <ChevronDown size={16} aria-hidden="true" className="pointer-events-none absolute right-3 text-stone-500" />
    </div>
  );
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={`w-full rounded-xl border border-stone-300 bg-white p-3 text-sm outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-100 ${props.className ?? ''}`} />;
}

type Tone = 'green' | 'amber' | 'red' | 'stone' | 'blue' | 'violet';
const TONES: Record<Tone, string> = {
  green: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-700 ring-red-200',
  stone: 'bg-stone-100 text-stone-700 ring-stone-200',
  blue: 'bg-sky-50 text-sky-700 ring-sky-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
};

export function Badge({ tone = 'stone', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold ring-1 ${TONES[tone]}`}>{children}</span>;
}

export function Notice({ tone = 'amber', title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  return (
    <div role={tone === 'red' ? 'alert' : 'status'} className={`rounded-xl px-3 py-2.5 text-sm ring-1 ${TONES[tone]}`}>
      {title && <div className="font-bold">{title}</div>}
      {children && <div className={title ? 'mt-0.5' : ''}>{children}</div>}
    </div>
  );
}

export function Sheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div role="dialog" aria-label={title} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-stone-50 p-4 pb-8 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-bold">{title}</h3>
          <button aria-label="關閉" className="tap flex items-center justify-center rounded-full" onClick={onClose}><X size={20} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange, ariaLabel }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; ariaLabel: string }) {
  return (
    <div role="tablist" aria-label={ariaLabel} className="flex gap-1 overflow-x-auto rounded-2xl bg-stone-200 p-1">
      {options.map((o) => (
        <button key={String(o.value)} role="tab" aria-selected={o.value === value} onClick={() => onChange(o.value)}
          className={`tap flex-auto shrink-0 whitespace-nowrap rounded-xl px-3 text-sm font-bold ${o.value === value ? 'bg-white text-brand-800 shadow' : 'text-stone-600'}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-stone-500">{children}</p>;
}

export function fmtDays(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return `${Number.isInteger(n) ? n : n.toFixed(1)} 日`;
}
