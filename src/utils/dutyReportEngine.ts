import type { RollcallLeaveSyncDoc } from '../services/rollcallSyncContract';
import { applyEarlyRelease, type EarlyRelease } from './earlyReleaseEngine';
import { compareDepartment } from './departmentOrder';
import type {
  DutyReturnCheckoff, LeaveRecord, ManningRulesConfig, PublicCalendarEntry,
  PublicRosterEntry, RankTier, WeeklyScheduleEntry, YMD,
} from '../types/models';
import {
  computeDailyManningRange, intervalsOverlap, isPersonOnLeaveOnDate, type DailyTierManning,
} from './manningCalculator';
import { hourlyClock, hourlyOn, isHourlyAway } from './hourlyAway';
import { isOfficialOn, isOutingSlot, outingsOn, withOfficial, type OutingItem } from './outing';
import type { DutyNightOutBan } from './nightOutEligibilityEngine';
import { groupDayClockBatches, type ClockBatchGroup } from './publicCalendarProjection';
import { addDaysYmd, dowLabel, formatShortIso, startOfWeekMonday, weekDaysOf } from './taipeiTime';

/**
 * Phase 4：值星官／值星班長純檢視動態統計、點名簿對齊與一鍵回報文字引擎。
 * - 應到／休假／外散／外宿／在營實到分母一律取自當下 ACTIVE 動態現員（不寫死人數上限）。
 * - 整合週／月排表與第三階段核准之平日請假投影（LR_*），並維持隱私遮罩。 */
export interface MergedDutySlot {
  id: string;
  weekStart: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  mode: 'LEAVE' | 'STAYBEHIND';
  batchLabel: string;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  scheduledDays: number;
  startAt: string | null;
  endAt: string | null;
  staybehindDates: YMD[];
  staybehindReason: string;
  confinementApplied: boolean;
  cancelEarlyLeaveApplied: boolean;
  restoreEarlyLeave: WeeklyScheduleEntry['restoreEarlyLeave'];
  dutyDeputyId: string | null;
  status: 'APPROVED';
  officialDates?: YMD[];
  officialOnly?: boolean; officialReason?: string;
}

export interface DutyReturnBatchItem {
  personId: string;
  personDisplayName: string;
  department: string;
  batchLabel: string;
  spanText: string;
  checked: boolean;
  checkedAt: string | null;
}

export interface DutyReturnBatchGroup {
  clock: string;
  items: DutyReturnBatchItem[];
}

export interface InCampGroup {
  groupLabel: string;
  isHolidayStaybehind: boolean;
  members: { personId: string; personDisplayName: string; department: string; rankTier: RankTier }[];
}

export interface RollcallAlignmentSummary {
  activeLeaveSyncCount: number;
  activeNightPassSyncCount: number;
  activeNightStaySyncCount: number;
  amendedOrCancelledNoticeCount: number;
  notices: { syncId: string; state: 'AMENDED' | 'CANCELLED'; notice: string }[];
  overnightInCampCount: number;
}

export interface DutyDaySnapshot {
  focusDate: YMD;
  manning: DailyTierManning;
  departBatches: ClockBatchGroup[];
  cancelEarlyDepartCount: number;
  totalDepartingCount: number;
  returnBatches: DutyReturnBatchGroup[];
  totalReturningCount: number;
  checkedReturnCount: number;
  allDayAway: { personId: string; personDisplayName: string; department: string; batchLabel: string; spanText: string }[];
  /** 今天洽公／外出（不列入放假名單） */
  outings: (OutingItem & { checked: boolean })[];
  nightPasses: LeaveRecord[];
  nightStays: LeaveRecord[];
  dutyNightOutBans: DutyNightOutBan[];
  inCampGroups: InCampGroup[];
  inCampList: { person: PublicRosterEntry; stayReason: string | null }[];
  rollcallAlignment: RollcallAlignmentSummary;
}

export interface WeeklyPersonOverviewRow {
  person: PublicRosterEntry;
  dayCells: { date: YMD; state: 'LEAVE' | 'STAYBEHIND' | 'IN_CAMP'; shortTag: string }[];
  leaveSpans: { id: string; spanText: string; batchLabel: string; is0800Warning: boolean; deputyName: string | null; reason?: string }[];
  stayReasons: string[];
  /** 本週只出去幾小時（會回營）的日期與鐘點 */
  hourly: { date: YMD; clock: string; official: boolean; reason?: string }[];
}

