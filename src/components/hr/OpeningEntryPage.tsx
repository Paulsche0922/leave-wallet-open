import { useEffect, useMemo, useState } from 'react';
import { takeOpeningEntryPick } from './openingEntryLink';
import { CheckCheck, CheckCircle2, Clock3, Send, X, Zap } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllCarryovers, useAllHistoryProposals, usePersonnelList } from '../../hooks/useLedger';
import { approveHistoryProposal, rejectHistoryProposal, submitHistoryProposals } from '../../services/historyProposalService';
import { importHistory } from '../../services/ledgerService';
import { LEAVE_TYPES } from '../../constants/leaveTypes';
import { useOpeningEntryRows, type OpeningEntryRow } from '../../hooks/useOpeningEntryRows';
import { pendingValues, rejectOpeningEntry, submitOpeningEntries, type OpeningEntryResult } from '../../services/openingEntryService';
import { OPENING_ENTRY_BASIS, planEntry, solveOpening, usedToHistory, type RemainingInput } from '../../utils/openingEntryEngine';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Notice } from '../ui';
import OpeningEntrySheet, { ENTRY_FIELDS, type EntryDraft } from './OpeningEntrySheet';

const STATE_META = {
  NONE: { label: '還沒填', cls: 'bg-white ring-stone-300 text-stone-900', icon: null },
  PENDING: { label: '待連長核定', cls: 'bg-amber-50 ring-amber-300 text-amber-900', icon: <Clock3 size={13} /> },
  APPROVED: { label: '已生效', cls: 'bg-emerald-50 ring-emerald-300 text-emerald-900', icon: <CheckCircle2 size={13} /> },
  REJECTED: { label: '被退回・請重填', cls: 'bg-rose-50 ring-rose-300 text-rose-900', icon: <X size={13} /> },
} as const;

const fmt = (v: RemainingInput) => ENTRY_FIELDS.filter((f) => v[f.key] !== null).map((f) => `${f.icon} ${v[f.key]}`).join('・');
const fmtUsed = (d: EntryDraft, quota: Partial<Record<string, number | null>>) => Object.entries(d.used).filter(([, n]) => n).map(([t, n]) => {
  const q = quota[t];
  const lb = LEAVE_TYPES[t as keyof typeof LEAVE_TYPES].label.slice(0, 2);
  return q != null ? `${lb}剩 ${Math.max(0, q - (n ?? 0))}` : `${lb}已請 ${n}`;
}).join('・');

