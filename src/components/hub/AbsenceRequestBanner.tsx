import { useState } from 'react';
import { CheckCheck, Undo2, UserRoundX } from 'lucide-react';
import { db } from '../../config/firebase';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { usePersonnelList } from '../../hooks/useLedger';
import { ABSENCE_ACTION_LABEL, approveAbsenceRequest, comfortEffect, describePeriod, removeAbsenceRequest, returnAbsenceRequest, useAbsenceRequests, type AbsenceRequest } from '../../services/absencePeriodService';
import type { AccountRole } from '../../types/models';
import { Button, Field, Input, Notice, Sheet } from '../ui';

/**
 * 留停／受訓等不在營期間的呈核（會改慰勞假天數）：
 * - 連長：首頁與簽核頁都用大卡片列出，直接核定或退回。
 * - 假參：看得到還在等核定的、被退回的（含原因）。
 */
export default function AbsenceRequestBanner({ role, uid }: { role: AccountRole; uid: string }) {
  const isCmd = role === 'commander';
  const all = useAbsenceRequests(isCmd || role === 'hr');
  const pending = all.filter((r) => r.status === 'PENDING');
  const returned = role === 'hr' ? all.filter((r) => r.status === 'RETURNED') : [];
  const need = isCmd && pending.length > 0;
  const people = usePersonnelList(need);
  const records = useAllAbsenceRecords(need);
  const [back, setBack] = useState<AbsenceRequest | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  if (!pending.length && !returned.length && !msg) return null;

  const run = async (f: () => Promise<unknown>, ok: string) => {
    setBusy(true); setMsg(null); setBack(null);
    try { await f(); setMsg({ tone: 'green', text: ok }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const label = (r: AbsenceRequest) => `${ABSENCE_ACTION_LABEL[r.action]} ${r.personDisplayName} ${describePeriod(r.period)}`;
  const personOf = (r: AbsenceRequest) => people.data.find((p) => p.personId === r.personId) ?? null;
  const loading = people.loading || records.loading;
  const effectOf = (r: AbsenceRequest) => (loading ? r.effect : comfortEffect(personOf(r), records.data.find((x) => x.personId === r.personId) ?? null, r));

  return (
    <div className="space-y-2.5" data-testid="absence-request-banner">
      {isCmd && pending.map((r) => (
        <div key={r.id} className={`space-y-3 rounded-2xl p-4 ring-2 ${r.action === 'DELETE' ? 'bg-red-50 ring-red-400' : 'bg-amber-50 ring-amber-400'}`} data-testid={`absence-pending-${r.id}`}>
          <div className="flex items-start gap-2 text-lg font-black text-stone-900">
            <UserRoundX size={24} className={`mt-0.5 shrink-0 ${r.action === 'DELETE' ? 'text-red-700' : 'text-amber-700'}`} />
            <span>{r.personDisplayName}：假參要{ABSENCE_ACTION_LABEL[r.action]}不在營期間，等你核定</span>
          </div>
          <div className="rounded-xl bg-white p-3 text-base font-bold text-stone-900 ring-1 ring-stone-200">
            <div className={r.action === 'DELETE' ? 'text-red-800' : ''}>{ABSENCE_ACTION_LABEL[r.action]}：{describePeriod(r.period)}</div>
            <div className="mt-1 text-stone-800">{effectOf(r)}</div>
          </div>
          <button type="button" disabled={busy || loading} data-testid={`absence-approve-${r.id}`}
            onClick={() => run(() => approveAbsenceRequest(db, uid, r, personOf(r)), `已核定：${label(r)}`)}
            className="flex min-h-[64px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-3 text-xl font-black text-white shadow disabled:opacity-50">
            <CheckCheck size={24} />核定{ABSENCE_ACTION_LABEL[r.action]}
          </button>
          <button type="button" disabled={busy} onClick={() => { setReason(''); setBack(r); }} data-testid={`absence-return-${r.id}`}
            className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-white px-3 text-base font-black text-red-800 ring-2 ring-red-300 disabled:opacity-50">
            <Undo2 size={20} />不同意，退回
          </button>
        </div>
      ))}
      {returned.map((r) => (
        <div key={r.id} className="space-y-2 rounded-2xl bg-red-50 p-3 ring-2 ring-red-300" data-testid={`absence-returned-${r.id}`}>
          <div className="text-sm font-black text-red-900">連長退回：{label(r)}</div>
          {r.returnReason && <div className="text-sm font-semibold text-stone-800">原因：{r.returnReason}</div>}
          <Button variant="secondary" disabled={busy} onClick={() => run(() => removeAbsenceRequest(db, r.id), '已收掉這筆退回')}>知道了</Button>
        </div>
      ))}
      {role === 'hr' && pending.map((r) => (
        <div key={r.id} className="flex items-center justify-between gap-2 rounded-2xl bg-amber-50 p-3 ring-1 ring-amber-300" data-testid={`absence-waiting-${r.id}`}>
          <span className="text-sm font-bold text-stone-900">等連長核定：{label(r)}</span>
          <Button variant="secondary" className="shrink-0" disabled={busy} onClick={() => run(() => removeAbsenceRequest(db, r.id), '已撤回呈核')}>撤回</Button>
        </div>
      ))}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Sheet open={back !== null} title="退回呈核" onClose={() => setBack(null)}>
        {back && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">{label(back)}。退回後資料不變，慰勞假照舊。</p>
            <Field label="退回原因（選填，假參看得到）"><Input aria-label="退回原因" maxLength={100} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="danger" className="w-full py-3 text-base" disabled={busy} data-testid="absence-return-confirm"
              onClick={() => run(() => returnAbsenceRequest(db, uid, back, reason), `已退回：${label(back)}`)}>確定退回</Button>
          </div>
        )}
      </Sheet>
    </div>
  );
}