/** 合併已核定週／月排表與公開行事曆已公告之平日請假（LR_*），並過濾至當下 ACTIVE 現員 */
export function mergeApprovedDutySlots(
  approvedSchedules: readonly WeeklyScheduleEntry[],
  publicCalendarEntries: readonly PublicCalendarEntry[],
  activeRoster: readonly PublicRosterEntry[],
  earlyReleases: readonly EarlyRelease[] = [],
  away: readonly { id: string; officialDates: YMD[]; leaveDays: number }[] = [],
): MergedDutySlot[] {
  const rel = (iso: string | null) => (applyEarlyRelease(iso, earlyReleases) ?? null) as string | null; // 連長核定全連提早放假
  const activeMap = new Map(activeRoster.filter((r) => r.employmentStatus === 'ACTIVE').map((r) => [r.personId, r]));
  const byId = new Map<string, MergedDutySlot>();
  for (const s of approvedSchedules) {
    if (s.status !== 'APPROVED') continue;
    const person = activeMap.get(s.personId);
    if (!person) continue;
    const sbDates = s.mode === 'STAYBEHIND'
      ? (s.staybehindDates?.length ? s.staybehindDates : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)])
      : [];
    byId.set(s.id, {
      id: s.id, weekStart: s.weekStart, personId: s.personId,
      personDisplayName: person.personDisplayName, department: person.department, rankTier: person.rankTier,
      mode: s.mode, batchLabel: s.batchLabel ?? (s.mode === 'STAYBEHIND' ? '假日留守' : '核定休假'),
      leaveStartDate: s.leaveStartDate, leaveEndDate: s.leaveEndDate, scheduledDays: s.scheduledDays,
      startAt: rel(s.startAt), endAt: s.endAt, staybehindDates: sbDates, staybehindReason: s.staybehindReason ?? '',
      confinementApplied: s.confinementApplied,
      cancelEarlyLeaveApplied: Boolean(s.cancelEarlyLeaveApplied && !s.restoreEarlyLeave),
      restoreEarlyLeave: s.restoreEarlyLeave, dutyDeputyId: s.dutyDeputyId, status: 'APPROVED',
    });
  }

  for (const pub of publicCalendarEntries) {
    if (pub.state !== 'PUBLISHED' || byId.has(pub.entryId)) continue;
    const person = activeMap.get(pub.personId);
    if (!person) continue;
    const is0800 = Boolean(pub.mode === 'LEAVE' && pub.startAt && pub.startAt.slice(11, 16) === '08:00');
    byId.set(pub.entryId, {
      id: pub.entryId, weekStart: pub.weekStart, personId: pub.personId,
      personDisplayName: person.personDisplayName, department: person.department, rankTier: person.rankTier,
      mode: pub.mode, batchLabel: pub.batchLabel || '請假核定',
      leaveStartDate: pub.leaveStartDate, leaveEndDate: pub.leaveEndDate, scheduledDays: pub.scheduledDays,
      startAt: rel(pub.startAt), endAt: pub.endAt, staybehindDates: pub.staybehindDates ?? [],
      staybehindReason: '', confinementApplied: false, cancelEarlyLeaveApplied: is0800 && !isHourlyAway(pub),
      restoreEarlyLeave: null, dutyDeputyId: null, status: 'APPROVED',
    });
  }
  const awayById = new Map(away.map((a) => [a.id, a])); // LR_假單＝行事曆代號；週排休＝WS_＋排表代號
  return [...byId.values()].map((slot) => withOfficial(slot, awayById.get(slot.id) ?? awayById.get(`WS_${slot.id}`)));
}