/** 期初假數填報：已核定的弟兄不用重匯名冊，假參／連長點人名、照紙本假卡填剩餘即可；假參送連長核定，連長直接生效 */
export default function OpeningEntryPage({ session }: PageProps) {
  const isCmd = session.account!.role === 'commander';
  const uid = session.account!.uid;
  const list = usePersonnelList(true);
  const carry = useAllCarryovers(true);
  const curYear = currentYearTaipei();
  const [year, setYear] = useState(curYear);
  const hist = useAllHistoryProposals(true);
  const { rows, loading } = useOpeningEntryRows(list.data, carry.data, hist.data, year, session.rules);
  const [drafts, setDrafts] = useState<Map<string, EntryDraft>>(() => new Map());
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const editing = rows.find((r) => r.person.personId === editId) ?? null;
  // 從名冊點「填假數」過來：資料載入後直接跳出那個人的填寫表
  useEffect(() => {
    if (loading || rows.length === 0) return;
    const pick = takeOpeningEntryPick();
    if (pick && rows.some((r) => r.person.personId === pick)) setEditId(pick);
  }, [loading, rows]);
  const pending = rows.filter((r) => r.state === 'PENDING');
  const groups = useMemo(() => {
    const m = new Map<string, OpeningEntryRow[]>();
    for (const r of rows) m.set(r.department, [...(m.get(r.department) ?? []), r]);
    return [...m.entries()];
  }, [rows]);
  const count = (s: string) => rows.filter((r) => r.state === s).length;
  const drafted = rows.filter((r) => drafts.has(r.person.personId));

  const report = (r: OpeningEntryResult, okText: string) => {
    const fail = r.failed.map((f) => `${f.name}：${f.reason}`).join('；');
    setMsg({ tone: r.failed.length ? (r.done.length ? 'amber' : 'red') : 'green', text: `${r.done.length ? `${okText}（${r.done.length} 人）` : ''}${fail ? `　未完成：${fail}` : ''}` });
  };
  const run = async (fn: () => Promise<void>) => {
    setBusy(true); setMsg(null);
    try { await fn(); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const submit = () => run(async () => {
    const opening: Parameters<typeof submitOpeningEntries>[1][number][] = [];
    const sets: ReturnType<typeof usedToHistory> = [];
    const skipped: string[] = [];
    for (const r of drafted) {
      const d = drafts.get(r.person.personId)!;
      const ctx = { personId: r.person.personId, year, opening: r.opening, proposal: r.proposal, name: r.name };
      const values = solveOpening(r.build, year, d);
      const hs = usedToHistory(r.person.personId, year, d.used, r.formalUsed, r.used, r.summaryDays);
      const plan = planEntry(ctx, values, isCmd);
      if (!plan.error || !/一樣/.test(plan.error)) opening.push({ ...ctx, values });
      else if (!hs.length) skipped.push(r.name);
      sets.push(...hs);
    }
    const res = opening.length ? await submitOpeningEntries(db, opening, { uid, isCommander: isCmd }) : { done: [], doneIds: [], failed: [] };
    if (sets.length) {
      const nameOf = (pid: string) => rows.find((r) => r.person.personId === pid)?.name ?? pid;
      const hr = isCmd ? await importHistory(db, sets, uid) : await submitHistoryProposals(db, { sets, note: OPENING_ENTRY_BASIS, nameOf }, uid);
      if (hr.failureCount) res.failed.push({ name: '其他假別', reason: hr.failures[0].error });
      for (const pid of new Set(sets.map((x) => x.personId))) if (!res.doneIds.includes(pid)) { res.doneIds.push(pid); res.done.push(nameOf(pid)); }
    }
    skipped.forEach((n) => res.failed.push({ name: n, reason: '數字跟目前一樣，不用送出' }));
    setDrafts((prev) => { const n = new Map(prev); res.doneIds.forEach((id) => n.delete(id)); return n; });
    report(res, isCmd ? '已直接生效，存摺額度池已更新' : '已送連長核定');
  });
  const approve = (targets: OpeningEntryRow[]) => run(async () => {
    const items = targets.filter((r) => r.proposal?.status === 'PROPOSED' || r.opening?.status === 'PENDING').map((r) => {
      const ctx = { personId: r.person.personId, year, opening: r.opening, proposal: r.proposal };
      return { ...ctx, name: r.name, values: pendingValues(ctx) };
    });
    const res = items.length ? await submitOpeningEntries(db, items, { uid, isCommander: true }) : { done: [], doneIds: [], failed: [] };
    for (const r of targets) {
      for (const h of r.historyPending) {
        try { await approveHistoryProposal(db, h, uid); if (!res.doneIds.includes(r.person.personId)) { res.doneIds.push(r.person.personId); res.done.push(r.name); } }
        catch (e) { res.failed.push({ name: r.name, reason: (e as Error).message }); }
      }
    }
    report(res, '已核定生效');
  });
  const reject = (r: OpeningEntryRow) => run(async () => {
    await rejectOpeningEntry(db, { personId: r.person.personId, year, opening: r.opening, proposal: r.proposal }, uid);
    for (const h of r.historyPending) await rejectHistoryProposal(db, h, uid, '期初假數請重新核對');
    setMsg({ tone: 'green', text: `已退回 ${r.name}，假參可修正後重送` });
  });

  return (
    <>
      <Notice tone="blue" title="三步驟幫弟兄填期初假數（不用重匯名冊）">
        已經核定的人員，不用再填手機、性別、居住地、役別。① 選年度 ② 點人名 ③ 照<b>紙本假卡</b>填慰勞假、補假、榮譽假、欠預假的「目前剩餘」，事、病、婚、喪、產、陪產、公假等其他假別填「今年已請幾天」。
        {isCmd ? '連長按「直接生效」立即進入額度池；假參送來的在上方「待核定」一鍵核定。' : '填完按「送連長核定」，連長核定後才會進入弟兄的存摺額度池。'}
      </Notice>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

      {isCmd && pending.length > 0 && (
        <Card title={`待連長核定（${pending.length} 人）`} right={<Button disabled={busy} onClick={() => approve(pending)} data-testid="opening-approve-all"><CheckCheck size={16} />一鍵核定</Button>}>
          <ul className="divide-y divide-stone-100">
            {pending.map((r) => {
              const v = pendingValues({ personId: r.person.personId, year, opening: r.opening, proposal: r.proposal });
              return (
                <li key={r.person.personId} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div className="min-w-0">
                    <div className="font-black">{r.name}<span className="ml-1 text-xs font-semibold text-stone-500">{r.department}</span></div>
                    {(r.proposal?.status === 'PROPOSED' || r.opening?.status === 'PENDING') && <div className="text-xs text-stone-600">期初：{v.comfortQuota !== null ? `慰 ${v.comfortQuota}・` : ''}補 {v.carry.compensatory}・榮 {v.carry.honor}・欠預 {v.carry.advanceDebt}</div>}
                    {r.historyPending.map((h) => <div key={h.id} className="text-xs text-stone-600">{h.summaryText}</div>)}
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button variant="ghost" aria-label={`核定 ${r.name}`} disabled={busy} onClick={() => approve([r])}><CheckCheck size={18} /></Button>
                    <Button variant="ghost" aria-label={`退回 ${r.name}`} disabled={busy} onClick={() => reject(r)}><X size={18} /></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <Card title="① 選年度" right={<Badge tone="blue">{year} 年期初</Badge>}>
        <div className="grid grid-cols-3 gap-2">
          {[curYear - 1, curYear, curYear + 1].map((y) => (
            <button key={y} type="button" onClick={() => { setYear(y); setDrafts(new Map()); setMsg(null); }}
              className={`tap min-h-[52px] rounded-2xl text-base font-black ring-2 ${year === y ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-300'}`}>
              {y}{y === curYear ? '（今年）' : y > curYear ? '（明年）' : '（去年）'}
            </button>
          ))}
        </div>
        {year < curYear && <p className="mt-2 text-xs text-stone-500">去年的資料只用來補登已休日數與核對結轉；去年底剩下的補假、榮譽假、欠預假，請到「跨年結轉」帶到今年。</p>}
        {year > curYear && <p className="mt-2 text-xs text-stone-500">明年的補假／榮譽假／欠預假通常由年底「跨年結轉」自動帶過去；這裡適合新進或補漏的人員。</p>}
      </Card>

      <Card title="② 點人名填假數">
        {loading ? <Empty>正在讀取每個人的存摺…</Empty> : rows.length === 0 ? <Empty>沒有在職人員</Empty> : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2 text-center text-xs font-bold">
              <div className="rounded-xl bg-white p-2 ring-1 ring-stone-300">還沒填<div className="text-lg">{count('NONE') + count('REJECTED')}</div></div>
              <div className="rounded-xl bg-amber-50 p-2 text-amber-900 ring-1 ring-amber-200">待核定<div className="text-lg">{count('PENDING')}</div></div>
              <div className="rounded-xl bg-emerald-50 p-2 text-emerald-900 ring-1 ring-emerald-200">已生效<div className="text-lg">{count('APPROVED')}</div></div>
            </div>
            {groups.map(([dept, list]) => (
              <section key={dept} className="space-y-1.5">
                <h3 className="text-sm font-black text-stone-800">{dept}（{list.length} 人）</h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {list.map((r) => {
                    const id = r.person.personId;
                    const d = drafts.get(id);
                    const meta = STATE_META[r.state];
                    return (
                      <button key={id} type="button" onClick={() => setEditId(id)} data-testid={`opening-tile-${id}`}
                        className={`tap min-h-[72px] rounded-2xl p-2.5 text-left ring-2 ${d ? 'bg-brand-700 text-white ring-brand-800' : meta.cls}`}>
                        <span className="block truncate text-sm font-black">{r.name}</span>
                        <span className={`mt-0.5 inline-flex items-center gap-1 text-[11px] font-bold ${d ? 'text-white/90' : ''}`}>{d ? '✓ 已填，待送出' : <>{meta.icon}{meta.label}</>}</span>
                        <span className={`mt-1 block text-[11px] font-bold ${d ? 'text-white' : 'text-stone-600'}`}>{fmt(d ?? r.now)}</span>
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </Card>

      <Card title={`③ 確認送出（${drafted.length} 人）`}>
        {drafted.length === 0 ? <Empty>點上面的人名、填好假數後會出現在這裡</Empty> : (
          <>
            <ul className="divide-y divide-stone-100 text-sm">
              {drafted.map((r) => (
                <li key={r.person.personId} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0"><b>{r.name}</b>　<span className="text-xs text-stone-600">剩 {fmt(drafts.get(r.person.personId)!)}{fmtUsed(drafts.get(r.person.personId)!, r.quota) ? `；${fmtUsed(drafts.get(r.person.personId)!, r.quota)}` : ''}</span></span>
                  <Button variant="ghost" aria-label={`移除 ${r.name}`} onClick={() => setDrafts((p) => { const n = new Map(p); n.delete(r.person.personId); return n; })}><X size={16} /></Button>
                </li>
              ))}
            </ul>
            <Button className="mt-3 w-full !min-h-[52px] !text-base" disabled={busy} onClick={submit} data-testid="opening-submit">
              {isCmd ? <><Zap size={18} />直接生效 {drafted.length} 人（立即進額度池）</> : <><Send size={18} />送連長核定 {drafted.length} 人</>}
            </Button>
          </>
        )}
      </Card>

      <OpeningEntrySheet row={editing} year={year} initial={editing ? drafts.get(editing.person.personId) ?? null : null}
        onClose={() => setEditId(null)}
        onSave={(pid, v) => { setDrafts((p) => new Map(p).set(pid, v)); setEditId(null); }} />
    </>
  );
}
