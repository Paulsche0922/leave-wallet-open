import { useState } from 'react';
import { Check, CheckCheck, Send, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideDutyNightOutRequests, useDateDutyNightOutBans } from '../../services/nightOutPolicyService';
import { approveNightOutDay, submitNightOutDay, useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import type { YMD } from '../../types/models';
import type { DutyNightOutBan, DutyNightOutSetterLabel } from '../../utils/nightOutEligibilityEngine';
import { isRegularHolidayYmd } from '../../utils/nationalHolidays';
import { Button, Notice } from '../ui';

/**
 * 今晚外散宿名單與管制變更「呈報 → 連長核定」：
 * - 值星／假參設定或解除管制都須呈報連長核定才生效。
 * - 連長可逐筆核准／退回禁止與解除申請，或一鍵核定名單＋全部待審申請；核定後同步通知使用者、假參、值星。
 */
export default function NightOutDayApprovalCard({
  date, banCount: banCountProp, setterLabel, myName, myPersonId, actorUid, canApprove, hideWhenDone = false, showBanDetails = false, canDecideBanRequests = false,
}: {
  date: YMD; banCount?: number; setterLabel: DutyNightOutSetterLabel | null; myName: string; myPersonId?: string; actorUid: string;
  canApprove: boolean; hideWhenDone?: boolean; showBanDetails?: boolean; canDecideBanRequests?: boolean;
}) {
  const { approval, loading } = useNightOutDayApproval(date, true);
  const fetched = useDateDutyNightOutBans(date, banCountProp === undefined || showBanDetails || canDecideBanRequests);
  const banCount = banCountProp ?? fetched.bans.length;
  const pendingReqs = fetched.pendingRequests;
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const isHoliday = isRegularHolidayYmd(date);
  if (loading || (isHoliday && banCount === 0 && pendingReqs.length === 0 && !approval)) return null;
  const approved = approval?.status === 'APPROVED';
  const needsCmd = !approved || approval!.changedAfterApproval || pendingReqs.length > 0;
  if (hideWhenDone && !(needsCmd && (approval !== null || banCount > 0 || pendingReqs.length > 0))) return null;
  const md = date.slice(5).replace('-', '/');
  const canSubmit = setterLabel !== null && setterLabel !== '連長';
  const allowBanDecision = canDecideBanRequests;

  const run = async (fn: () => Promise<void>, ok: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); setMsg({ tone: 'green', text: ok }); } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); } finally { setBusy(false); }
  };
  const submit = () => run(() => submitNightOutDay(db, { date, current: approval, setterLabel, setterName: myName, banCount, actorUid }),
    approved ? '已通知連長：核定後名單有異動' : '已呈報連長與假參，核定後生效');
  const resolveCmdName = async () => myName || '連長';
  const decideOne = (it: DutyNightOutBan, ok: boolean) => run(async () => {
    await decideDutyNightOutRequests(db, { items: [it], approve: ok, actorUid, commanderName: await resolveCmdName() });
  }, ok ? `已核准 ${it.personDisplayName} 的${it.pendingAction === 'BAN' ? '禁止' : '解除'}申請（已通知本人、假參、值星）` : `已退回 ${it.personDisplayName} 的申請`);
  const approveAll = () => run(async () => {
    if (allowBanDecision && pendingReqs.length > 0) {
      await decideDutyNightOutRequests(db, { items: pendingReqs, approve: true, actorUid, commanderName: await resolveCmdName() });
    }
    const nextCount = allowBanDecision
      ? fetched.bans.filter((b) => b.pendingAction !== 'RELEASE').length + pendingReqs.filter((p) => !p.active && p.pendingAction === 'BAN').length
      : banCount;
    await approveNightOutDay(db, { date, current: approval, approverName: myName, approverPersonId: myPersonId, banCount: nextCount, actorUid });
  }, `已核定 ${md} 外散宿名單${pendingReqs.length && allowBanDecision ? `及 ${pendingReqs.length} 件待審申請` : ''}（已通知相關人員、假參、值星）`);

  const tone = approved && !approval!.changedAfterApproval && pendingReqs.length === 0
    ? 'bg-emerald-50 ring-emerald-300' : (approval || pendingReqs.length > 0) ? 'bg-amber-50 ring-amber-300' : 'bg-stone-50 ring-stone-300';
  return (
    <div className={`np-item space-y-2 rounded-2xl p-3 ring-2 ${tone}`} data-testid="nightout-day-approval">
      <div className="text-base font-black text-stone-900">
        {pendingReqs.length > 0 && `📨 ${md} 外散宿管制：有 ${pendingReqs.length} 件禁止／解除申請待連長核定`}
        {pendingReqs.length === 0 && !approval && `⏳ ${md} 外散宿勤務管制：還沒呈報連長`}
        {pendingReqs.length === 0 && approval?.status === 'PENDING' && `📨 ${md} 外散宿名單：已呈報，等連長核定`}
        {pendingReqs.length === 0 && approved && !approval!.changedAfterApproval && `✅ ${md} 外散宿名單：連長已核定`}
        {pendingReqs.length === 0 && approved && approval!.changedAfterApproval && `⚠️ ${md} 核定後名單有異動，請連長再確認`}
      </div>
      <div className="text-sm font-semibold text-stone-700">
        目前已生效禁止 <b>{banCount}</b> 人
        {approval?.submittedByName ? `｜呈報：${approval.submittedByLabel} ${approval.submittedByName}` : ''}
        {approved ? `｜核定：${approval!.approvedByName}` : ''}
      </div>
      {isHoliday && (
        <p className="text-xs font-semibold text-amber-900">今日為例假，僅針對留營勤務禁止／解除呈報連長核定，不影響其他例假休假人員。</p>
      )}
      {!isHoliday && !approved && <p className="text-xs text-stone-600">連長核定前，其他人今晚還不能外散／外宿。</p>}
      {showBanDetails && fetched.bans.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-white/80 p-2 text-xs ring-1 ring-amber-200" data-testid={`nightout-day-ban-details-${date}`}>
          {fetched.bans.map((b) => (
            <li key={b.banId} className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-black text-stone-900">{b.department ? `${b.department}・` : ''}{b.personDisplayName}</span>
              <span className="font-semibold text-amber-900">
                🛡️ {b.dutyReason}｜{b.setByRoleLabel}{b.setByName ? ` ${b.setByName}` : ''}
                {b.pendingAction === 'RELEASE' ? `（⏳ ${b.pendingByLabel} ${b.pendingByName} 申請解除中）` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {pendingReqs.length > 0 && (showBanDetails || allowBanDecision) && (
        <ul className="space-y-1.5 rounded-xl bg-white p-2.5 text-xs ring-2 ring-amber-300" data-testid={`nightout-pending-requests-${date}`}>
          {pendingReqs.map((it) => {
            const isBan = it.pendingAction === 'BAN';
            return (
              <li key={it.banId} className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-100 pb-1.5 last:border-b-0 last:pb-0">
                <div className="min-w-0 flex-1">
                  <div className="font-black text-stone-900">
                    {isBan ? '🔴 申請禁止' : '🟢 申請解除'}｜{it.department ? `${it.department}・` : ''}{it.personDisplayName}
                  </div>
                  <div className="text-[11px] font-semibold text-amber-900">
                    {it.pendingReason ? `${it.pendingReason}｜` : ''}{it.pendingByLabel} {it.pendingByName} 呈報（核定前不生效）
                  </div>
                </div>
                {allowBanDecision && (
                  <span className="flex shrink-0 gap-1">
                    <Button disabled={busy} onClick={() => decideOne(it, true)}><Check size={14} />{isBan ? '核准禁止' : '核准解除'}</Button>
                    <Button variant="secondary" disabled={busy} onClick={() => decideOne(it, false)}><Undo2 size={14} />退回</Button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      {canSubmit && (!approval || approval.banCount !== banCount) && (
        <button type="button" disabled={busy} onClick={submit} data-testid="nightout-day-submit"
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-800 px-3 text-base font-black text-white disabled:opacity-50">
          <Send size={18} />{approval?.status === 'PENDING' ? '名單已更新，再次呈報' : approved ? '名單有異動，通知連長' : `呈報連長核定（禁止 ${banCount} 人）`}
        </button>
      )}
      {canApprove && needsCmd && (
        <button type="button" disabled={busy} onClick={approveAll} data-testid="nightout-day-approve"
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-3 text-base font-black text-white disabled:opacity-50">
          <CheckCheck size={18} />
          {allowBanDecision && pendingReqs.length > 0
            ? `一鍵核定 ${md} 名單及全部 ${pendingReqs.length} 件申請`
            : `核定 ${md} 外散宿名單（禁止 ${banCount} 人）`}
        </button>
      )}
      {!canApprove && !canSubmit && needsCmd && (
        <p className="text-xs font-semibold text-stone-600">外散宿管制與解除須由連長核定（目前為唯讀通知）。</p>
      )}
    </div>
  );
}
