import { useEffect, useMemo, useState } from 'react';
import { CheckCheck, CornerUpLeft, Link2, RefreshCw, Unlink, UserMinus, UserPlus } from 'lucide-react';
import { db } from '../../config/firebase';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { usePersonnelList } from '../../hooks/useLedger';
import { loadRollcallRoster } from '../../services/rollcallRosterSource';
import { dutyConfirmRollcallLinks, useRollcallLinks } from '../../services/rollcallLinkService';
import { addToRollcall, removeFromRollcall } from '../../services/rollcallRosterWriter';
import type { Personnel } from '../../types/models';
import type { RollcallRosterEntry } from '../../utils/rollcallMapping';
import { similarName } from '../../utils/rollcallAutoJoin';
import { splitDisplayName } from '../../utils/rollcallMaster';
import { matchRollcallRoster, type RosterMatchRow, type RosterMatchStatus } from '../../utils/rollcallRosterMatcher';
import { Button, Card, Notice, Sheet } from '../ui';
import RollcallStatusBoard, { RollcallLegend } from './RollcallStatusBoard';

/**
 * 值星看板「點名簿對應」（值星官、值星班長、假參、連長皆可直接對上、改配對、解除對應，免經審核）：
 * - 有「建議對上」時直接顯示一鍵全部對上與每人「對上」大按鈕；
 * - 「同名／階級不同」直接下拉選定對上；
 * - 點「已對上」格子可解除對應。
 * - 點名簿名冊只能從這裡新增、移除：存摺有而點名簿沒有的人按「加進點名簿」（要帶性別，限讀得到人員主檔的 staff）；
 *   沒有存摺又已離開本連的人，點白色格子移除。
 */
