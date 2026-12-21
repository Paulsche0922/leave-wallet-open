import type { ReactNode } from 'react';

const TONES = {
  ok: 'bg-brand-700 text-white',
  bad: 'bg-red-600 text-white',
  zap: 'bg-violet-600 text-white',
  plain: 'bg-white text-stone-800 ring-1 ring-stone-300',
} as const;

/** 審核名單每人一列用的小按鈕（仍維持 44px 點按高度） */
export default function MiniBtn({ tone, disabled, onClick, children }: { tone: keyof typeof TONES; disabled?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick}
      className={`tap inline-flex min-h-11 items-center gap-1 rounded-xl px-3 text-sm font-black active:scale-95 disabled:opacity-40 ${TONES[tone]}`}>
      {children}
    </button>
  );
}