/** 計算值星單日四格看板、收假清點進度、留守編組與點名簿同步對齊快照 */
export function buildDutyDaySnapshot(opts: {
  focusDate: YMD;
  activeRoster: readonly PublicRosterEntry[];
  mergedSlots: readonly MergedDutySlot[];
  nightOutRecords: readonly LeaveRecord[];
  dutyNightOutBans?: readonly DutyNightOutBan[];
  rollcallSyncDocs: readonly RollcallLeaveSyncDoc[];
  checkoffs: ReadonlyMap<string, DutyReturnCheckoff>;
  rules: ManningRulesConfig;
}): DutyDaySnapshot {
  const active = opts.activeRoster
    .filter((r) => r.employmentStatus === 'ACTIVE')
    .sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
  const activeSet = new Set(active.map((r) => r.personId));

  const [manning] = computeDailyManningRange({
    rangeStart: opts.focusDate, rangeEnd: opts.focusDate, activeRoster: active, slots: opts.mergedSlots, rules: opts.rules,
  });

  const rawBatches = groupDayClockBatches(opts.focusDate, opts.mergedSlots.filter((s) => !isOutingSlot(s)));
  const outings = outingsOn(opts.focusDate, opts.mergedSlots, activeSet).map((o) => ({ ...o, checked: Boolean(opts.checkoffs.get(`${opts.focusDate}_${o.personId}`)?.checked) }));
  let totalDepartingCount = 0;
  let cancelEarlyDepartCount = 0;
  for (const g of rawBatches.departBatches) {
    totalDepartingCount += g.items.length;
    cancelEarlyDepartCount += g.items.filter((i) => i.is0800Warning).length;
  }

  let totalReturningCount = 0;
  let checkedReturnCount = 0;
  const returnBatches: DutyReturnBatchGroup[] = rawBatches.returnBatches.map((g) => ({
    clock: g.clock,
    items: g.items.map((it) => {
      totalReturningCount++;
      const ck = opts.checkoffs.get(`${opts.focusDate}_${it.personId}`);
      const isChecked = Boolean(ck?.checked);
      if (isChecked) checkedReturnCount++;
      return { ...it, checked: isChecked, checkedAt: ck?.checkedAt ?? null };
    }),
  }));

  const dutyNightOutBans = (opts.dutyNightOutBans ?? [])
    .filter((b) => b.active && b.date === opts.focusDate && activeSet.has(b.personId))
    .sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
  const dutyBannedPids = new Set(dutyNightOutBans.map((b) => b.personId));

  const approvedNightOuts = opts.nightOutRecords
    .filter((r) => r.status === 'APPROVED' && activeSet.has(r.personId) && !dutyBannedPids.has(r.personId) && r.startAt.slice(0, 10) === opts.focusDate)
    .sort((a, b) => a.startAt.localeCompare(b.startAt));
  const nightPasses = approvedNightOuts.filter((r) => r.leaveType === 'NIGHT_PASS');
  const nightStays = approvedNightOuts.filter((r) => r.leaveType === 'NIGHT_STAY');

  const inCampList = active
    .map((person) => {
      const staySlot = opts.mergedSlots.find(
        (s) => s.personId === person.personId && s.mode === 'STAYBEHIND'
          && (s.staybehindDates.length > 0 ? s.staybehindDates.includes(opts.focusDate) : s.weekStart === startOfWeekMonday(opts.focusDate)),
      );
      const onLeave = !staySlot && opts.mergedSlots.some((s) => s.personId === person.personId && isPersonOnLeaveOnDate(s, opts.focusDate));
      return { person, onLeave, stayReason: staySlot ? (staySlot.staybehindReason.trim() || '假日留守') : null };
    })
    .filter((x) => !x.onLeave)
    .map(({ person, stayReason }) => ({ person, stayReason }));

  const groupMap = new Map<string, InCampGroup>();
  for (const { person, stayReason } of inCampList) {
    const label = stayReason ?? '在營待命';
    const cur = groupMap.get(label) ?? { groupLabel: label, isHolidayStaybehind: Boolean(stayReason), members: [] };
    cur.members.push({ personId: person.personId, personDisplayName: person.personDisplayName, department: person.department, rankTier: person.rankTier });
    groupMap.set(label, cur);
  }
  const inCampGroups = [...groupMap.values()].sort((a, b) =>
    Number(b.isHolidayStaybehind) - Number(a.isHolidayStaybehind) || a.groupLabel.localeCompare(b.groupLabel, 'zh-Hant'),
  );

  const dayStartIso = `${opts.focusDate}T00:00:00+08:00`;
  const dayEndIso = `${opts.focusDate}T23:59:59+08:00`;
  let activeLeaveSyncCount = 0;
  let activeNightPassSyncCount = 0;
  let activeNightStaySyncCount = 0;
  const notices: RollcallAlignmentSummary['notices'] = [];
  for (const sd of opts.rollcallSyncDocs) {
    if (!activeSet.has(sd.walletPersonId) || !intervalsOverlap(sd.startAt, sd.endAt, dayStartIso, dayEndIso)) continue;
    if (sd.state === 'ACTIVE' || sd.state === 'AMENDED') {
      if (sd.rollcallStatus === 'LEAVE' || sd.rollcallStatus === 'OFFICIAL') activeLeaveSyncCount++;
      else if (sd.rollcallStatus === 'NIGHT_PASS') activeNightPassSyncCount++;
      else if (sd.rollcallStatus === 'NIGHT_STAY') activeNightStaySyncCount++;
    }
    if ((sd.state === 'AMENDED' || sd.state === 'CANCELLED') && sd.notice) {
      notices.push({ syncId: sd.syncId, state: sd.state, notice: sd.notice });
    }
  }

  return {
    focusDate: opts.focusDate, manning, departBatches: rawBatches.departBatches,
    cancelEarlyDepartCount, totalDepartingCount, returnBatches, totalReturningCount, checkedReturnCount,
    allDayAway: rawBatches.allDayAway, outings, nightPasses, nightStays, dutyNightOutBans, inCampGroups, inCampList,
    rollcallAlignment: {
      activeLeaveSyncCount, activeNightPassSyncCount, activeNightStaySyncCount,
      amendedOrCancelledNoticeCount: notices.length, notices,
      overnightInCampCount: Math.max(0, (manning?.inCampTotal ?? inCampList.length) - nightStays.length),
    },
  };
}