export default function DutyRollcallLinkCard({ actorUid, canConfirm, staff }: { actorUid: string; canConfirm: boolean; staff: boolean }) {
  const roster = usePublicRoster(true);
  const links = useRollcallLinks(true);
  const master = usePersonnelList(staff);
  const [rc, setRc] = useState<RollcallRosterEntry[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<RosterMatchStatus | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [manualPick, setManualPick] = useState<Record<string, string>>({});
  const [unlinkTarget, setUnlinkTarget] = useState<RosterMatchRow | null>(null);
  const [removeTarget, setRemoveTarget] = useState<RosterMatchRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red' | 'amber'; text: string } | null>(null);
  const load = () => { setErr(null); setRc(null); loadRollcallRoster().then(setRc, (e: Error) => setErr(e.message)); };
  useEffect(load, []);

  const people = useMemo(() => roster.data.map((r) => {
    const [rank, ...rest] = r.personDisplayName.split(' ');
    const prof = { name: rest.length ? rest.join(' ') : r.personDisplayName, rank: rest.length ? rank : '' };
    return { personId: r.personId, rollcallPersonId: links.map.get(r.personId) ?? null, employmentStatus: r.employmentStatus, submittedProfile: prof, approvedProfile: null } as unknown as Personnel;
  }), [roster.data, links.map]);
  const nameOf = (pid: string) => roster.data.find((r) => r.personId === pid)?.personDisplayName ?? pid;
  const result = useMemo(() => (rc && links.loaded ? matchRollcallRoster(people, rc) : null), [people, rc, links.loaded]);

  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const proposed = result?.rows.filter((r) => r.status === 'PROPOSED') ?? [];
  const needsReview = result?.rows.filter((r) => r.status === 'NEEDS_REVIEW') ?? [];

  const runLink = async (pairs: { personId: string; rollcallPersonId: string | null; label: string }[], verb = '對上') => {
    setBusy(true); setMsg(null);
    const res = await dutyConfirmRollcallLinks(db, pairs, actorUid);
    setPicked(new Set()); setBusy(false);
    if (res.failed.length) {
      setMsg({ tone: res.ok.length ? 'amber' : 'red', text: `已${verb} ${res.ok.length} 人；失敗：${res.errors.join('、')}` });
    } else {
      setMsg({ tone: 'green', text: `已${verb} ${res.ok.length} 人：${res.ok.join('、')}。` });
    }
  };

  // 主檔已有點名簿 ID、只是鏡像還沒同步的人不能列進來，否則會在點名簿多出一個人
  const linkedInMaster = new Set(master.data.filter((p) => p.rollcallPersonId).map((p) => p.personId));
  const missing = (result?.walletOnly ?? []).filter((id) => !links.map.get(id) && !linkedInMaster.has(id)).flatMap((id) => roster.data.filter((r) => r.personId === id));
  const similarOf = (display: string) => {
    const who = splitDisplayName(display);
    const hit = who && result?.rows.find((r) => r.status === 'TO_CREATE' && similarName(r.roster.name, who.name));
    return hit ? `${hit.roster.rank} ${hit.roster.name}` : null;
  };
  const add = async (personId: string) => {
    const p = master.data.find((x) => x.personId === personId)?.approvedProfile;
    if (!p || linkedInMaster.has(personId)) return;
    setBusy(true); setMsg(null);
    try {
      const rollcallPersonId = await addToRollcall(personId, p);
      await runLink([{ personId, rollcallPersonId, label: `${p.rank} ${p.name}` }], '加進點名簿並對上');
      load();
    } catch (e) { setMsg({ tone: 'red', text: `沒有加進點名簿：${(e as Error).message}` }); } finally { setBusy(false); }
  };
  const remove = async (t: RosterMatchRow) => {
    setRemoveTarget(null); setBusy(true); setMsg(null);
    try {
      await removeFromRollcall(t.roster.id);
      setMsg({ tone: 'green', text: `已從點名簿移除 ${t.roster.rank} ${t.roster.name}。` });
      load();
    } catch (e) { setMsg({ tone: 'red', text: `沒有移除：${(e as Error).message}` }); } finally { setBusy(false); }
  };

  return (
    <Card title={<span className="flex items-center gap-1.5"><Link2 size={18} />點名簿對應（免審核・直接對上）</span>}
      right={<Button variant="secondary" onClick={load} aria-label="重新讀取點名簿"><RefreshCw size={16} /></Button>}>
      {err ? <Notice tone="red" title="讀不到點名簿名冊">{err}</Notice> : !result ? <Notice tone="blue">讀取點名簿名冊中…</Notice> : (
        <div className="space-y-3" data-testid="duty-rollcall-card">
          <BackToRollcall />
          <RollcallLegend counts={result.counts} filter={filter} onFilter={setFilter} />

          {canConfirm && proposed.length > 0 && (
            <div className="space-y-2 rounded-2xl bg-yellow-50 p-3 ring-2 ring-yellow-400" data-testid="duty-rollcall-proposed-box">
              <div className="text-sm font-black text-yellow-950">🟡 建議對上 {proposed.length} 人（直接點按鈕即可完成，免審核）</div>
              <Button className="w-full" data-testid="duty-rollcall-confirm-all" disabled={busy}
                onClick={() => runLink(proposed.map((r) => ({ personId: r.personId!, rollcallPersonId: r.roster.id, label: `${r.roster.rank} ${r.roster.name}` })))}>
                <CheckCheck size={18} />一鍵對上全部 {proposed.length} 人
              </Button>
              <ul className="space-y-1.5">
                {proposed.map((r) => (
                  <li key={r.roster.id} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-yellow-300">
                    <span className="min-w-0">
                      <b className="text-stone-900">{r.roster.rank} {r.roster.name}</b>
                      <span className="block text-xs text-stone-600">{r.roster.squad || '未分組'} → 存摺：{nameOf(r.personId!)}</span>
                    </span>
                    <Button disabled={busy} data-testid={`duty-rollcall-one-${r.roster.id}`}
                      onClick={() => runLink([{ personId: r.personId!, rollcallPersonId: r.roster.id, label: `${r.roster.rank} ${r.roster.name}` }])}>
                      對上
                    </Button>
                  </li>
                ))}
              </ul>
              {picked.size > 0 && (
                <Button variant="secondary" className="w-full" data-testid="duty-rollcall-confirm" disabled={busy}
                  onClick={() => runLink(proposed.filter((r) => picked.has(r.roster.id)).map((r) => ({ personId: r.personId!, rollcallPersonId: r.roster.id, label: `${r.roster.rank} ${r.roster.name}` })))}>
                  對上已勾選的 {picked.size} 人
                </Button>
              )}
            </div>
          )}

          {canConfirm && needsReview.length > 0 && (
            <div className="space-y-2 rounded-2xl bg-orange-50 p-3 ring-2 ring-orange-300" data-testid="duty-rollcall-review-box">
              <div className="text-sm font-black text-orange-950">🟠 同名或階級不同（{needsReview.length} 人，可直接選好對上）</div>
              <ul className="space-y-2">
                {needsReview.map((r) => (
                  <li key={r.roster.id} className="space-y-1.5 rounded-xl bg-white p-2.5 text-sm ring-1 ring-orange-200">
                    <div className="font-bold text-stone-900">{r.roster.rank} {r.roster.name}（{r.roster.squad || '未分組'}）</div>
                    {r.note && <div className="text-xs text-orange-800">{r.note}</div>}
                    {r.candidates.length > 0 && (
                      <div className="flex gap-2">
                        <select className="min-h-[44px] flex-1 rounded-xl border border-stone-300 bg-white px-2 text-sm"
                          aria-label={`${r.roster.name} 對應存摺人員`} value={manualPick[r.roster.id] ?? ''}
                          onChange={(e) => setManualPick({ ...manualPick, [r.roster.id]: e.target.value })}>
                          <option value="">選擇存摺人員…</option>
                          {r.candidates.map((pid) => <option key={pid} value={pid}>{nameOf(pid)}</option>)}
                        </select>
                        <Button disabled={busy || !manualPick[r.roster.id]}
                          onClick={() => runLink([{ personId: manualPick[r.roster.id], rollcallPersonId: r.roster.id, label: `${r.roster.rank} ${r.roster.name}` }])}>
                          對上
                        </Button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {canConfirm && missing.length > 0 && (
            <div className="space-y-2 rounded-2xl bg-sky-50 p-3 ring-2 ring-sky-300" data-testid="duty-rollcall-missing-box">
              <div className="text-sm font-black text-sky-950">存摺有、點名簿沒有（{missing.length} 人）</div>
              <p className="text-xs font-semibold text-stone-700">新人核定後，連長或假參開著 App 時會自動加入，不用按。姓名和點名簿某人很像、或手動解除過對應的，才要你確認。</p>
              <ul className="space-y-1.5">
                {missing.map((r) => (
                  <li key={r.personId} className="flex items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 text-sm ring-1 ring-sky-200">
                    <span className="min-w-0"><b className="text-stone-900">{r.personDisplayName}</b><span className="block text-xs text-stone-600">{r.department}</span>
                      {similarOf(r.personDisplayName) && <span className="block text-xs font-bold text-orange-800">點名簿有相近的「{similarOf(r.personDisplayName)}」。同一人請改存摺姓名，不同人才按加入</span>}</span>
                    {!r.isApproved ? <span className="text-xs font-bold text-stone-600">等連長核定後再加</span>
                      : staff ? <Button disabled={busy || master.loading} data-testid={`duty-rollcall-add-${r.personId}`} onClick={() => add(r.personId)}><UserPlus size={16} />加進點名簿</Button>
                        : <span className="text-xs font-bold text-stone-600">請假參或連長加入</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <RollcallStatusBoard rows={result.rows} picked={picked} onToggle={canConfirm ? toggle : undefined}
            onTapMatched={canConfirm ? setUnlinkTarget : undefined} onTapUnknown={canConfirm ? setRemoveTarget : undefined} filter={filter} />
          <p className="text-[11px] text-stone-500">
            值星官、值星班長、假參、連長皆可直接對上、改配對或解除對應（免審核）；點 🟢 已對上格子可解除對應。剛對上的人，已核定的休假會在連長打開休假存摺時自動補帶到點名簿（連長也可在「連長設定 → 點名簿對應」按補推）。
          </p>
        </div>
      )}
      <Sheet open={removeTarget !== null} title="從點名簿移除" onClose={() => setRemoveTarget(null)}>
        {removeTarget && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">「{removeTarget.roster.rank} {removeTarget.roster.name}」還沒有休假存摺。只有已經離開本連的人才移除；移除後點名簿現員會少 1 人，以前的點名紀錄會保留。</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setRemoveTarget(null)}>取消</Button>
              <Button variant="danger" disabled={busy} data-testid="duty-rollcall-remove" onClick={() => remove(removeTarget)}><UserMinus size={16} />移除</Button>
            </div>
          </div>
        )}
      </Sheet>
      <Sheet open={unlinkTarget !== null} title="解除點名簿對應" onClose={() => setUnlinkTarget(null)}>
        {unlinkTarget && (
          <div className="space-y-3">
            <p className="text-sm font-bold text-stone-800">確定解除「{unlinkTarget.roster.rank} {unlinkTarget.roster.name}」的點名簿對應嗎？解除後該員休假不再自動帶到點名簿，可隨時重新對上。</p>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="secondary" onClick={() => setUnlinkTarget(null)}>取消</Button>
              <Button variant="danger" disabled={busy} onClick={async () => {
                const t = unlinkTarget; setUnlinkTarget(null);
                await runLink([{ personId: t.personId!, rollcallPersonId: null, label: `${t.roster.rank} ${t.roster.name}` }], '解除');
              }}><Unlink size={16} />解除對應</Button>
            </div>
          </div>
        )}
      </Sheet>
    </Card>
  );
}

/** 點名簿 App 回報頁網址（從點名簿點連結過來的，對完可一鍵回去） */
export const ROLLCALL_APP_URL: string = import.meta.env?.VITE_ROLLCALL_APP_URL || '/';

function BackToRollcall() {
  const back = () => {
    // 由點名簿另開分頁過來：直接關掉這頁回點名簿；否則轉到點名簿
    if (window.opener) { window.close(); return; }
    window.location.href = ROLLCALL_APP_URL;
  };
  return (
    <div className="rounded-2xl bg-sky-50 p-3 ring-2 ring-sky-300" data-testid="duty-rollcall-guide">
      <ol className="mb-2 space-y-0.5 text-sm font-bold text-sky-950">
        <li>① 下面「🟡 建議對上」按「一鍵對上」</li>
        <li>② 「🟠 同名／階級不同」選好人按「對上」</li>
        <li>③ 對完按下面藍色按鈕回點名簿，休假會自動帶入</li>
      </ol>
      <button type="button" onClick={back} data-testid="duty-rollcall-back"
        className="tap flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-sky-700 text-base font-black text-white shadow">
        <CornerUpLeft size={20} />對完了，回點名簿回報
      </button>
    </div>
  );
}
