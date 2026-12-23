import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronLeft, ChevronRight, Send } from 'lucide-react';
import { Button } from '../ui';

export interface LeaveWizardStep { key: string; label: string; title: string; content: ReactNode }

/** 錯誤訊息屬於哪一步：扣 0.5 日（扣抵提早假）在確認頁、事由／代理人在第 2 步，其餘（假別、額度、日期）在第 1 步 */
export function stepOfBlocker(text: string, lastIndex: number): number {
  if (/扣 ?0\.5 ?日|扣抵|整天不在營/.test(text)) return lastIndex;
  if (/事由|代理/.test(text)) return Math.min(1, lastIndex);
  return 0;
}

/**
 * 請假精靈：一次只顯示一步（選假別 → 填事由 → 確認送出），底部固定「上一步／下一步」，
 * 不用一直往下滑；最後一步才出現送出鈕，還沒填好時寫出還差什麼，點「去填」直接跳回那一步。
 */
export default function LeaveWizard({ steps, resetKey, blockers, busy, canSubmit, onSubmit, submitLabel, blockerStep = stepOfBlocker, finalActions, testId = 'leave-wizard', advanceSignal = '' }: {
  steps: readonly LeaveWizardStep[]; resetKey: string; blockers: readonly string[];
  busy: boolean; canSubmit: boolean; onSubmit?: () => void; submitLabel?: string;
  /** 錯誤訊息對應到第幾步（點「去填」跳過去） */
  blockerStep?: (text: string, lastIndex: number) => number;
  /** 取代預設送出鈕（例如「暫存草稿」＋「送連長核定」兩顆） */
  finalActions?: ReactNode;
  testId?: string;
  /** 值改變（且非空）時自動跳下一步，例如點選人之後 */
  advanceSignal?: string;
}) {
  const [index, setIndex] = useState(0);
  const topRef = useRef<HTMLDivElement>(null);
  useEffect(() => { setIndex(0); }, [resetKey]);
  const last = steps.length - 1;
  const prevAdv = useRef(advanceSignal);
  useEffect(() => {
    if (advanceSignal && advanceSignal !== prevAdv.current) {
      setIndex((i) => Math.min(last, i + 1));
      window.setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
    }
    prevAdv.current = advanceSignal;
  }, [advanceSignal, last]);
  const cur = Math.min(index, last);
  const goto = (n: number) => {
    setIndex(Math.max(0, Math.min(last, n)));
    window.setTimeout(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
  };
  const stepBlockers = blockers.filter((b) => blockerStep(b, last) === cur);
  const firstBlocker = blockers[0];

  return (
    <div className="space-y-3" data-testid={testId} data-step={cur + 1}>
      <div ref={topRef} className="scroll-mt-2">
        <ol className="flex items-center gap-1" aria-label="請假步驟">
          {steps.map((s, i) => (
            <li key={s.key} className="flex min-w-0 flex-1 items-center gap-1">
              <button type="button" onClick={() => goto(i)} aria-current={i === cur ? 'step' : undefined}
                className={`tap flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-xl px-2 text-left text-xs font-black ${
                  i === cur ? 'bg-brand-600 text-white shadow' : i < cur ? 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200' : 'bg-white text-stone-500 ring-1 ring-stone-200'}`}>
                <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] ${i === cur ? 'bg-white text-brand-700' : i < cur ? 'bg-emerald-600 text-white' : 'bg-stone-200 text-stone-600'}`}>
                  {i < cur ? <Check size={13} /> : i + 1}
                </span>
                <span className="truncate">{s.label}</span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-2.5 text-lg font-black leading-snug text-stone-900" data-testid="leave-wizard-title">
          第 {cur + 1} 步：{steps[cur]?.title}
        </div>
      </div>

      <div key={steps[cur]?.key} className="space-y-3">{steps[cur]?.content}</div>

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 rounded-b-2xl border-t border-stone-200 bg-white/95 px-4 pb-4 pt-2.5 shadow-[0_-10px_24px_rgba(0,0,0,0.08)] backdrop-blur" data-testid="leave-submit-footer">
        {cur < last ? (
          <>
            {stepBlockers.length > 0 && (
              <div className="mb-2 rounded-xl bg-amber-50 px-3 py-2 text-xs font-black text-amber-900 ring-1 ring-amber-200">
                這一步還差：{stepBlockers[0]}{stepBlockers.length > 1 ? `（還有 ${stepBlockers.length - 1} 項）` : ''}
              </div>
            )}
            <div className="flex gap-2">
              {cur > 0 && (
                <button type="button" onClick={() => goto(cur - 1)}
                  className="tap flex h-12 shrink-0 items-center gap-1 rounded-xl bg-white px-3 text-sm font-black text-stone-700 ring-1 ring-stone-300">
                  <ChevronLeft size={18} />上一步
                </button>
              )}
              <button type="button" onClick={() => goto(cur + 1)} data-testid="leave-wizard-next"
                className="tap flex h-12 flex-1 items-center justify-center gap-1 rounded-xl bg-amber-400 text-base font-black text-stone-950 active:scale-[0.98]">
                下一步：{steps[cur + 1]?.label}<ChevronRight size={18} />
              </button>
            </div>
          </>
        ) : (
          <>
            {!canSubmit && firstBlocker ? (
              <button type="button" onClick={() => goto(blockerStep(firstBlocker, last))}
                className="mb-2 flex w-full items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-left text-xs font-black text-red-800 ring-1 ring-red-200">
                <span className="flex-1">還差：{firstBlocker}{blockers.length > 1 ? `（還有 ${blockers.length - 1} 項）` : ''}</span>
                <span className="shrink-0 rounded-lg bg-red-600 px-2 py-1 text-white">去填 ›</span>
              </button>
            ) : canSubmit ? (
              <div className="mb-2 text-center text-xs font-black text-emerald-700">✅ 都填好了，可以送出</div>
            ) : null}
            <div className="flex gap-2">
              <button type="button" onClick={() => goto(cur - 1)} aria-label="上一步"
                className="tap grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-white text-stone-700 ring-1 ring-stone-300">
                <ChevronLeft size={20} />
              </button>
              {finalActions ?? (
                <Button className="flex-1 !whitespace-normal py-3 text-center text-base leading-snug" disabled={busy || !canSubmit} onClick={onSubmit}>
                  <Send size={18} className="shrink-0" />
                  <span>{busy ? '呈報假參中…' : submitLabel}</span>
                </Button>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