/** 建立全連週份放假一覽表（支援不限人數動態篩選：姓名搜尋、排組、官士兵階級、休假／留守狀態） */
export function buildDutyWeeklyMatrix(opts: {
  weekMon: YMD;
  activeRoster: readonly PublicRosterEntry[];
  mergedSlots: readonly MergedDutySlot[];
  searchQuery?: string;
  departmentFilter?: string;
  tierFilter?: RankTier | 'ALL';
  statusFilter?: 'ALL' | 'HAS_LEAVE' | 'STAYBEHIND';
}): WeeklyPersonOverviewRow[] {
  const days = weekDaysOf(opts.weekMon);
  const weekEnd = days[6];
  const nameByPid = new Map(opts.activeRoster.map((r) => [r.personId, r.personDisplayName]));
  const q = (opts.searchQuery ?? '').trim().toLowerCase();
  const dept = opts.departmentFilter ?? 'ALL';
  const tier = opts.tierFilter ?? 'ALL';
  const stFilter = opts.statusFilter ?? 'ALL';

  const rows: WeeklyPersonOverviewRow[] = [];
  for (const person of opts.activeRoster) {
    if (person.employmentStatus !== 'ACTIVE') continue;
    if (dept !== 'ALL' && person.department !== dept) continue;
    if (tier !== 'ALL' && person.rankTier !== tier) continue;
    if (q && !person.personDisplayName.toLowerCase().includes(q) && !person.department.toLowerCase().includes(q)) continue;

    const mySlots = opts.mergedSlots.filter(
      (s) => s.personId === person.personId && (
        s.weekStart === opts.weekMon
        || (s.mode === 'LEAVE' && s.leaveStartDate && s.leaveEndDate && s.leaveStartDate <= weekEnd && s.leaveEndDate >= opts.weekMon)
        || s.staybehindDates.some((d) => d >= opts.weekMon && d <= weekEnd)
      ),
    );
    const dayCells = days.map((dt) => {
      const sb = mySlots.find((s) => s.mode === 'STAYBEHIND' && s.staybehindDates.includes(dt));
      if (sb) return { date: dt, state: 'STAYBEHIND' as const, shortTag: '留' };
      const lv = mySlots.find((s) => isPersonOnLeaveOnDate(s, dt));
      if (lv) return { date: dt, state: 'LEAVE' as const, shortTag: isOfficialOn(lv, dt) ? '公' : lv.cancelEarlyLeaveApplied && dt === lv.leaveStartDate ? '08放' : '休' };
      return { date: dt, state: 'IN_CAMP' as const, shortTag: mySlots.some((s) => hourlyOn(s, dt)) ? '時' : '營' };
    });
    const hourly = mySlots.filter((s) => days.some((d) => hourlyOn(s, d))).map((s) => ({ date: s.leaveStartDate!, clock: hourlyClock(s), official: Boolean(s.officialDates?.length), reason: s.officialReason }));
    const leaveSpans = mySlots.filter((s) => s.mode === 'LEAVE' && !isHourlyAway(s)).map((s) => ({
      id: s.id, reason: s.officialReason,
      spanText: s.startAt && s.endAt ? `${formatShortIso(s.startAt)}～${formatShortIso(s.endAt)}` : `${s.leaveStartDate}～${s.leaveEndDate}`,
      batchLabel: s.officialOnly ? '洽公' : s.batchLabel, is0800Warning: s.cancelEarlyLeaveApplied,
      deputyName: s.dutyDeputyId ? (nameByPid.get(s.dutyDeputyId) ?? null) : null,
    }));
    const stayReasons = [...new Set(mySlots.filter((s) => s.mode === 'STAYBEHIND').map((s) => s.staybehindReason || '假日留守'))];

    if (stFilter === 'HAS_LEAVE' && leaveSpans.length === 0) continue;
    if (stFilter === 'STAYBEHIND' && stayReasons.length === 0) continue;
    rows.push({ person, dayCells, leaveSpans, stayReasons, hourly });
  }
  return rows;
}

