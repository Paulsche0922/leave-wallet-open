import { useState } from 'react';
import { ArrowRightLeft, Minus, Plus, Send, Wand2, X } from 'lucide-react';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { db } from '../../config/firebase';
import { cancelAdvanceOffset, submitAdvanceOffset, useAdvanceOffsets } from '../../services/advanceOffsetService';
import {
  autoFillOffset, OFFSET_SOURCE_TYPES, offsetSummary, offsetTotal, pendingOffsetDays, validateOffset, type OffsetSourceType,
} from '../../utils/advanceOffsetEngine';
import { getLeaveBlockPalette } from '../../utils/leaveColorTheme';
import { Button, Card, Notice } from '../ui';

const half = (n: number) => Math.round(n * 2) / 2;
const ZERO: Record<OffsetSourceType, number> = { COMFORT: 0, COMPENSATORY: 0, HONOR: 0 };
const STATUS: Record<string, string> = { PENDING: '⏳ 等連長核定', APPROVED: '✅ 已生效', REJECTED: '↩️ 被退回', CANCELLED: '已撤回' };

/**
 * 預假折抵（圖示引導）：欠部隊的預假，可以用慰勞假、補假、榮譽假還；事假、病假、婚、喪…不能折。
 * ① 看欠多少 → ② 點假別加減天數（或一鍵配好）→ ③ 送連長核定，核定後存摺才換算。
 */
export default function AdvanceOffsetCard(p: {
  personId: string; personDisplayName: string; year: number; actorUid: string; canSubmit: boolean;
  remainingOf: (t: OffsetSourceType) => number; debt: number;
}) {
  const all = useAdvanceOffsets().filter((o) => o.personId === p.personId && o.year === p.year);
  const pend = pendingOffsetDays(all, p.personId, p.year);
  const avail = (t: OffsetSourceType) => half(Math.max(0, p.remainingOf(t) - pend.by[t]));
  const debt = half(Math.max(0, p.debt - pend.total));
  const [pick, setPick] = useState<Record<OffsetSourceType, number>>(ZERO);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (p.debt < 0.5 && all.length === 0) return null;

  const total = half(pick.COMFORT + pick.COMPENSATORY + pick.HONOR);
  const errs = total > 0 ? validateOffset(pick, avail, debt) : [];
  const bump = (t: OffsetSourceType, d: number) => setPick((x) => ({ ...x, [t]: half(Math.min(avail(t), Math.max(0, x[t] + d))) }));
  const send = async () => {
    setBusy(true);
    try {
      await submitAdvanceOffset(db, { personId: p.personId, personDisplayName: p.personDisplayName, year: p.year, pick, actorUid: p.actorUid });
      setMsg({ tone: 'green', text: `已送出：${offsetSummary({ comfort: pick.COMFORT, compensatory: pick.COMPENSATORY, honor: pick.HONOR })} 折抵預假 ${total} 日，等連長核定後存摺才會換算` });
      setPick(ZERO);
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };

  return (
    <Card title={<span className="flex items-center gap-1.5"><ArrowRightLeft size={18} />預假折抵（用慰／補／榮還欠的預假）</span>}>
      <div className="space-y-3" data-testid="advance-offset-card">
        <div className="flex items-center justify-between rounded-2xl bg-orange-50 px-4 py-3 ring-2 ring-orange-300">
          <span className="text-sm font-black text-orange-900">① 目前欠預假{pend.total > 0 ? `（扣掉送審中 ${pend.total} 日）` : ''}</span>
          <span className="text-2xl font-black text-orange-700">{debt} 日</span>
        </div>
        {p.canSubmit && debt >= 0.5 && <>
          <div className="text-sm font-black text-stone-800">② 點 ＋／− 選要用哪種假還（0.5 日為單位）</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {OFFSET_SOURCE_TYPES.map((t) => {
              const pal = getLeaveBlockPalette(t);
              return (
                <div key={t} className={`flex items-center gap-2 rounded-2xl p-2.5 ring-2 ${pal.blockCls} ${avail(t) < 0.5 ? 'opacity-50' : ''}`} data-testid={`offset-${t}`}>
                  <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-lg font-black ${pal.swatchCls}`}>{LEAVE_TYPES[t].label.slice(0, 1)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-black">{LEAVE_TYPES[t].label}</div>
                    <div className="text-xs font-semibold opacity-80">可用 {avail(t)} 日</div>
                  </div>
                  <button type="button" aria-label={`${LEAVE_TYPES[t].label}少 0.5 日`} disabled={pick[t] <= 0} onClick={() => bump(t, -0.5)}
                    className="grid h-11 w-11 place-items-center rounded-xl bg-white ring-1 ring-stone-300 disabled:opacity-40"><Minus size={18} /></button>
                  <span className="w-10 text-center text-lg font-black">{pick[t]}</span>
                  <button type="button" aria-label={`${LEAVE_TYPES[t].label}多 0.5 日`} disabled={pick[t] + 0.5 > avail(t) || total + 0.5 > debt} onClick={() => bump(t, 0.5)}
                    className="grid h-11 w-11 place-items-center rounded-xl bg-white ring-1 ring-stone-300 disabled:opacity-40"><Plus size={18} /></button>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={() => setPick(autoFillOffset(avail, debt))}
            className="tap flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-white text-sm font-black text-brand-800 ring-2 ring-brand-300">
            <Wand2 size={16} />不會選？一鍵幫我配好（先慰假、再補假、再榮譽假）
          </button>
          <p className="text-xs font-semibold text-stone-500">只能用慰勞假、補假、榮譽假折抵；事假、病假、婚假、喪假等其他假別都不能折。</p>
          {errs.length > 0 && <Notice tone="red">{errs.join('；')}</Notice>}
          <Button className="flex w-full items-center justify-center gap-1.5" disabled={busy || total < 0.5 || errs.length > 0} onClick={send} data-testid="offset-submit">
            <Send size={16} />③ 送連長核定：折抵 {total} 日
          </Button>
        </>}
        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        {all.length > 0 && (
          <ul className="divide-y divide-stone-100 text-sm">
            {all.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <div className="font-black text-stone-900">{offsetSummary(o)} ➔ 還預假 {offsetTotal(o)} 日</div>
                  <div className="text-xs font-bold text-stone-500">{STATUS[o.status]}{o.rejectReason ? `：${o.rejectReason}` : ''}</div>
                </div>
                {o.status === 'PENDING' && p.canSubmit && (
                  <button type="button" onClick={() => cancelAdvanceOffset(db, o).catch((e) => setMsg({ tone: 'red', text: (e as Error).message }))}
                    className="tap flex h-11 items-center gap-1 rounded-xl bg-white px-3 text-xs font-bold text-rose-700 ring-1 ring-rose-200"><X size={14} />撤回</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}
