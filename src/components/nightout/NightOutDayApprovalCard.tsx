import { useState } from 'react';
import { Check, CheckCheck, Send, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import { decideDutyNightOutRequests, useDateDutyNightOutBans } from '../../services/nightOutPolicyService';
import { approveNightOutDay, returnNightOutDay, submitNightOutDay, useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import type { YMD } from '../../types/models';
import type { DutyNightOutBan, DutyNightOutSetterLabel } from '../../utils/nightOutEligibilityEngine';
import { isRegularHolidayYmd } from '../../utils/nationalHolidays';
import { Button, Input, Notice, Sheet } from '../ui';

/**
 * 今晚外散宿名單與管制變更「呈報 → 連長核定」：
 * - 值星／假參設定或解除管制都須呈報連長核定才生效。
 * - 連長可退回呈報，核定後也可收回；退回後這份就作廢，連長的核定按鈕消失，等假參／值星重新呈報才會再出現。
 * - 連長可逐筆核准／退回禁止與解除申請，或一鍵核定名單＋全部待審申請；核定後同步通知使用者、假參、值星。
 */
export default function NightOutDayApprovalCard({
  date, banCount: banCountProp, setterLabel, myName, myPersonId, actorUid, canApprove, hideWhenDone = false, hideUnsubmitted = false, showBanDetails = false, canDecideBanRequests = false,
}: {
  date: YMD; banCount?: number; setterLabel: DutyNightOutSetterLabel | null; myName: string; myPersonId?: string; actorUid: string;
  canApprove: boolean; hideWhenDone?: boolean; /** 簽核頁：沒人呈報或已退回的整張不顯示 */ hideUnsubmitted?: boolean; showBanDetails?: boolean; canDecideBanRequests?: boolean;
}) {
  const { approval, loading } = useNightOutDayApproval(date, true);
  const fetched = useDateDutyNightOutBans(date, banCountProp === undefined || showBanDetails || canDecideBanRequests);
  const banCount = banCountProp ?? fetched.bans.length;
  const pendingReqs = fetched.pendingRequests;
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const isHoliday = isRegularHolidayYmd(date);
  if (loading || (isHoliday && banCount === 0 && pendingReqs.length === 0 && !approval)) return null;
  const approved = approval?.status === 'APPROVED';
  const returned = approval?.status === 'RETURNED';
  const needsCmd = !approved || approval!.changedAfterApproval || pendingReqs.length > 0;
  // 有人呈報（或核定後有異動）才輪到連長核定；還沒呈報、已退回的不出現核定按鈕
  const submitted = approval?.status === 'PENDING' || (approved && needsCmd);
  if (hideUnsubmitted && (!approval || returned) && pendingReqs.length === 0) return null;
  if (hideWhenDone && !submitted && pendingReqs.length === 0) return null;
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

  const doReturn = () => {
    setReturning(false);
    return run(() => returnNightOutDay(db, { date, current: approval!, reason, actorUid }),
      approved ? `已收回 ${md} 核定，今晚先暫停外散宿。等假參、值星改好重新呈報` : `已退回 ${md} 名單，假參、值星會看到，改好後再呈報`);
  };

  const tone = approved && !approval!.changedAfterApproval && pendingReqs.length === 0
    ? 'bg-emerald-50 ring-emerald-300' : (approval || pendingReqs.length > 0) ? 'bg-amber-50 ring-amber-300' : 'bg-stone-50 ring-stone-300';
  return (
    <div className={`np-item space-y-2 rounded-2xl p-3 ring-2 ${tone}`} data-testid="nightout-day-approval">
      <div className="text-base font-black text-stone-900">
        {pendingReqs.length > 0 && `📨 ${md} 外散宿管制：有 ${pendingReqs.length} 件禁止／解除申請待連長核定`}
        {pendingReqs.length === 0 && !approval && `⏳ ${md} 外散宿勤務管制：還沒呈報連長`}
        {pendingReqs.length === 0 && approval?.status === 'PENDING' && `📨 ${md} 外散宿名單：已呈報，等連長核定`}
        {pendingReqs.length === 0 && returned && `↩️ ${md} 外散宿名單：已退回，等假參、值星重新呈報`}
        {pendingReqs.length === 0 && approved && !approval!.changedAfterApproval && `✅ ${md} 外散宿名單：連長已核定`}
        {pendingReqs.length === 0 && approved && approval!.changedAfterApproval && `⚠️ ${md} 核定後名單有異動，請連長再確認`}
      </div>
      <div className="text-sm font-semibold text-stone-700">
        目前已生效禁止 <b>{banCount}</b> 人
        {approval?.submittedByName ? `｜呈報：${approval.submittedByLabel} ${approval.submittedByName}` : ''}
        {approved ? `｜核定：${approval!.approvedByName}` : ''}
      </div>
      {returned && approval!.returnReason && <p className="text-sm font-bold text-red-800">退回原因：{approval!.returnReason}</p>}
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
                🛡️ {b.dutyReason}｜{b.setByRoleLabel}{b.setByName && b.setByName !== b.setByRoleLabel ? ` ${b.setByName}` : ''}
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
      {canSubmit && (!approval || returned || approval.banCount !== banCount) && (
        <button type="button" disabled={busy} onClick={submit} data-testid="nightout-day-submit"
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-brand-800 px-3 text-base font-black text-white disabled:opacity-50">
          <Send size={18} />{returned ? `改好了，重新呈報（禁止 ${banCount} 人）` : approval?.status === 'PENDING' ? '名單已更新，再次呈報' : approved ? '名單有異動，通知連長' : `呈報連長核定（禁止 ${banCount} 人）`}
        </button>
      )}
      {canApprove && submitted && (
        <button type="button" disabled={busy} onClick={approveAll} data-testid="nightout-day-approve"
          className="flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-700 px-3 text-base font-black text-white disabled:opacity-50">
          <CheckCheck size={18} />
          {allowBanDecision && pendingReqs.length > 0
            ? `一鍵核定 ${md} 名單及全部 ${pendingReqs.length} 件申請`
            : `核定 ${md} 外散宿名單（禁止 ${banCount} 人）`}
        </button>
      )}
      {canApprove && approval && !returned && (
        <button type="button" disabled={busy} onClick={() => { setReason(''); setReturning(true); }} data-testid="nightout-day-return"
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-white px-3 text-base font-black text-red-800 ring-2 ring-red-300 disabled:opacity-50">
          <Undo2 size={18} />{approved ? '收回核定' : '退回名單'}
        </button>
      )}
      <Sheet open={returning} title={approved ? `收回 ${md} 核定` : `退回 ${md} 名單`} onClose={() => setReturning(false)}>
        <div className="space-y-3">
          <p className="text-sm font-bold text-stone-800">
            {approved ? '收回後這份名單作廢，大家先不能外散／外宿，等假參或值星重新呈報、你再核定。已經出營的人系統叫不回來，要另外聯絡。' : '退回後這份名單作廢，等假參或值星改好重新呈報，才會再請你核定。'}
          </p>
          <Input aria-label="退回原因" value={reason} maxLength={60} onChange={(e) => setReason(e.target.value)} placeholder="原因（可不填），例：少列一位衛哨" />
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={() => setReturning(false)}>取消</Button>
            <Button variant="danger" disabled={busy} onClick={doReturn} data-testid="nightout-day-return-confirm">{approved ? '確定收回' : '確定退回'}</Button>
          </div>
        </div>
      </Sheet>
      {!canApprove && !canSubmit && needsCmd && (
        <p className="text-xs font-semibold text-stone-600">外散宿管制與解除須由連長核定（目前為唯讀通知）。</p>
      )}
    </div>
  );
}