/** 產出資安去敏化之一鍵回報文字（不含真實番號、不含手機號碼、不含具體病因或處罰事由） */
export function formatDutyReportText(opts: {
  focusDate: YMD;
  dutyRoleLabel: string | null;
  snapshot: DutyDaySnapshot;
  rosterByPid: ReadonlyMap<string, PublicRosterEntry>;
  rollcallConnected?: boolean;
}): string {
  const { focusDate, dutyRoleLabel, snapshot: s, rosterByPid } = opts;
  const rcConnected = opts.rollcallConnected ?? true;
  const m = s.manning;
  const departSummary = s.departBatches.length === 0 ? '無' : s.departBatches.map((g) => {
    const warnCount = g.items.filter((i) => i.is0800Warning).length;
    return `${g.clock}梯 ${g.items.length}員${warnCount > 0 ? `（含08:00管制${warnCount}員）` : ''}`;
  }).join('、');
  const returnSummary = s.returnBatches.length === 0 ? '無'
    : `${s.returnBatches.map((g) => `${g.clock}梯 ${g.items.length}員`).join('、')}（已清點返營 ${s.checkedReturnCount}/${s.totalReturningCount} 員）`;
  const passNames = s.nightPasses.map((r) => rosterByPid.get(r.personId)?.personDisplayName ?? r.personId).join('、') || '無';
  const stayNames = s.nightStays.map((r) => rosterByPid.get(r.personId)?.personDisplayName ?? r.personId).join('、') || '無';
  const dutyBanNames = s.dutyNightOutBans.map((b) => `${b.personDisplayName}（${b.dutyReason}）`).join('、');
  const dutyBanSummary = s.dutyNightOutBans.length > 0 ? `；因勤務禁止外散宿（留營）${s.dutyNightOutBans.length} 員［${dutyBanNames}］` : '';
  const groupSummary = s.inCampGroups.length === 0 ? '無' : s.inCampGroups.map((g) => `${g.groupLabel} ${g.members.length}員`).join('、');

  return [
    `【休假勤務與在營留守統計回報】`,
    `日期：${focusDate}（週${dowLabel(focusDate)}）${dutyRoleLabel ? `｜回報職別：${dutyRoleLabel}` : ''}`,
    `一、全連應到現員：${m.totalActive} 員（軍官 ${m.byTier.OFFICER.total}、士官 ${m.byTier.NCO.total}、士兵 ${m.byTier.ENLISTED.total}）`,
    `二、當日休假與在營實到：休假 ${m.onLeaveTotal} 員｜在營留守 ${m.inCampTotal} 員（軍官 ${m.byTier.OFFICER.inCamp}、士官 ${m.byTier.NCO.inCamp}、士兵 ${m.byTier.ENLISTED.inCamp}）`,
    `三、今日放／收假梯次：放假離營 ${s.totalDepartingCount} 員［${departSummary}］；收假返營 ${s.totalReturningCount} 員［${returnSummary}］`,
    `四、今晚外散／外宿：外散（當晚收）${s.nightPasses.length} 員［${passNames}］；外宿（隔日早收）${s.nightStays.length} 員［${stayNames}］${dutyBanSummary}；夜點名留宿營區 ${s.rollcallAlignment.overnightInCampCount} 員`,
    `五、在營留守編組：${groupSummary}`,
    rcConnected
      ? `六、點名簿同步對齊：休假 ${s.rollcallAlignment.activeLeaveSyncCount} 筆、外散 ${s.rollcallAlignment.activeNightPassSyncCount} 筆、外宿 ${s.rollcallAlignment.activeNightStaySyncCount} 筆（單向提示，不覆蓋人工點名）`
      : `六、點名簿同步狀態：尚未連接點名簿（由休假存摺依在職現員與已核定假表獨立統計）`,
  ].join('\n');
}
