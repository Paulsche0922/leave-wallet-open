import { useRef, useState } from 'react';
import { Ban, Check, Plus, ShieldAlert, Trash2, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import {
  decideDutyNightOutRequests, requestDutyNightOutBans, saveDutyNightOutBans,
  useDateDutyNightOutBans, useDutyBansFrom, withdrawDutyNightOutRequest,
} from '../../services/nightOutPolicyService';
import { submitNightOutDay, useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import type { PublicRosterEntry, YMD } from '../../types/models';
import {
  DUTY_NIGHTOUT_REASON_PRESETS, type DutyNightOutBan, type DutyNightOutSetterLabel,
} from '../../utils/nightOutEligibilityEngine';
import { banRun, dateList, rangeLabel } from '../../utils/dutyRange';
import DutyBanPeriodPicker from './DutyBanPeriodPicker';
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
 * - 不同勤務分組：選勤務 → 點人 → 「存這一組」，可重複多組後一次送出（每人各記自己的勤務）。
 * - 連長：可直接設定／解除，或直接核准／退回待審申請；核定後同步通知使用者、假參與值星。
 */
export default function DutyNightOutBanSection({
  focusDate, bans, inCampCandidates, canManage, setterLabel, setterName, actorUid,
}: DutyNightOutBanSectionProps) {
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [dutyReason, setDutyReason] = useState<string>(DUTY_NIGHTOUT_REASON_PRESETS[0]);
  const [saved, setSaved] = useState<{ date: YMD; groups: { reason: string; until: YMD; ids: string[] }[] }>({ date: focusDate, groups: [] });
  const [busy, setBusy] = useState(false);
  // 解除要點兩下：第一下先記住是誰（格子變紅），同一格再點一下才解除
  const [armed, setArmed] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const isCmd = setterLabel === '連長';
  const [period, setPeriod] = useState<{ date: YMD; until: YMD }>({ date: focusDate, until: focusDate });
  const until = period.date === focusDate ? period.until : focusDate;
  // 解除多天的管制：整段一起（預設）或只解除這一天
  const [oneDayOnly, setOneDayOnly] = useState(false);
  const future = useDutyBansFrom(focusDate, canManage);
  const runOf = (pid: string) => banRun(future, pid, focusDate);
  const stepOne = useRef<HTMLDivElement>(null);
  // 值星看板底下有分頁列，固定按鈕要疊在它上面
  const stickyBottom = window.location.hash.includes('duty') ? 'bottom-[calc(6rem+env(safe-area-inset-bottom))]' : 'bottom-[max(0.5rem,env(safe-area-inset-bottom))]';
  const { pendingRequests, allByPersonId } = useDateDutyNightOutBans(focusDate, true);
  const { approval: dayApproval } = useNightOutDayApproval(focusDate, canManage);

  const pendingNewBans = pendingRequests.filter((r) => !r.active && r.pendingAction === 'BAN');
  const blockedPickIds = new Set([...bans.map((b) => b.personId), ...pendingNewBans.map((b) => b.personId)]);
  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const rowOf = (p: PublicRosterEntry) => ({ personId: p.personId, personDisplayName: p.personDisplayName, department: p.department });

  // 已存的組：換日期就作廢；期間已被別人禁止／呈報的人自動拿掉
  const groups = (saved.date === focusDate ? saved.groups : [])
    .map((g) => ({ ...g, ids: g.ids.filter((id) => !blockedPickIds.has(id)) }))
    .filter((g) => g.ids.length > 0);
  const savedIds = new Set(groups.flatMap((g) => g.ids));
  const pickedIds = [...picked].filter((id) => !blockedPickIds.has(id) && !savedIds.has(id));
  const reasonOk = dutyReason.trim().length >= 2;
  const withCurrent = () => {
    const reason = dutyReason.trim();
    if (pickedIds.length === 0) return groups;
    const same = (g: { reason: string; until: YMD }) => g.reason === reason && g.until === until;
    return groups.some(same)
      ? groups.map((g) => (same(g) ? { ...g, ids: [...g.ids, ...pickedIds] } : g))
      : [...groups, { reason, until, ids: pickedIds }];
  };
  const sending = reasonOk ? withCurrent() : groups;
  const sendingCount = sending.reduce((n, g) => n + g.ids.length, 0);
  const peopleOf = (ids: readonly string[]) => inCampCandidates.filter((c) => ids.includes(c.person.personId)).map((c) => rowOf(c.person));
  const namesOf = (ids: readonly string[]) => peopleOf(ids).map((p) => p.personDisplayName).join('、');

  const saveGroup = () => {
    setSaved({ date: focusDate, groups: withCurrent() });
    setPicked(new Set());
    setMsg(null);
    // 回到最上面：看得到剛存的組，接著選下一個勤務
    window.requestAnimationFrame(() => stepOne.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const run = async (fn: () => Promise<string>) => {
    setMsg(null); setBusy(true);
    try { setMsg({ tone: 'green', text: await fn() }); }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };

  const send = async (people: { personId: string; personDisplayName: string; department: string; dates?: YMD[] }[], active: boolean, reason: string) => {
    if (isCmd) {
      await saveDutyNightOutBans(db, { date: focusDate, active, dutyReason: reason, setterLabel, setterName, actorUid, people });
    } else {
      await requestDutyNightOutBans(db, {
        date: focusDate, action: active ? 'BAN' : 'RELEASE', reason, setterLabel, setterName, actorUid, people, existingByPerson: new Map([...allByPersonId, ...future.map((b) => [b.banId, b] as const)]),
      });
    }
  };
  const reportDay = async () => {
    if (isCmd) return;
    try {
      await submitNightOutDay(db, { date: focusDate, current: dayApproval, setterLabel, setterName, banCount: bans.length, actorUid });
    } catch { /* 申請本身已寫入，頁首也會直接顯示待核定 */ }
  };

  const release = (people: { personId: string; personDisplayName: string; department: string }[]) => run(async () => {
    const names = people.map((p) => p.personDisplayName).join('、');
    await send(people.map((p) => {
      const run_ = runOf(p.personId);
      return !oneDayOnly && run_.length > 1 ? { ...p, dates: run_ } : p;
    }), false, '');
    await reportDay();
    return isCmd
      ? `已解除 ${names} 的當日勤務禁止（已通知本人、假參、值星）`
      : `已呈報解除 ${names} 的勤務管制，待連長核定後生效（核定前仍管制中）`;
  });

  const submitAll = () => run(async () => {
    const summary = sending.map((g) => `「${g.reason}」${g.ids.length} 人${g.until > focusDate ? ` ${rangeLabel(dateList(focusDate, g.until))}` : ''}`).join('、');
    for (let i = 0; i < sending.length; i += 1) {
      // 送到一半失敗時，還沒送的組要留著可以重送
      setSaved({ date: focusDate, groups: sending.slice(i) });
      setPicked(new Set());
      const g = sending[i];
      const days = dateList(focusDate, g.until);
      // 期間內某天已經有禁止或待核定的，保留原本那筆
      const people = days.length === 1 ? peopleOf(g.ids) : peopleOf(g.ids)
        .map((p) => ({ ...p, dates: days.filter((d) => !future.some((b) => b.personId === p.personId && b.date === d && (b.active || b.pendingAction))) }))
        .filter((p) => p.dates.length > 0);
      await send(people, true, g.reason);
    }
    setSaved({ date: focusDate, groups: [] });
    await reportDay();
    return isCmd
      ? `已設定禁止外散／外宿：${summary}（已通知本人、假參、值星）`
      : `已呈報禁止外散／外宿：${summary}，待連長核定後生效`;
  });

  const decide = (items: readonly DutyNightOutBan[], approve: boolean) => run(async () => {
    await decideDutyNightOutRequests(db, { items, approve, actorUid, commanderName: setterName || '連長' });
    return approve ? `已核定 ${items.length} 件外散宿管制申請（已通知本人、假參、值星）` : `已退回 ${items.length} 件外散宿管制申請（已通知本人、假參、值星）`;
  });

  const releasable = bans.filter((b) => b.pendingAction !== 'RELEASE');
  const releasePending = bans.filter((b) => b.pendingAction === 'RELEASE');
  const banRow = (b: DutyNightOutBan) => ({ personId: b.personId, personDisplayName: b.personDisplayName, department: b.department });
  const banOf = new Map(bans.map((b) => [b.personId, b]));
  const byReason = new Map<string, string[]>();
  for (const b of bans) byReason.set(b.dutyReason, [...(byReason.get(b.dutyReason) ?? []), b.personDisplayName.replace(/^\S+ /, '')]);

  const tap = (pid: string) => {
    const b = banOf.get(pid);
    if (!b) { setArmed(null); setMsg(null); toggle(pid); return; }
    if (armed !== pid) { setArmed(pid); setMsg(null); return; }
    setArmed(null);
    if (b.pendingAction === 'RELEASE') {
      void run(async () => { await withdrawDutyNightOutRequest(db, b, actorUid); return `已撤回解除 ${b.personDisplayName} 的申請`; });
    } else void release([banRow(b)]);
  };
  // 已禁止但不在「今天在營」名單上的人也要有格子，才解除得了
  const inCampIds = new Set(inCampCandidates.map((c) => c.person.personId));
  const tileSource = [
    ...inCampCandidates.map((c) => rowOf(c.person)),
    ...bans.filter((b) => !inCampIds.has(b.personId)).map(banRow),
  ];
  const tiles = tileSource.map((p) => {
    const base = { id: p.personId, dept: p.department, ...splitName(p.personDisplayName) };
    const b = banOf.get(p.personId);
    if (b) {
      const isArmed = armed === p.personId;
      const mineRelease = b.pendingAction === 'RELEASE' && !isCmd && b.pendingByUid === actorUid;
      const waiting = b.pendingAction === 'RELEASE' && !mineRelease;
      return {
        ...base, locked: true, armed: isArmed, disabled: waiting || busy,
        tag: isArmed ? (mineRelease ? '再點撤回申請' : isCmd ? '再點一下解除' : '再點申請解除')
          : b.pendingAction === 'RELEASE' ? '解除待核定'
            : runOf(p.personId).length > 1 ? `${b.dutyReason}～${runOf(p.personId).at(-1)!.slice(5).replace('-', '/')}` : b.dutyReason,
      };
    }
    const pendingNew = pendingNewBans.some((x) => x.personId === p.personId);
    const isSaved = savedIds.has(p.personId);
    return { ...base, tag: pendingNew ? '待核定' : isSaved ? '已存' : undefined, disabled: pendingNew || isSaved };
  });

  return (
    <div className="space-y-3 rounded-xl bg-amber-50/70 p-3 text-xs ring-1 ring-amber-300" data-testid="duty-nightout-ban-section">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="flex items-center gap-1 text-sm font-black text-amber-950"><ShieldAlert size={16} className="text-amber-700" />今晚有勤務、不能外散宿的人</span>
        <Badge tone={bans.length > 0 ? 'amber' : 'stone'}>已禁止 {bans.length} 人{pendingRequests.length ? `・待核定 ${pendingRequests.length}` : ''}</Badge>
      </div>

      {bans.length > 0 && (
        <div className="space-y-1 rounded-xl bg-white px-3 py-2 ring-1 ring-amber-300" data-testid="duty-nightout-banned-list">
          {[...byReason].map(([reason, names]) => (
            <p key={reason} className="break-words text-sm font-semibold leading-snug text-stone-800">
              <b className="text-amber-900">🛡️ {reason} {names.length} 人：</b>{names.join('、')}
            </p>
          ))}
          {canManage && bans.some((b) => runOf(b.personId).length > 1) && (
            <div className="grid grid-cols-2 gap-1.5 pt-1" data-testid="duty-release-scope">
              {[[false, '解除時整段一起'], [true, '只解除這一天']].map(([v, label]) => (
                <button key={String(v)} type="button" aria-pressed={oneDayOnly === v} onClick={() => setOneDayOnly(v as boolean)}
                  className={`min-h-[44px] rounded-xl text-sm font-black ring-2 ${oneDayOnly === v ? 'bg-stone-800 text-white ring-stone-900' : 'bg-white text-stone-800 ring-stone-300'}`}>{label as string}</button>
              ))}
            </div>
          )}
          {canManage && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-xs font-black text-red-800">要解除：下面灰色格子點兩下</span>
              {releasable.length > 1 && (
                <button type="button" disabled={busy} data-testid="duty-ban-clear-all"
                  className="min-h-[44px] shrink-0 rounded-xl bg-red-50 px-3 text-sm font-black text-red-800 ring-2 ring-red-300"
                  onClick={() => release(releasable.map(banRow))}>
                  {isCmd ? '全部解除' : '全部申請解除'}
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {releasePending.length > 0 && (
        <ul className="space-y-1.5 rounded-xl bg-white/80 p-2.5 ring-1 ring-amber-400" data-testid="duty-nightout-pending-releases">
          {releasePending.map((b) => (
            <li key={b.banId} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 flex-1 text-sm font-semibold text-stone-800">
                ⏳ <b>{b.personDisplayName}</b> 申請解除（{b.pendingByLabel} {b.pendingByName}），核定前仍管制中
              </span>
              {canManage && isCmd && (
                <span className="flex shrink-0 gap-1">
                  <Button disabled={busy} onClick={() => decide([b], true)}><Check size={14} />核准</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => decide([b], false)}><Undo2 size={14} />退回</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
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
          <div ref={stepOne} className="scroll-mt-40" />
          {groups.length === 0 ? (
            <p className="rounded-xl bg-white p-2.5 text-sm font-bold leading-snug text-stone-700 ring-1 ring-amber-300">
              有兩種以上勤務：選勤務 → 點人 → 按「存這一組」，重複做完，最後一次送出。
            </p>
          ) : (
            <div className="space-y-1.5 rounded-xl bg-amber-100 p-2.5 ring-2 ring-amber-500" data-testid="duty-ban-groups">
              <div className="text-sm font-black text-amber-950">✅ 已存好 {groups.length} 組（還沒送出）。往下選下一個勤務，或按綠色按鈕送出。</div>
              <ul className="space-y-1.5">
              {groups.map((g) => (
                <li key={`${g.reason}|${g.until}`} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-2 ring-amber-400">
                  <span className="min-w-0 flex-1">
                    <span className="block text-base font-black text-amber-950">🛡️ {g.reason}・{g.ids.length} 人{g.until > focusDate && <span className="block text-sm">{rangeLabel(dateList(focusDate, g.until))}</span>}</span>
                    <span className="block text-sm font-bold text-stone-700">{namesOf(g.ids)}</span>
                  </span>
                  <button type="button" disabled={busy} aria-label={`刪除 ${g.reason} 這一組`}
                    onClick={() => setSaved({ date: focusDate, groups: groups.filter((x) => x !== g) })}
                    className="flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl bg-red-50 px-3 text-sm font-black text-red-800 ring-2 ring-red-300">
                    <Trash2 size={15} />刪掉
                  </button>
                </li>
              ))}
              </ul>
            </div>
          )}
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

          <DutyBanPeriodPicker from={focusDate} until={until} onChange={(v) => setPeriod({ date: focusDate, until: v })} />

          <div className="text-sm font-black text-stone-800">② 點做「{dutyReason.trim() || '未填勤務'}」的人（可複選，已選 {pickedIds.length} 人）</div>
          {tiles.length === 0 ? <Empty>今天沒有在營可選的人</Empty> : (
            <PersonTileGrid testId="duty-ban-picklist" testIdPrefix="duty-ban-person-" ariaPrefix="當日勤務禁止" checkedIds={picked} onToggle={tap} tiles={tiles} />
          )}

          <div className={sendingCount > 0 || msg ? `sticky z-20 space-y-1.5 rounded-2xl bg-white p-2 shadow-lg ring-2 ring-amber-500 ${stickyBottom}` : 'space-y-1.5'} data-testid="duty-ban-actions">
          {pickedIds.length > 0 && (
            <Button variant="secondary" className="min-h-[52px] w-full !whitespace-normal !bg-amber-100 text-sm font-black !text-amber-950 ring-2 !ring-amber-500" data-testid="duty-ban-save-group"
              disabled={busy || pickedIds.length === 0 || !reasonOk} onClick={saveGroup}>
              <Plus size={16} />③ 先存這 {pickedIds.length} 人，再選下一個勤務
            </Button>
          )}

          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <Button className="min-h-[52px] w-full !whitespace-normal text-sm" data-testid="duty-ban-submit"
            disabled={busy || sendingCount === 0 || (pickedIds.length > 0 && !reasonOk)} onClick={submitAll}>
            <Ban size={15} />
            {busy ? '處理中…' : isCmd
              ? `④ 全部設定禁止：${sending.length} 組、${sendingCount} 人`
              : `④ 全部送連長核定：${sending.length} 組、${sendingCount} 人`}
          </Button>
          </div>
          <p className="text-[11px] text-stone-500">
            操作人：{setterLabel} {setterName || '—'}。{isCmd ? '連長操作即時生效並通知本人、假參、值星。' : '設定與解除都必須經連長核定才會生效。'}
          </p>
        </div>
      )}
      {!canManage && msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
    </div>
  );
}
