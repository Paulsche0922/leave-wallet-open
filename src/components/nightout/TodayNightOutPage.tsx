import { usePersonNightOutDirective } from '../../services/nightOutDirectiveService';
import { useMemo } from 'react';
import { CheckCircle2, Moon, ShieldAlert, XCircle } from 'lucide-react';
import type { PageProps } from '../../App';
import { usePublicCalendar, usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { personName, usePersonLedger } from '../../hooks/useLedger';
import { resolveBanProposerLabel } from '../../services/nightOutBanProposalService';
import { activeDutyRole } from '../../utils/rbacGuard';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { resolveDutyNightOutSetterLabel, useDateDutyNightOutBans, useNightOutPolicy, usePersonDutyNightOutBan } from '../../services/nightOutPolicyService';
import { useNightOutDayApproval } from '../../services/nightOutDayApprovalService';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import {
  evaluateTodayNightOutEligibility, isPolicyActiveOnDate, NIGHTOUT_BAN_LEVEL_LABELS,
  NIGHTOUT_IDENTITY_GROUPS, NIGHTOUT_IDENTITY_META,
} from '../../utils/nightOutEligibilityEngine';
import { dowLabel } from '../../utils/taipeiTime';
import { Badge, Card, Notice } from '../ui';
import CommanderNightOutPolicyCard from './CommanderNightOutPolicyCard';
import NightOutDayApprovalCard from './NightOutDayApprovalCard';
import NightOutControlPanel, { NightOutPendingPanel } from './NightOutControlPanel';

/**
 * 今日外散／外宿資格頁：
 * - 使用者查看自己今天是否可外散、可外宿。
 * - 全連依身分別名單已移至值星看板（UnitNightOutEligibilityCard），全連名單只放一處。
 * - 符合身分別適用規則者預設可實施（免逐人申請或等連長核定）；連長可設定禁止，禁止優先。
 * - 僅顯示「今天可不可以」，絕不自動將符合資格人員記為已離營。
 */
export default function TodayNightOutPage({ session }: PageProps) {
  const selfPerson = session.person!;
  const role = session.account!.role;
  const uid = session.account!.uid;
  const isCmd = role === 'commander';

  const { today } = useNetworkTaipeiClock();
  const { policy, loading: policyLoading } = useNightOutPolicy(true);
  const myDutyBan = usePersonDutyNightOutBan(today, selfPerson.personId, true);
  const myDir = usePersonNightOutDirective(today, selfPerson.personId, true);
  const dayAp = useNightOutDayApproval(today, true);
  const publicCalendar = usePublicCalendar(true);
  const selfLedger = usePersonLedger(selfPerson.personId);

  // 外散宿管制：連長、假參、當期值星可用；多日禁止由假參／值星提出 → 連長核准（連長直接下達在「連長設定 → 處分」）
  const activeDuty = activeDutyRole(uid, session.duty);
  const banLabel = isCmd ? null : resolveBanProposerLabel(role, activeDuty);
  const setterLabel = resolveDutyNightOutSetterLabel(role, activeDuty);
  const dayBans = useDateDutyNightOutBans(today, setterLabel !== null);
  const roster = usePublicRoster(setterLabel !== null);
  const candidates = useMemo(() => roster.data.filter((r) => r.employmentStatus === 'ACTIVE').map((person) => ({ person, stayReason: null })), [roster.data]);
  const myRosterName = roster.data.find((r) => r.personId === selfPerson.personId)?.personDisplayName ?? '';

  const myEval = useMemo(
    () => evaluateTodayNightOutEligibility({
      today, person: selfPerson, punishments: selfLedger.punishments,
      schedules: selfLedger.schedules, publicCalendar: publicCalendar.data,
      duty: session.duty, policy, dutyBan: myDutyBan.ban, passOnlyDirective: myDir.directive, awaitingDayApproval: dayAp.approval?.status !== 'APPROVED',
    }),
    [today, selfPerson, selfLedger.punishments, selfLedger.schedules, publicCalendar.data, session.duty, policy, myDutyBan.ban, myDir.directive, dayAp.approval],
  );

  const activePolicyToday = isPolicyActiveOnDate(policy, today);
  const selfEff = resolveEffectiveProfile(selfPerson);

  if (selfLedger.loading || policyLoading || myDutyBan.loading || dayAp.loading) {
    return <Card>讀取今日外散／外宿資格與管制狀態中…</Card>;
  }

  return (
    <div className="space-y-3" data-testid="today-nightout-page">
      <Notice tone="blue" title={`今日外散／外宿資格（${today} 週${dowLabel(today)}）`}>
        沿用各身分別適用規則，不用逐人申請；但<b>每晚由值星／假參呈報、連長核定名單後</b>才可實施；連長設定禁止時以<b>禁止優先</b>。本頁顯示的是<b>「今天可不可以」</b>，不會自動將符合資格的人記成已離營。
      </Notice>

      {activePolicyToday && (
        <Notice tone="red" title="🚫 連長今日外散／外宿管制生效中（禁止優先）">
          <div className="space-y-0.5 text-xs">
            <div>
              期間：{policy.startDate} ～ {policy.endDate}
              {policy.reason ? `｜事由：${policy.reason}` : ''}
            </div>
            <div>
              全連管制：{NIGHTOUT_BAN_LEVEL_LABELS[policy.unitBanLevel]}
              {NIGHTOUT_IDENTITY_GROUPS.some((g) => policy.groupBanLevels[g] !== 'NONE') && (
                <span>
                  ｜分身分別：{NIGHTOUT_IDENTITY_GROUPS
                    .filter((g) => policy.groupBanLevels[g] !== 'NONE')
                    .map((g) => `${NIGHTOUT_IDENTITY_META[g].label}（${NIGHTOUT_BAN_LEVEL_LABELS[policy.groupBanLevels[g]]}）`)
                    .join('、')}
                </span>
              )}
            </div>
          </div>
        </Notice>
      )}

      {/* 本人今日外散／外宿可否實施大卡 */}
      <Card
        title={<span className="flex items-center gap-1.5"><Moon size={18} className="text-brand-700" />我的今日外散／外宿</span>}
        right={<Badge tone="blue">{myEval.identityLabel}・{myEval.tierBadgeText}</Badge>}
      >
        <div className="space-y-3" data-testid="my-today-nightout-card">
          <div className="text-xs text-stone-600">
            {personName(selfPerson)}・{selfEff.department}｜基準日期：{today}（僅顯示今日實施資格，非離營登記）
          </div>

          {myEval.onLeaveToday ? (
            <div data-testid="my-on-leave" className="rounded-2xl bg-sky-50 p-3.5 text-sky-950 ring-1 ring-sky-300">
              <div className="text-xs font-bold">今天的狀態</div>
              <div className="mt-1 text-lg font-black">{myEval.restDayLabel ? `休假中（${myEval.restDayLabel}）` : '休假中（已核准離營）'}</div>
              <div className="mt-0.5 text-xs font-semibold">{myEval.restDayLabel ? '週休二日與國定假日預設全員休假；有排留守的人禁止出營。平日再依身分別與管制判斷。' : '人已在休假，休假期間不用外散／外宿；收假回營後再依身分別資格判斷。'}</div>
            </div>
          ) : myEval.awaitingDayApproval ? (
            <div data-testid="my-nightout-awaiting" className="rounded-2xl bg-amber-50 p-3.5 text-amber-950 ring-1 ring-amber-300">
              <div className="text-lg font-black">⏳ 今晚外散宿待連長核定</div>
              <div className="mt-0.5 text-xs font-semibold">值星／假參呈報、連長核定今晚名單後，這裡會變成「可外散／可外宿」。</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div
                data-testid="my-can-night-pass"
                className={`rounded-2xl p-3.5 ring-1 ${
                  myEval.canNightPass ? 'bg-emerald-50 text-emerald-950 ring-emerald-300' : 'bg-red-50 text-red-950 ring-red-200'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">今日外散（18:00～24:00）</span>
                  {myEval.canNightPass ? <CheckCircle2 size={18} className="text-emerald-700" /> : <XCircle size={18} className="text-red-600" />}
                </div>
                <div className="mt-1 text-lg font-black">
                  {myEval.canNightPass ? '今日可外散' : '今日不可外散'}
                </div>
              </div>

              <div
                data-testid="my-can-night-stay"
                className={`rounded-2xl p-3.5 ring-1 ${
                  myEval.canNightStay ? 'bg-emerald-50 text-emerald-950 ring-emerald-300' : 'bg-stone-100 text-stone-800 ring-stone-300'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold">今日外宿（18:00～隔日 07:30）</span>
                  {myEval.canNightStay ? <CheckCircle2 size={18} className="text-emerald-700" /> : <XCircle size={18} className="text-stone-500" />}
                </div>
                <div className="mt-1 text-lg font-black">
                  {myEval.canNightStay ? '今日可外宿' : '今日不可外宿'}
                </div>
              </div>
            </div>
          )}

          <ul className="space-y-1 rounded-xl bg-stone-50 p-2.5 text-xs text-stone-700 ring-1 ring-stone-200/80">
            {myEval.reasons.map((r) => (
              <li key={r} className="flex items-start gap-1.5">
                <ShieldAlert size={14} className="mt-0.5 shrink-0 text-brand-700" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {/* 外散宿待核定（連長核定、假參唯讀）＋單一「外散宿管制」面板（與值星看板相同） */}
      {(isCmd || role === 'hr') && <NightOutPendingPanel today={today} actorUid={uid} isCmd={isCmd} />}
      {role === 'manager' && (
        <NightOutDayApprovalCard date={today} setterLabel={null} canApprove canDecideBanRequests={false} hideWhenDone showBanDetails actorUid={uid}
          myName="" myPersonId={selfPerson.personId} />
      )}
      <NightOutControlPanel date={today} actor={{ uid, role }} myPersonId={selfPerson.personId}
        setterLabel={setterLabel} setterName={myRosterName} banLabel={banLabel}
        bans={dayBans.bans} inCampCandidates={candidates}
        top={setterLabel && (
          <NightOutDayApprovalCard date={today} banCount={dayBans.bans.length} setterLabel={setterLabel} canApprove={isCmd} canDecideBanRequests={isCmd}
            showBanDetails actorUid={uid} myName={myRosterName} myPersonId={selfPerson.personId} />
        )} />

      {isCmd && (
        <CommanderNightOutPolicyCard
          today={today}
          actor={{ uid, role }}
          policy={policy}
        />
      )}

    </div>
  );
}
