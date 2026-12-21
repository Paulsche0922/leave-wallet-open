import { useEffect, useMemo, useState } from 'react';
import { Download, RefreshCw, Send } from 'lucide-react';
import { db } from '../../config/firebase';
import { personName } from '../../hooks/useLedger';
import { backfillRollcallSync } from '../../services/rollcallBackfillService';
import { loadRollcallRoster } from '../../services/rollcallRosterSource';
import { setRollcallPersonId } from '../../services/personnelService';
import type { Personnel } from '../../types/models';
import type { RollcallRosterEntry } from '../../utils/rollcallMapping';
import { matchRollcallRoster, toCreateCsv, type RosterMatchRow, type RosterMatchStatus } from '../../utils/rollcallRosterMatcher';
import { nowIsoTaipei } from '../../utils/taipeiTime';
import { Button, Card, Notice } from '../ui';
import { reconcileRollcallLinks, useRollcallLinks } from '../../services/rollcallLinkService';
import RollcallStatusBoard, { RollcallLegend } from '../rollcall/RollcallStatusBoard';

/**
 * 點名簿名冊對齊：讀點名簿在職名冊（唯讀），以點名簿人員 ID 固定對應休假存摺人員。
 * 只寫入存摺人員的 rollcallPersonId；不新增重複人員、不覆蓋已核定身分或假別餘額；同名難判者不動。
 */
