import { useEffect, useState } from 'react';
import { CheckCheck, X, Zap } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllCarryovers, useAllOpenings, usePersonnelList, personName } from '../../hooks/useLedger';
import { can } from '../../utils/rbacGuard';
import { confirmCarryovers, oneClickCarryover, rejectCarryover } from '../../services/ledgerService';
import { useCarryoverSuggestions } from '../../hooks/useCarryoverSuggestions';
import { isZeroCarry, yearClosed } from '../../utils/carryoverSuggest';
import CarryoverNameTiles from './CarryoverNameTiles';
import { openingId } from '../../utils/annualRolloverEngine';
import { currentYearTaipei } from '../../utils/taipeiTime';
import type { CarryIn, CarryoverProposal } from '../../types/models';
import { Badge, Button, Card, Empty, Notice } from '../ui';

/** 跨年結轉：系統依年底存摺試算，人名圖示勾選後一鍵結轉（連長直接寫入下一年度期初；假參送連長確認） */
export default function CarryoverPage({ session }: PageProps) {
  const isCmd = session.account!.role === 'commander';
  const canPropose = can(session.roles, 'PROPOSE_CARRYOVER');
  const list = usePersonnelList(true);
  const carry = useAllCarryovers(true);
  const openings = useAllOpenings(true);
  const curYear = currentYearTaipei();
  const [fromYear, setFromYear] = useState(() => currentYearTaipei() - 1);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [overrides, setOverrides] = useState<Map<string, CarryIn>>(() => new Map());
  const [autoPicked, setAutoPicked] = useState(false);
  const closed = yearClosed(fromYear, curYear);
  const sug = useCarryoverSuggestions(list.data, carry.data, fromYear, session.rules);
  const count = (st: string) => sug.items.filter((i) => i.state === st).length;
  // 第一次載入：自動勾選「還沒結轉、且有數字要帶」的人
  useEffect(() => {
    if (autoPicked || sug.loading || sug.items.length === 0) return;
    setSelected(new Set(sug.items.filter((i) => i.state !== 'CONFIRMED' && i.state !== 'REJECTED' && !isZeroCarry(i.suggested)).map((i) => i.person.personId)));
    setAutoPicked(true);
  }, [autoPicked, sug.loading, sug.items]);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const nameOf = (pid: string) => personName(list.data.find((p) => p.personId === pid));
  const quickYears = [...new Set([2026, curYear - 1, curYear, curYear + 1, ...carry.data.map((c) => c.fromYear)])].sort((a, b) => a - b);
  const proposed = carry.data.filter((c) => c.status === 'PROPOSED').sort((a, b) => a.fromYear - b.fromYear || a.personId.localeCompare(b.personId));
  const done = carry.data.filter((c) => c.status !== 'PROPOSED').sort((a, b) => b.fromYear - a.fromYear || a.personId.localeCompare(b.personId));

  const run = async (fn: () => Promise<string>) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const oneClick = () => run(async () => {
    const chosen = sug.items.filter((i) => selected.has(i.person.personId) && (i.state === 'READY' || i.state === 'PROPOSED'));
    const adjusted = chosen.some((i) => overrides.has(i.person.personId));
    const basis = `系統依 ${fromYear} 年底存摺自動試算${adjusted ? '（部分依紙本假卡調整）' : ''}`;
    const map = new Map(openings.data.map((o) => [openingId(o.personId, o.year), o]));
    const r = await oneClickCarryover(db, chosen.map((i) => ({
      personId: i.person.personId, fromYear, proposed: overrides.get(i.person.personId) ?? i.suggested, exists: Boolean(i.existing),
    })), basis, session.account!.uid, isCmd, map);
    setSelected(new Set());
    const fail = r.proposed.failureCount + (r.confirmed?.failureCount ?? 0);
    return isCmd
      ? `已結轉 ${r.confirmed?.successCount ?? 0} 人到 ${fromYear + 1} 年期初${fail ? `，失敗 ${fail} 筆（請重新整理再試）` : ''}`
      : `已送出 ${r.proposed.successCount} 人的結轉提案，待連長確認${fail ? `，失敗 ${fail} 筆` : ''}`;
  });
  const confirmAll = (items: CarryoverProposal[]) => run(async () => {
    const map = new Map(openings.data.map((o) => [openingId(o.personId, o.year), o]));
    const r = await confirmCarryovers(db, items, session.account!.uid, map);
    const dirs = [...new Set(items.map((i) => `${i.fromYear}→${i.toYear}`))].join('、');
    return `確認結轉（${dirs}）：成功 ${r.successCount} 筆、失敗 ${r.failureCount} 筆（已寫入下一年度期初）`;
  });

  return (
    <>
      <Notice tone="blue" title="結轉原則">補假、榮譽假、預假（欠假）跨年保留；慰勞假、事病假、祭儀假年底自動歸零，新年度慰假系統自動重算。系統會依存摺算好每個人要帶多少，連長按一次就寫入下一年度期初。2027 年起，每年 1 月連長打開 App 時系統會自動結轉（假單都處理完的人才帶，退回過的不動）；2026→2027 是第一次，仍請核對紙本假卡後按一次。</Notice>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {canPropose && (
        <Card title="一鍵結轉（點人名圖示勾選）" right={<Badge tone="blue">{fromYear} → {fromYear + 1} 期初</Badge>}>
          <div className="mb-3 flex flex-wrap gap-1.5" aria-label="切換結轉年度">
            {quickYears.map((qy) => (
              <button key={qy} type="button" onClick={() => { setFromYear(qy); setSelected(new Set()); setOverrides(new Map()); setAutoPicked(false); }}
                className={`tap rounded-xl px-3 text-sm font-bold ring-1 ${fromYear === qy ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-stone-700 ring-stone-300'}`}>
                {qy} → {qy + 1}
              </button>
            ))}
          </div>
          {!closed && <Notice tone="amber">{fromYear} 年還沒過完（12 月仍可能有假單、留守變動），先看試算就好；{fromYear + 1}/1/1 起才能結轉。</Notice>}
          {sug.loading ? <Empty>正在依存摺試算每個人的年底剩餘…</Empty> : sug.items.length === 0 ? <Empty>沒有在職人員</Empty> : (
            <>
              <div className="mb-3 grid grid-cols-3 gap-2 text-center text-xs font-bold">
                <div className="rounded-xl bg-emerald-50 p-2 text-emerald-900 ring-1 ring-emerald-200">已結轉<div className="text-lg">{count('CONFIRMED')}</div></div>
                <div className="rounded-xl bg-amber-50 p-2 text-amber-900 ring-1 ring-amber-200">待確認<div className="text-lg">{count('PROPOSED')}</div></div>
                <div className="rounded-xl bg-white p-2 text-stone-900 ring-1 ring-stone-300">尚未結轉<div className="text-lg">{count('READY')}</div></div>
              </div>
              <CarryoverNameTiles items={sug.items} selected={selected} overrides={overrides}
                onToggle={(id) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; })}
                onSetMany={(ids, on) => setSelected((prev) => { const n = new Set(prev); ids.forEach((id) => (on ? n.add(id) : n.delete(id))); return n; })}
                onOverride={(id, v) => setOverrides((prev) => { const n = new Map(prev); if (v) n.set(id, v); else n.delete(id); return n; })} />
              <Button className="mt-3 w-full !min-h-[52px] !text-base" disabled={!closed || busy || selected.size === 0} onClick={oneClick}>
                <Zap size={18} />{isCmd ? `一鍵結轉 ${selected.size} 人（直接寫入 ${fromYear + 1} 年期初）` : `送出 ${selected.size} 人給連長確認`}
              </Button>
              <p className="mt-1.5 text-center text-[11px] text-stone-500">數字＝{fromYear} 年底存摺的補假剩餘、榮譽假剩餘、欠預假；慰假、事病假、祭儀假自動歸零不帶。</p>
            </>
          )}
        </Card>
      )}
      <Card title={`待確認（${proposed.length}）`} right={isCmd && proposed.length > 0 && <Button disabled={busy} onClick={() => confirmAll(proposed)}><CheckCheck size={16} />全部確認</Button>}>
        {proposed.length === 0 ? <Empty>沒有待確認的提案</Empty> : (
          <ul className="divide-y divide-stone-100">
            {proposed.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <div className="font-semibold">{nameOf(c.personId)}・{c.fromYear}→{c.toYear}</div>
                  <div className="text-stone-600">補假 {c.proposed.compensatory}・榮譽 {c.proposed.honor}・欠假 {c.proposed.advanceDebt}　<span className="text-xs text-stone-500">{c.basis}</span></div>
                </div>
                {isCmd && (
                  <div className="flex gap-1">
                    <Button variant="ghost" aria-label={`確認 ${nameOf(c.personId)} ${c.fromYear}→${c.toYear}`} disabled={busy} onClick={() => confirmAll([c])}><CheckCheck size={18} /></Button>
                    <Button variant="ghost" aria-label={`退回 ${nameOf(c.personId)} ${c.fromYear}→${c.toYear}`} disabled={busy} onClick={() => run(async () => { await rejectCarryover(db, c.id, session.account!.uid); return '已退回'; })}><X size={18} /></Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title={`已處理（${done.length}）`}>
        {done.length === 0 ? <Empty>尚無</Empty> : (
          <>
            <ul className="divide-y divide-stone-100 text-sm">
              {done.slice(0, 50).map((c) => (
                <li key={c.id} className="flex justify-between py-2">
                  <span>{nameOf(c.personId)}・{c.fromYear}→{c.toYear}・補 {c.proposed.compensatory}／榮 {c.proposed.honor}／欠 {c.proposed.advanceDebt}</span>
                  <Badge tone={c.status === 'CONFIRMED' ? 'green' : 'red'}>{c.status === 'CONFIRMED' ? '已確認結轉' : '已退回'}</Badge>
                </li>
              ))}
            </ul>
            {done.length > 50 && <p className="mt-2 text-center text-xs text-stone-500">顯示最新 50 筆，共 {done.length} 筆</p>}
          </>
        )}
      </Card>
    </>
  );
}
