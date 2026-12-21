import { RITUAL_PENDING_TRIBES } from '../../constants/indigenousTribes';
import { useEffect, useMemo, useRef, useState } from 'react';
 import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import type { PageProps } from '../../App';
import { usePersonFractionalSettlements, usePersonLedger, usePersonnelList, personName, useRollcallSyncList } from '../../hooks/useLedger';
import { usePersonLeaveRequests } from '../../hooks/usePhase3Data';
import PersonTilePicker from './PersonTilePicker';
import PersonLeaveMonthCard from './PersonLeaveMonthCard';
import { can } from '../../utils/rbacGuard';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import {
  buildWalletThreeYearSlots, buildWalletYear, MANUAL_OPENING_COMFORT_MAX_YEAR,
} from '../../utils/walletEngine';
import { computeDischarge } from '../../utils/separationAndDischargeEngine';
import { summarizePunishments } from '../../utils/punishmentEngine';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { RANK_TIER_LABELS, RESIDENCE_LABELS } from '../../constants/leaveTypes';
import { Badge, Card, Notice } from '../ui';
import { usePersonSeniorityData, usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import WalletLeaveBoard from './WalletLeaveBoard';
import { buildFragmentPool, projectUnsettledFragmentDays } from '../../utils/fragmentPoolEngine';
import DischargeCard from './DischargeCard';
import PunishmentList from './PunishmentList';
import ApprovedVoucherCards from './ApprovedVoucherCards';
import WalletThreeYearBar from './WalletThreeYearBar';
import type { Personnel } from '../../types/models';
import { go } from '../../hooks/useHashRoute';
import MyNightOutQuickCard from '../nightout/MyNightOutQuickCard';
import YearStatsView from '../views/YearStatsView';
import MyPendingReportCard from '../leave/MyPendingReportCard';
import { needsLeaveTypeReport } from '../../utils/autoLeaveFallbackEngine';
import { BarChart3, CalendarDays, Ticket, UserRound, Wallet as WalletIcon } from 'lucide-react';
import AdvanceOffsetCard from './AdvanceOffsetCard';
import DutyTabBar from '../duty/DutyTabBar';

type WalletTab = 'balance' | 'calendar' | 'voucher' | 'year' | 'me';

/** 個人透明存摺：預設顯示台灣時間當年、可切換往年、各假別顯示期初／已用／剩餘日數（只計日數不計次數）、退伍倒數與欠假警告、三級處分 */
export default function WalletPage({ session, param }: PageProps) {
  const staff = can(session.roles, 'VIEW_OTHERS_LEAVE'); // 連長、管理者、副管理者、假參可切換查看他人存摺
  const canProxy = can(session.roles, 'PROXY_CREATE');
  const list = usePersonnelList(staff);
  const publicRoster = usePublicRoster(true);
  const [targetId, setTargetId] = useState<string>(param ?? session.account!.personId);
  // 幹部進存摺先出現姓名格子（從名冊帶人進來則直接看那個人）
  const [pickerOpen, setPickerOpen] = useState(staff && !param);
  const [tab, setTab] = useState<WalletTab>('balance');
  useEffect(() => { if (param) { setTargetId(param); setPickerOpen(false); } }, [param]);
  const target: Personnel | null = targetId === session.account!.personId ? session.person : (list.data.find((p) => p.personId === targetId) ?? null);
  const ledger = usePersonLedger(target?.personId ?? null); const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const seniority = usePersonSeniorityData(target?.personId ?? null);
  const targetRequests = usePersonLeaveRequests(target?.personId ?? null).data;
  const settlements = usePersonFractionalSettlements(target?.personId ?? null);
  const isCmd = session.account!.role === 'commander';
  const syncDocs = useRollcallSyncList(isCmd);

  const { today, currentYear: curYear } = useNetworkTaipeiClock();
  const yearSlots = useMemo(() => buildWalletThreeYearSlots(curYear), [curYear]);
  const [year, setYear] = useState<number>(() => curYear);
  const lastBaseYearRef = useRef<number>(curYear);

  // 當網路時間完成校時或跨入台灣時間新年度（如 2027/1/1 00:00）時，自動將選中年度對齊中間格「今年」
  useEffect(() => {
    const validSlotYears = yearSlots.map((s) => s.year).filter((y): y is number => y !== null);
    if (lastBaseYearRef.current !== curYear || !validSlotYears.includes(year)) {
      lastBaseYearRef.current = curYear;
      setYear(curYear);
    }
  }, [curYear, year, yearSlots]);


  if (!target) return <Card>{list.loading ? '載入中…' : '找不到此人員或無權限檢視'}</Card>;
  if (ledger.loading || seniority.loading) return <Card>讀取 {personName(target)} 的存摺中…</Card>;
  const profile = resolveEffectiveProfile(target);
  const openingFor = (y: number) => ledger.openings.find((o) => o.year === y) ?? null;
  const effOpening = (y: number) => (openingFor(y) ? resolveEffectiveOpening(openingFor(y)) : null);
  const walletForAnyYear = (y: number) =>
    buildWalletYear({ honorGrants, advanceOffsets,
      personId: target.personId,
      year: y,
      history: ledger.history,
      records: ledger.records, schedules: ledger.schedules,
      opening: effOpening(y),
      isIndigenous: profile.isIndigenous,
      rules: session.rules,
      returnResetDate: target.returnResetDate ?? null,
      person: target,
      seniorityRecord: seniority.record,
      fragmentProjectedDays: projectUnsettledFragmentDays({ personId: target.personId, year: y, uptoYearMonth: today.slice(0, 7), records: ledger.records, settlements }),
    });
  const wallet = walletForAnyYear(year);
  const isManualComfortYear = year <= MANUAL_OPENING_COMFORT_MAX_YEAR;
  const comfortRow = wallet.rows.find((r) => r.leaveType === 'COMFORT');
  const compRow = wallet.rows.find((r) => r.leaveType === 'COMPENSATORY');
  const honorRow = wallet.rows.find((r) => r.leaveType === 'HONOR');

  const balanceYear = curYear;
  const bw = walletForAnyYear(balanceYear);
  const row = (t: string) => bw.rows.find((r) => r.leaveType === t);
  const pun = summarizePunishments(ledger.punishments, today);
  const discharge = computeDischarge({
    today, expectedDischargeDate: profile.expectedDischargeDate || null,
    comfortRemaining: row('COMFORT')?.remaining ?? 0, compensatory: row('COMPENSATORY')?.remaining ?? 0,
    honor: row('HONOR')?.remaining ?? 0, advanceDebt: row('ADVANCE')?.remaining ?? 0,
    unexecutedConfinementDays: pun.unexecutedConfinementDays, rules: session.rules,
  });
  const curOpening = openingFor(year);
  const pendingOpening = isManualComfortYear && curOpening?.status === 'PENDING' ? curOpening : null;

  return (
    <>
      {target.personId === session.account!.personId && <MyNightOutQuickCard person={target} duty={session.duty} />}
      {target.personId === session.account!.personId && (
        <MyPendingReportCard
          entries={ledger.schedules.filter((s) => needsLeaveTypeReport(s) || (s.mode === 'LEAVE' && s.status === 'REJECTED_BY_HR' && !s.voidedByCommander))}
          onSelect={() => go('calendar')}
        />
      )}
      {staff && <PersonTilePicker list={list.data} value={targetId} onChange={setTargetId} selfId={session.account!.personId} open={pickerOpen} setOpen={setPickerOpen} />}
      {!pickerOpen && <>
      {discharge.warningText && <Notice tone="red" title="🚨 退伍還假警告">{discharge.warningText}<div className="mt-1 font-semibold">預假申請已鎖定。</div></Notice>}
      {tab === 'voucher' && <ApprovedVoucherCards
        canDeleteTestOrder={session.account!.role === 'commander'}
        person={target}
        schedules={ledger.schedules}
        publicRoster={publicRoster.data}
        today={today}
        walletForYear={walletForAnyYear}
        lockAdvanceLeave={discharge.lockAdvanceLeave}
        actorUid={session.account!.uid}
        isSelf={target.personId === session.account!.personId}
        canProxy={canProxy}
        commanderRepair={session.account!.role === 'commander' ? { records: ledger.records } : undefined}
      />}
      {tab === 'calendar' && <PersonLeaveMonthCard
        personName={personName(target)} schedules={ledger.schedules} records={ledger.records} history={ledger.history}
        requests={targetRequests} today={today}
        actions={isCmd || (staff && session.account!.role === 'hr') ? {
          uid: session.account!.uid, role: session.account!.role, delegating: session.config.commanderDelegating, person: target,
          records: ledger.records, punishments: ledger.punishments,
          syncFor: (id) => syncDocs.data.find((d) => d.syncId === id) ?? null,
          remainingOf: (y, lt) => walletForAnyYear(y).rows.find((r) => r.leaveType === lt)?.remaining ?? null,
          nameOf: (pid) => (pid ? publicRoster.data.find((r) => r.personId === pid)?.personDisplayName ?? null : null),
        } : null}
      />}
      {tab === 'me' && <Card>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <div className="text-xl font-black text-stone-900">{personName(target)}</div>
            <div className="text-sm text-stone-600">{profile.department}・{RANK_TIER_LABELS[profile.rankTier]}・{profile.serviceType === 'VOLUNTEER' ? '志願役' : '義務役'}</div>
            <div className="mt-1 flex flex-wrap gap-1">
              <Badge tone="blue">{RESIDENCE_LABELS[profile.residenceZone]}</Badge>
              {profile.isIndigenous && <Badge tone="violet">原住民・{profile.indigenousTribe}</Badge>}
              {profile.isIndigenous && RITUAL_PENDING_TRIBES.includes(profile.indigenousTribe ?? '') && <Badge tone="amber">祭儀假：原民會公告日期後才能請</Badge>}
              {profile.isIndigenous && profile.parentTribe && (
                <Badge tone="violet">父母・{[profile.parentTribe, profile.parentTribe2].filter(Boolean).join('／')}</Badge>
              )}
              {profile.isIndigenous && profile.spouseTribe && (
                <Badge tone="violet">配偶・{profile.spouseTribe}</Badge>
              )}
              <Badge>{profile.nightOutTier === 'STAY_ELIGIBLE' ? '具外宿資格' : '僅外散'}</Badge>
              {target.employmentStatus !== 'ACTIVE' && <Badge tone="red">已封存</Badge>}
            </div>
          </div>
          {profile.isApproved ? <Badge tone="green">{profile.hasPendingChange ? '已核定（有異動待複審）' : '已核定'}</Badge> : <Badge tone="amber">待連長核定</Badge>}
        </div>
        {!profile.isApproved && (
          <div className="mt-3"><Notice tone="amber" title="未核定保底中">核定前依規定一律按住駐地縣市、非原住民、無外宿資格、慰假 0 日計算。{profile.fallbackApplied.length > 0 && `（暫不採計：${profile.fallbackApplied.join('、')}）`}</Notice></div>
        )}
      </Card>}

      {tab === 'balance' && <>
      <AdvanceOffsetCard personId={target.personId} personDisplayName={personName(target)} year={balanceYear} actorUid={session.account!.uid}
        canSubmit={target.personId === session.account!.personId || canProxy} debt={row('ADVANCE')?.remaining ?? 0} remainingOf={(t) => row(t)?.remaining ?? 0} />
      <WalletThreeYearBar
        slots={yearSlots}
        value={year}
        onChange={(y) => setYear(y)}
      />

      <Card title={`${year} 年度各假別`} right={
        <div className="flex items-center gap-2">
          <span className="text-xs text-stone-500">今日 {today}</span>
        </div>
      }>
        {ledger.error && <Notice tone="red">{ledger.error}</Notice>}
        {pendingOpening && (
          <div className="mb-3">
            <Notice tone="amber">
              {pendingOpening.comfortQuota === 0 && pendingOpening.carryInSource === 'CARRYOVER_CONFIRMED'
                ? '本年度已帶入連長確認之跨年結轉額度；期初慰假額度尚未設定或核定（暫以 0 日計）。'
                : `本年度期初額度（慰假 ${pendingOpening.comfortQuota} 日）待連長核定，核定前以 0 日計。`}
            </Notice>
          </div>
        )}
        {!wallet.hasOpening && wallet.totalUsedDays > 0 && (
          <div className="mb-3"><Notice tone="stone">{year} 年為歷史補登日數資料，與各年度期初額度分開；只有連長確認的結轉才會帶入 {year + 1} 年度期初。</Notice></div>
        )}
        <div className="mb-3 grid grid-cols-2 gap-2 text-center">
          <Stat label="本年已用總日數" value={`${wallet.totalUsedDays} 日`} />
          <Stat
            label="可排休餘額（慰＋補＋榮）"
            value={
              comfortRow?.insufficientProfile
                ? '暫無法計算'
                : (comfortRow?.remaining !== null && comfortRow?.remaining !== undefined) || wallet.hasOpening
                  ? `${Math.round(((comfortRow?.remaining ?? 0) + (compRow?.remaining ?? 0) + (honorRow?.remaining ?? 0)) * 2) / 2} 日`
                  : '—'
            }
          />
        </div>
        <WalletLeaveBoard wallet={wallet} fragment={year === curYear ? {
          yearMonth: today.slice(0, 7),
          lines: buildFragmentPool({ personId: target.personId, yearMonth: today.slice(0, 7), records: ledger.records, requests: targetRequests, settlements }),
        } : null} />
      </Card>
      </>}

      {/* 原「週／月／年」頁的年度統計併入存摺；月、週明細只留在行事曆 */}
      {tab === 'year' && <YearStatsView
        year={year}
        years={yearSlots.map((sl) => sl.year).filter((y): y is number => y !== null)}
        currentYear={curYear}
        onChangeYear={(y) => setYear(y)}
        wallet={wallet}
        schedules={ledger.schedules}
        records={ledger.records}
        history={ledger.history}
        rules={session.rules}
        onJumpToMonth={(y, m) => go('calendar', `${y}-${String(m).padStart(2, '0')}`)}
      />}

      {tab === 'me' && <DischargeCard
        result={discharge}
        dischargeDate={profile.expectedDischargeDate}
        balanceYear={balanceYear}
        comfortInsufficientProfile={Boolean(row('COMFORT')?.insufficientProfile)}
        self={target.personId === session.account!.personId ? { person: target, uid: session.account!.uid } : null}
      />}
      {tab === 'me' && <PunishmentList punishments={ledger.punishments} summary={pun} />}
      <div className="h-24" aria-hidden />
      <DutyTabBar<WalletTab> label="存摺分頁" testPrefix="wallet" value={tab} onChange={(t) => { setTab(t); window.scrollTo({ top: 0, behavior: 'smooth' }); }} items={[
        { id: 'balance', icon: <WalletIcon size={20} />, label: '餘額' },
        { id: 'calendar', icon: <CalendarDays size={20} />, label: '月曆' },
        { id: 'voucher', icon: <Ticket size={20} />, label: '憑證' },
        { id: 'year', icon: <BarChart3 size={20} />, label: '年度' },
        { id: 'me', icon: <UserRound size={20} />, label: '個人', count: ledger.punishments.filter((x) => x.status === 'ACTIVE').length, alert: true },
      ]} />
      </>}

    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-brand-50 px-2 py-2.5">
      <div className="text-lg font-black text-brand-800">{value}</div>
      <div className="text-xs text-stone-600">{label}</div>
    </div>
  );
}
