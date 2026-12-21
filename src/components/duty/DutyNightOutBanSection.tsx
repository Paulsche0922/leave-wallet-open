import { useState } from 'react';
import { Ban, Check, ShieldAlert, Undo2, X } from 'lucide-react';
import { db } from '../../config/firebase';
import {
  decideDutyNightOutRequests, requestDutyNightOutBans, saveDutyNightOutBans,
  useDateDutyNightOutBans, withdrawDutyNightOutRequest,
} from '../../services/nightOutPolicyService';
import { submitNightOutDay, useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import type { PublicRosterEntry, YMD } from '../../types/models';
import {
  DUTY_NIGHTOUT_REASON_PRESETS, type DutyNightOutBan, type DutyNightOutSetterLabel,
} from '../../utils/nightOutEligibilityEngine';
import PersonTileGrid from '../people/PersonTileGrid';
import { Badge, Button, Empty, Input, Notice } from '../ui';

export interface DutyNightOutBanSectionProps {
  focusDate: YMD;
  bans: readonly DutyNightOutBan[];
  inCampCandidates: readonly { person: PublicRosterEntry; stayReason: string | null }[];
  canManage: boolean;
  setterLabel: DutyNightOutSetterLabel | null;
  setterName: string;
  actorUid: string;
}

const splitName = (s: string) => { const [a, ...b] = s.split(' '); return b.length ? { rank: a, name: b.join(' ') } : { rank: '', name: s }; };

/**
 * 值星看板「當日因勤務禁止外散／外宿」：
 * - 值星官／值星班長／假參：設定禁止或解除管制都須呈報連長核定，核定前不會變動生效狀態。
 * - 連長：可直接設定／解除，或直接核准／退回待審申請；核定後同步通知使用者、假參與值星。
 */
export default function DutyNightOutBanSection({
  focusDate, bans, inCampCandidates, canManage, setterLabel, setterName, actorUid,
}: DutyNightOutBanSectionProps) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dutyReason, setDutyReason] = useState<string>(DUTY_NIGHTOUT_REASON_PRESETS[0]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const isCmd = setterLabel === '連長';
  const { pendingRequests, allByPersonId } = useDateDutyNightOutBans(focusDate, true);
  const { approval: dayApproval } = useNightOutDayApproval(focusDate, canManage);

  const pendingNewBans = pendingRequests.filter((r) => !r.active && r.pendingAction === 'BAN');
  const blockedPickIds = new Set([...bans.map((b) => b.personId), ...pendingNewBans.map((b) => b.personId)]);
  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const rowOf = (p: PublicRosterEntry) => ({ personId: p.personId, personDisplayName: p.personDisplayName, department: p.department });

  const run = async (fn: () => Promise<string>, clearPick = false) => {
    setMsg(null); setBusy(true);
    try { setMsg({ tone: 'green', text: await fn() }); if (clearPick) setPicked(new Set()); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  const applyAction = (people: { personId: string; personDisplayName: string; department: string }[], active: boolean, reason: string) => run(async () => {
    const names = people.map((p) => p.personDisplayName).join('、');
    if (isCmd) {
      await saveDutyNightOutBans(db, { date: focusDate, active, dutyReason: reason, setterLabel, setterName, actorUid, people });
      return active
        ? `已設定 ${names} 因「${reason.trim()}」今晚禁止外散／外宿（已通知本人、假參、值星）`
        : `已解除 ${names} 的當日勤務禁止（已通知本人、假參、值星）`;
    }
    await requestDutyNightOutBans(db, {
      date: focusDate, action: active ? 'BAN' : 'RELEASE', reason, setterLabel, setterName, actorUid, people, existingByPerson: allByPersonId,
    });
    try {
      await submitNightOutDay(db, { date: focusDate, current: dayApproval, setterLabel, setterName, banCount: bans.length, actorUid });
    } catch { /* 申請本身已寫入，頁首也會直接顯示待核定 */ }
    return active
      ? `已呈報 ${names} 禁止外散／外宿（${reason.trim()}），待連長核定後生效`
      : `已呈報解除 ${names} 的勤務管制，待連長核定後生效（核定前仍管制中）`;
  }, active);

  const decide = (items: readonly DutyNightOutBan[], approve: boolean) => run(async () => {
    await decideDutyNightOutRequests(db, { items, approve, actorUid, commanderName: setterName || '連長' });
    return approve ? `已核定 ${items.length} 件外散宿管制申請（已通知本人、假參、值星）` : `已退回 ${items.length} 件外散宿管制申請（已通知本人、假參、值星）`;
  });

  const releasable = bans.filter((b) => b.pendingAction !== 'RELEASE');

  return (
    <div className="space-y-3 rounded-xl bg-amber-50/70 p-3 text-xs ring-1 ring-amber-300" data-testid="duty-nightout-ban-section">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="flex items-center gap-1 text-sm font-black text-amber-950"><ShieldAlert size={16} className="text-amber-700" />今晚有勤務、不能外散宿的人</span>
        <Badge tone={bans.length > 0 ? 'amber' : 'stone'}>已禁止 {bans.length} 人{pendingRequests.length ? `・待核定 ${pendingRequests.length}` : ''}</Badge>
      </div>

      {bans.length > 0 && (
        <div className="space-y-2" data-testid="duty-nightout-banned-list">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-black text-stone-800">已生效禁止（{bans.length} 人）</span>
            {canManage && releasable.length > 1 && (
              <button type="button" disabled={busy} data-testid="duty-ban-clear-all"
                className="min-h-[44px] rounded-xl bg-red-50 px-3 text-sm font-black text-red-800 ring-2 ring-red-300"
                onClick={() => applyAction(releasable.map((b) => ({ personId: b.personId, personDisplayName: b.personDisplayName, department: b.department })), false, '')}>
                {isCmd ? '全部解除' : '全部申請解除（呈連長）'}
              </button>
            )}
          </div>
          <ul className="space-y-1.5">
            {bans.map((b) => {
              const relPending = b.pendingAction === 'RELEASE';
              return (
                <li key={b.banId} data-testid={`duty-banned-row-${b.personId}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-amber-300">
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-black text-stone-900">{b.personDisplayName}</span>
                    <span className="block text-xs font-semibold text-amber-900">🛡️ {b.dutyReason}｜{b.setByRoleLabel}{b.setByName ? ` ${b.setByName}` : ''} 設定</span>
                    {relPending && (
                      <span className="mt-1 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-black text-amber-950">
                        ⏳ {b.pendingByLabel} {b.pendingByName} 申請解除中（待連長核定，仍管制中）
                      </span>
                    )}
                  </span>
                  {canManage && relPending && isCmd && (
                    <span className="flex shrink-0 gap-1.5">
                      <Button disabled={busy} onClick={() => decide([b], true)}><Check size={15} />核准解除</Button>
                      <Button variant="secondary" disabled={busy} onClick={() => decide([b], false)}><Undo2 size={15} />退回</Button>
                    </span>
                  )}
                  {canManage && relPending && !isCmd && b.pendingByUid === actorUid && (
                    <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await withdrawDutyNightOutRequest(db, b, actorUid); return `已撤回解除 ${b.personDisplayName} 的申請`; })}>撤回申請</Button>
                  )}
                  {canManage && !relPending && (
                    <button type="button" disabled={busy} data-testid={`duty-ban-release-${b.personId}`} aria-label={`${isCmd ? '解除' : '申請解除'} ${b.personDisplayName}`}
                      onClick={() => applyAction([{ personId: b.personId, personDisplayName: b.personDisplayName, department: b.department }], false, '')}
                      className="flex min-h-[48px] shrink-0 items-center gap-1 rounded-xl bg-red-600 px-3.5 text-sm font-black text-white disabled:opacity-50">
                      <X size={16} />{isCmd ? '解除' : '申請解除（呈連長）'}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {pendingNewBans.length > 0 && (
        <div className="space-y-1.5 rounded-xl bg-white/80 p-2.5 ring-1 ring-amber-400" data-testid="duty-nightout-pending-bans">
          <div className="text-sm font-black text-amber-950">⏳ 待連長核定的禁止申請（{pendingNewBans.length} 人，尚未生效）</div>
          <ul className="space-y-1.5">
            {pendingNewBans.map((b) => (
              <li key={b.banId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-2">
                <span className="min-w-0 flex-1">
                  <b className="text-sm text-stone-900">{b.personDisplayName}</b>
                  <span className="block text-[11px] font-semibold text-amber-900">申請禁止：{b.pendingReason}｜{b.pendingByLabel} {b.pendingByName} 呈報</span>
                </span>
                {isCmd ? (
                  <span className="flex shrink-0 gap-1">
                    <Button disabled={busy} onClick={() => decide([b], true)}><Check size={14} />核准</Button>
                    <Button variant="secondary" disabled={busy} onClick={() => decide([b], false)}><Undo2 size={14} />退回</Button>
                  </span>
                ) : b.pendingByUid === actorUid && (
                  <Button variant="secondary" disabled={busy} onClick={() => run(async () => { await withdrawDutyNightOutRequest(db, b, actorUid); return `已撤回 ${b.personDisplayName} 的申請`; })}>撤回</Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {bans.length === 0 && pendingNewBans.length === 0 && (
        <p className="text-stone-600">{focusDate.slice(5).replace('-', '/')} 還沒有人因勤務被禁止；沒被禁止的人照身分別資格可外散宿。</p>
      )}

      {canManage && (
        <div className="space-y-2.5 border-t border-amber-200/80 pt-3" data-testid="duty-nightout-ban-form">
          <div className="text-sm font-black text-stone-800">① 選勤務</div>
          <div className="grid grid-cols-3 gap-1.5">
            {DUTY_NIGHTOUT_REASON_PRESETS.map((pr) => (
              <button key={pr} type="button" onClick={() => setDutyReason(pr)} aria-pressed={dutyReason === pr}
                className={`min-h-[44px] rounded-xl px-1 text-xs font-black ring-2 ${dutyReason === pr ? 'bg-amber-700 text-white ring-amber-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                {pr}
              </button>
            ))}
          </div>
          <Input aria-label="當日勤務禁止原因" value={dutyReason} onChange={(e) => setDutyReason(e.target.value)} placeholder="或自己輸入勤務，例：彈藥庫衛哨" />

          <div className="text-sm font-black text-stone-800">② 點有勤務的人（可複選，已選 {picked.size} 人）</div>
          {inCampCandidates.length === 0 ? <Empty>今天沒有在營可選的人</Empty> : (
            <PersonTileGrid testId="duty-ban-picklist" testIdPrefix="duty-ban-person-" ariaPrefix="當日勤務禁止" checkedIds={picked} onToggle={toggle}
              tiles={inCampCandidates.map(({ person }) => ({
                id: person.personId, dept: person.department, ...splitName(person.personDisplayName),
                tag: bans.some((b) => b.personId === person.personId) ? '已禁止'
                  : pendingNewBans.some((b) => b.personId === person.personId) ? '待核定' : undefined,
                disabled: blockedPickIds.has(person.personId),
              }))} />
          )}

          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <Button className="w-full" data-testid="duty-ban-submit" disabled={busy || picked.size === 0 || dutyReason.trim().length < 2}
            onClick={() => applyAction(inCampCandidates.filter((c) => picked.has(c.person.personId)).map((c) => rowOf(c.person)), true, dutyReason)}>
            <Ban size={15} />
            {busy ? '處理中…' : isCmd
              ? `③ 直接設定 ${picked.size} 人今晚禁止（${dutyReason.trim() || '未填勤務'}）`
              : `③ 送出 ${picked.size} 人禁止申請・呈連長核定（${dutyReason.trim() || '未填勤務'}）`}
          </Button>
          <p className="text-[11px] text-stone-500">
            操作人：{setterLabel} {setterName || '—'}。{isCmd ? '連長操作即時生效並通知本人、假參、值星。' : '設定與解除都必須經連長核定才會生效。'}
          </p>
        </div>
      )}
      {!canManage && msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </div>
  );
}