export default function RollcallAlignPanel({ personnel, actorUid, canEdit, canBackfill }: {
  personnel: readonly Personnel[]; actorUid: string; canEdit: boolean; canBackfill: boolean;
}) {
  const [roster, setRoster] = useState<RollcallRosterEntry[] | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [pick, setPick] = useState<Record<string, string>>({});
  const load = () => {
    setLoadErr(null); setRoster(null);
    loadRollcallRoster().then(setRoster, (e: Error) => setLoadErr(e.message));
  };
  useEffect(load, []);
  const links = useRollcallLinks(canEdit);
  const [filter, setFilter] = useState<RosterMatchStatus | null>(null);
  // 自動把值星看的對應鏡像補齊到與主檔一致（只寫有差異的，靜默執行）
  useEffect(() => {
    if (!canEdit || !links.loaded || personnel.length === 0) return;
    reconcileRollcallLinks(db, personnel, links.map, actorUid).catch(() => undefined);
  }, [canEdit, links.loaded, links.map, personnel, actorUid]);
  const result = useMemo(() => (roster ? matchRollcallRoster(personnel, roster) : null), [personnel, roster]);
  const nameOf = (pid: string) => personName(personnel.find((p) => p.personId === pid));

  const link = async (pairs: { personId: string; rollcallPersonId: string }[]) => {
    setBusy(true); setMsg(null);
    try {
      for (const p of pairs) await setRollcallPersonId(db, p.personId, p.rollcallPersonId, actorUid);
      setMsg({ tone: 'green', text: `已對上 ${pairs.length} 人（只記錄點名簿人員 ID，未改動身分資料與假別餘額）。對完後請按「補推已核定休假」。` });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const unlink = async (personId: string) => {
    setBusy(true); setMsg(null);
    try { await setRollcallPersonId(db, personId, null, actorUid); setMsg({ tone: 'green', text: `已解除 ${nameOf(personId)} 的點名簿對應` }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const backfill = async () => {
    setBusy(true); setMsg(null);
    try {
      const n = await backfillRollcallSync(db, personnel, nowIsoTaipei());
      setMsg({ tone: 'green', text: n ? `已補推 ${n} 筆已核定且未結束的休假到點名簿。` : '沒有需要補推的休假（都已同步或已結束）。' });
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const downloadCsv = (rows: RosterMatchRow[]) => {
    const url = URL.createObjectURL(new Blob([toCreateCsv(rows)], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = '點名簿待新增人員.csv'; a.click();
    URL.revokeObjectURL(url);
  };

  if (loadErr) return <Notice tone="red" title="讀不到點名簿名冊">{loadErr}<div className="mt-2"><Button variant="secondary" onClick={load}>重新讀取</Button></div></Notice>;
  if (!result) return <Notice tone="blue">讀取點名簿名冊中…</Notice>;
  const by = (s: RosterMatchRow['status']) => result.rows.filter((r) => r.status === s);
  const proposed = by('PROPOSED');
  const rowLabel = (r: RosterMatchRow) => `${r.roster.rank} ${r.roster.name}（${r.roster.squad || '未分組'}）`;

  return (
    <Card title="點名簿名冊對齊" right={<Button variant="secondary" onClick={load} aria-label="重新讀取點名簿名冊"><RefreshCw size={16} /></Button>}>
      <div data-testid="align-counts"><RollcallLegend counts={result.counts} filter={filter} onFilter={setFilter} /></div>
      <div className="mt-3"><RollcallStatusBoard rows={result.rows} picked={new Set()} filter={filter} /></div>
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}

      {result.duplicateLinks.length > 0 && (
        <Section title="⚠️ 重複對應（同一位點名簿人員被多人選走）">
          {result.duplicateLinks.map((d) => {
            const rc = roster?.find((r) => r.id === d.rollcallPersonId);
            return (
              <div key={d.rollcallPersonId} className="rounded-xl bg-red-50 p-2.5 text-sm ring-1 ring-red-200">
                <div className="font-bold text-red-900">點名簿：{rc ? `${rc.rank} ${rc.name}（${rc.squad || '未分組'}）` : d.rollcallPersonId}</div>
                {d.personIds.map((pid) => (
                  <Row key={pid} left={`存摺：${nameOf(pid)}`} right={canEdit && <Button variant="secondary" disabled={busy} onClick={() => unlink(pid)}>解除對應</Button>} />
                ))}
              </div>
            );
          })}
        </Section>
      )}

      {proposed.length > 0 && (
        <Section title={`建議對上（姓名＋階級唯一相符）${proposed.length} 人`}>
          {canEdit && <Button disabled={busy} onClick={() => link(proposed.map((r) => ({ personId: r.personId!, rollcallPersonId: r.roster.id })))} data-testid="align-confirm-all">全部確認對上</Button>}
          {proposed.map((r) => (
            <Row key={r.roster.id} left={rowLabel(r)} right={<>
              <span className="text-xs text-stone-500">→ 存摺：{nameOf(r.personId!)}</span>
              {canEdit && <Button variant="secondary" disabled={busy} onClick={() => link([{ personId: r.personId!, rollcallPersonId: r.roster.id }])}>對上</Button>}
            </>} />
          ))}
        </Section>
      )}

      {by('NEEDS_REVIEW').length > 0 && (
        <Section title="待人工確認（不會自動對上）">
          {by('NEEDS_REVIEW').map((r) => (
            <Row key={r.roster.id} left={<>{rowLabel(r)}<div className="text-xs text-amber-700">{r.note}</div></>} right={canEdit && r.candidates.length > 0 ? <>
              <select className="min-h-[44px] rounded-lg border border-stone-300 px-2 text-sm" aria-label={`${r.roster.name} 對應存摺人員`} value={pick[r.roster.id] ?? ''} onChange={(e) => setPick({ ...pick, [r.roster.id]: e.target.value })}>
                <option value="">選擇存摺人員</option>
                {r.candidates.map((pid) => <option key={pid} value={pid}>{nameOf(pid)}</option>)}
              </select>
              <Button variant="secondary" disabled={busy || !pick[r.roster.id]} onClick={() => link([{ personId: pick[r.roster.id], rollcallPersonId: r.roster.id }])}>對上</Button>
            </> : null} />
          ))}
        </Section>
      )}

      {by('TO_CREATE').length > 0 && (
        <Section title={`待新增（休假存摺沒有此人）${by('TO_CREATE').length} 人`}>
          <p className="text-xs text-stone-600">建議直接把邀請碼發給這些弟兄：開通時輸入姓名就會對到點名簿，其餘資料本人自己補，送出後由你核定。若要由你代建，可下載表格補上手機等欄位後到「人事 → 匯入／補登」上傳；手機留白的列會自動當作「本人開通」，不會報錯。</p>
          {canEdit && <Button variant="secondary" onClick={() => downloadCsv(result.rows)}><Download size={16} />下載待新增表格</Button>}
        </Section>
      )}

      {(result.staleLinks.length > 0 || result.walletOnly.length > 0) && (
        <Section title="其他">
          {result.staleLinks.map((s) => <p key={s.personId} className="text-sm text-red-700">✗ {nameOf(s.personId)}：記錄的點名簿 ID 在點名簿在職名冊找不到（可能已停用），其休假不會帶到點名簿。</p>)}
          {result.walletOnly.length > 0 && <p className="text-sm text-stone-600">存摺有、點名簿沒有同名者：{result.walletOnly.map(nameOf).join('、')}</p>}
        </Section>
      )}

      {canBackfill && (
        <div className="mt-4 rounded-xl bg-stone-50 p-3">
          <p className="text-xs text-stone-600">剛對上的人，之前已核定的休假不會自己出現在點名簿。按下補推：只送已核定、尚未結束的休假（點名簿人員 ID＋起訖時間），不含假別、事由與電話。</p>
          <Button className="mt-2" disabled={busy} onClick={backfill} data-testid="rollcall-backfill"><Send size={16} />補推已核定休假到點名簿</Button>
        </div>
      )}
    </Card>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="mt-4 space-y-2"><h3 className="text-sm font-bold">{title}</h3>{children}</div>;
}
function Row({ left, right }: { left: React.ReactNode; right: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-2 text-sm"><div>{left}</div><div className="flex items-center gap-2">{right}</div></div>;
}
