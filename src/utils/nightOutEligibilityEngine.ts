import type {
  DutyRoster, PersonProfile, Personnel, PublicCalendarEntry, Punishment, WeeklyScheduleEntry, YMD,
} from '../types/models';
import { resolveEffectiveProfile } from './effectiveProfileResolver';
import { isPersonOnLeaveOnDate } from './manningCalculator';
import { isDateInConfinement, isDateNightOutBanned } from './overlapAndDeputyChecker';
import { getRegularHolidayInfo } from './nationalHolidays';
import { addDaysYmd, isValidYmd, startOfWeekMonday } from './taipeiTime';

/**
 * 今日外散／外宿資格判定引擎：
 * 1. 免逐人申請、免等核定：沿用各身分別（軍官／士官／志願役士兵／義務役）與已核定外散宿資格，符合者預設「今日可實施」。
 * 2. 連長禁止優先：連長全連／依身分別管制令或個人禁足／禁止外散宿處分永遠最優先覆寫。
 * 3. 純資格顯示（今天可不可以）：不寫入假單、不自動把符合資格人員記為已離營，不覆蓋點名簿在營狀態。
 */
export type NightOutIdentityGroup = 'OFFICER' | 'NCO' | 'VOLUNTEER_ENLISTED' | 'CONSCRIPT';

export const NIGHTOUT_IDENTITY_GROUPS: readonly NightOutIdentityGroup[] = [
  'OFFICER',
  'NCO',
  'VOLUNTEER_ENLISTED',
  'CONSCRIPT',
];

export const NIGHTOUT_IDENTITY_META: Record<
  NightOutIdentityGroup,
  { label: string; shortLabel: string; ruleSummary: string }
> = {
  OFFICER: {
    label: '軍官',
    shortLabel: '軍官',
    ruleSummary: '在營且無留守／值星／休假／管制時預設可外散（18:00～24:00）；已核定外宿資格者預設可外宿（18:00～隔日 07:30）。',
  },
  NCO: {
    label: '士官',
    shortLabel: '士官',
    ruleSummary: '在營且無留守／值星／休假／管制時預設可外散（18:00～24:00）；已核定外宿資格者預設可外宿（18:00～隔日 07:30）。',
  },
  VOLUNTEER_ENLISTED: {
    label: '志願役士兵',
    shortLabel: '志願士兵',
    ruleSummary: '在營且無留守／休假／管制時預設可外散（18:00～24:00）；已核定外宿資格者預設可外宿（未核定前保底僅外散）。',
  },
  CONSCRIPT: {
    label: '義務役',
    shortLabel: '義務役',
    ruleSummary: '在營且無留守／休假／管制時預設可外散（18:00～24:00）；義務役身分別依規不開放平日外宿。',
  },
};

export type NightOutBanLevel = 'NONE' | 'BAN_STAY_ONLY' | 'BAN_ALL';

export const NIGHTOUT_BAN_LEVEL_LABELS: Record<NightOutBanLevel, string> = {
  NONE: '依身分別預設開放',
  BAN_STAY_ONLY: '禁止外宿（僅可外散）',
  BAN_ALL: '全面禁止外散與外宿',
};

export interface CommanderNightOutPolicy {
  unitBanLevel: NightOutBanLevel;
  groupBanLevels: Record<NightOutIdentityGroup, NightOutBanLevel>;
  startDate: YMD;
  endDate: YMD;
  reason: string;
}

export function defaultNightOutPolicy(today: YMD = '2026-01-01'): CommanderNightOutPolicy {
  return {
    unitBanLevel: 'NONE',
    groupBanLevels: {
      OFFICER: 'NONE',
      NCO: 'NONE',
      VOLUNTEER_ENLISTED: 'NONE',
      CONSCRIPT: 'NONE',
    },
    startDate: today,
    endDate: today,
    reason: '',
  };
}

const BAN_RANK: Record<NightOutBanLevel, number> = {
  NONE: 0,
  BAN_STAY_ONLY: 1,
  BAN_ALL: 2,
};

export function stricterBanLevel(a: NightOutBanLevel, b: NightOutBanLevel): NightOutBanLevel {
  return BAN_RANK[a] >= BAN_RANK[b] ? a : b;
}

export function resolveNightOutIdentityGroup(
  profile: Pick<PersonProfile, 'rankTier' | 'serviceType'>,
): NightOutIdentityGroup {
  if (profile.serviceType === 'CONSCRIPT') return 'CONSCRIPT';
  if (profile.rankTier === 'OFFICER') return 'OFFICER';
  if (profile.rankTier === 'NCO') return 'NCO';
  return 'VOLUNTEER_ENLISTED';
}

export function isPolicyActiveOnDate(policy: CommanderNightOutPolicy | null | undefined, date: YMD): boolean {
  if (!policy || !isValidYmd(policy.startDate) || !isValidYmd(policy.endDate)) return false;
  const hasAnyBan = policy.unitBanLevel !== 'NONE'
    || NIGHTOUT_IDENTITY_GROUPS.some((g) => (policy.groupBanLevels?.[g] ?? 'NONE') !== 'NONE');
  return hasAnyBan && date >= policy.startDate && date <= policy.endDate;
}

export type DutyNightOutSetterLabel = '連長' | '假參' | '值星官' | '值星班長';

export const DUTY_NIGHTOUT_REASON_PRESETS = [
  '夜哨衛兵',
  '戰備待命班',
  '械彈／軍械勤務',
  '夜間公差勤務',
  '專案勤務留營',
] as const;

export interface DutyNightOutBan {
  banId: string;
  date: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  active: boolean;
  dutyReason: string;
  setByRoleLabel: DutyNightOutSetterLabel;
  /** 設定人姓名（追責任；舊資料可能沒有） */
  setByName?: string;
  /** 待連長核定的管制變更（非連長操作不可直接改 active，須等連長核定） */
  pendingAction?: 'BAN' | 'RELEASE' | null;
  pendingReason?: string;
  pendingByLabel?: DutyNightOutSetterLabel | '';
  pendingByName?: string;
  pendingByUid?: string | null;
}

export interface TodayNightOutEvaluation {
  personId: string;
  identityGroup: NightOutIdentityGroup;
  identityLabel: string;
  tierBadgeText: string;
  canNightPass: boolean;
  canNightStay: boolean;
  blockedByCommander: boolean;
  blockedByDutyBan: boolean;
  /** 今晚外散宿名單尚待連長核定 */
  awaitingDayApproval?: boolean;
  onLeaveToday: boolean;
  /** 週休二日／國定假日預設休假（非個人假單）：顯示用標籤，如「週末例假」「元旦」 */
  restDayLabel?: string;
  onDutyOrStaybehindToday: boolean;
  reasons: string[];
}

export function evaluateTodayNightOutEligibility(opts: {
  today: YMD;
  nowMs?: number;
  person: Personnel;
  punishments: readonly Punishment[];
  schedules?: readonly WeeklyScheduleEntry[];
  publicCalendar?: readonly PublicCalendarEntry[];
  duty?: DutyRoster | null;
  policy?: CommanderNightOutPolicy | null;
  dutyBan?: DutyNightOutBan | null;
  /** 連長／假參指定當日「只能外散」：即便具外宿資格也改為外散 */
  passOnlyDirective?: { reason: string; setByRoleLabel: string } | null;
  /** 今晚外散宿名單尚未經連長核定（值星／假參呈報 → 連長核定後才放行）；未傳＝不管制 */
  awaitingDayApproval?: boolean;
}): TodayNightOutEvaluation {
  const { today, person } = opts;
  const eff = resolveEffectiveProfile(person);
  const identityGroup = resolveNightOutIdentityGroup(eff);
  const identityLabel = NIGHTOUT_IDENTITY_META[identityGroup].label;
  const tierBadgeText = identityGroup === 'CONSCRIPT'
    ? '義務役（僅適用外散）'
    : !eff.isApproved
      ? '待連長核定（保底僅外散）'
      : eff.nightOutTier === 'STAY_ELIGIBLE'
        ? '已核定具外宿資格'
        : '已核定僅外散';

  if (person.employmentStatus !== 'ACTIVE') {
    return {
      personId: person.personId, identityGroup, identityLabel, tierBadgeText,
      canNightPass: false, canNightStay: false, blockedByCommander: false, blockedByDutyBan: false,
      onLeaveToday: false, onDutyOrStaybehindToday: false,
      reasons: ['此人員目前已調出／退伍封存，不在營。'],
    };
  }

  const reasons: string[] = [];
  const myPunishments = opts.punishments.filter((p) => p.personId === person.personId);
  const inConfinement = isDateInConfinement(today, myPunishments);
  const inPersonalBan = isDateNightOutBanned(today, myPunishments);

  const policyActive = isPolicyActiveOnDate(opts.policy, today);
  const unitBan: NightOutBanLevel = policyActive ? (opts.policy!.unitBanLevel ?? 'NONE') : 'NONE';
  const groupBan: NightOutBanLevel = policyActive ? (opts.policy!.groupBanLevels?.[identityGroup] ?? 'NONE') : 'NONE';
  const effectivePolicyBan = stricterBanLevel(unitBan, groupBan);
  const policyReasonNote = opts.policy?.reason?.trim() ? `（${opts.policy.reason.trim()}）` : '';

  // 1. 連長禁止優先（全連／身分別管制 ＋ 個人禁足／禁止外散宿處分）
  let passBannedByCmd = false;
  let stayBannedByCmd = false;

  if (effectivePolicyBan === 'BAN_ALL') {
    passBannedByCmd = true;
    stayBannedByCmd = true;
    reasons.push(
      unitBan === 'BAN_ALL'
        ? `🚫 連長管制（禁止優先）：今日全連禁止外散與外宿${policyReasonNote}`
        : `🚫 連長管制（禁止優先）：今日「${identityLabel}」禁止外散與外宿${policyReasonNote}`,
    );
  } else if (effectivePolicyBan === 'BAN_STAY_ONLY') {
    stayBannedByCmd = true;
    reasons.push(
      unitBan === 'BAN_STAY_ONLY'
        ? `🚫 連長管制（禁止優先）：今日全連禁止外宿（開放符合資格者外散）${policyReasonNote}`
        : `🚫 連長管制（禁止優先）：今日「${identityLabel}」禁止外宿（開放符合資格者外散）${policyReasonNote}`,
    );
  }

  if (inConfinement) {
    passBannedByCmd = true;
    stayBannedByCmd = true;
    const conf = myPunishments.find((p) => p.status === 'ACTIVE' && p.type === 'CONFINEMENT');
    reasons.push(`🔴 連長下達個人「禁足」管制期間（禁止優先），不可外散、不可外宿${conf?.reason?.trim() ? `｜事由：${conf.reason.trim()}` : ''}`);
  }
  if (inPersonalBan) {
    passBannedByCmd = true;
    stayBannedByCmd = true;
    // 讓本人看得到為何被禁、禁到哪天（事由本人存摺本來就看得到）
    const ban = myPunishments.find((p) => p.status === 'ACTIVE' && p.type === 'BAN_NIGHTOUT' && p.endDate !== null && today >= p.startDate && today <= p.endDate);
    const why = ban?.reason?.trim() ? `｜事由：${ban.reason.trim()}` : '';
    const until = ban?.endDate ? `｜至 ${ban.endDate.slice(5).replace('-', '/')} 止` : '';
    reasons.push(`🟡 連長下達個人「禁止外散宿」管制期間（禁止優先），不可外散、不可外宿${why}${until}`);
  }

  const blockedByCommander = passBannedByCmd || stayBannedByCmd;

  // 2. 當日休假／留守／值星執勤狀態
  const approvedSchedules = (opts.schedules ?? []).filter(
    (s) => s.personId === person.personId && s.status === 'APPROVED',
  );
  const publishedCal = (opts.publicCalendar ?? []).filter(
    (c) => c.personId === person.personId && c.state === 'PUBLISHED',
  );

  const onApprovedLeaveToday = approvedSchedules.some((s) => isPersonOnLeaveOnDate(s, today))
    || publishedCal.some((c) => isPersonOnLeaveOnDate(c, today));

  const weekMon = startOfWeekMonday(today);
  const onStaybehindToday = approvedSchedules.some((s) => {
    if (s.mode !== 'STAYBEHIND') return false;
    const dates = s.staybehindDates?.length ? s.staybehindDates : [addDaysYmd(s.weekStart, 5), addDaysYmd(s.weekStart, 6)];
    return dates.includes(today) || (s.staybehindDates === undefined && s.weekStart === weekMon);
  }) || publishedCal.some((c) => c.mode === 'STAYBEHIND' && (c.staybehindDates ?? []).includes(today));

  // 值星官／值星班長改為固定身分（可多人），身分本身不代表當天執勤，不再據此擋外散宿；當天留守仍照擋
  const onDutyToday = false;
  const onDutyOrStaybehindToday = onStaybehindToday || onDutyToday;

  const activeDutyBan = opts.dutyBan && opts.dutyBan.active && opts.dutyBan.date === today && opts.dutyBan.personId === person.personId
    ? opts.dutyBan
    : null;
  const blockedByDutyBan = activeDutyBan !== null;

  // 週休二日／國定假日預設全員休假中；排留守（例假留守禁止出營）、禁足或當日勤務禁止者除外
  const restInfo = getRegularHolidayInfo(today);
  const restDayDefaultLeave = restInfo !== null && !onApprovedLeaveToday && !onStaybehindToday && !inConfinement && !blockedByDutyBan;
  const onLeaveToday = onApprovedLeaveToday || restDayDefaultLeave;
  const restDayLabel = restDayDefaultLeave ? restInfo.detailLabel : undefined;
  if (activeDutyBan) {
    reasons.push(
      `🛡️ 當日因勤務禁止外散／外宿（${activeDutyBan.setByRoleLabel}${activeDutyBan.setByName ? ` ${activeDutyBan.setByName}` : ''}設定・勤務：${activeDutyBan.dutyReason}）：今日須留營執勤（在營，不算已離營），不可外散、不可外宿`,
    );
  }

  if (passBannedByCmd || blockedByDutyBan) {
    return {
      personId: person.personId, identityGroup, identityLabel, tierBadgeText,
      canNightPass: false, canNightStay: false, blockedByCommander, blockedByDutyBan,
      onLeaveToday, restDayLabel, onDutyOrStaybehindToday, reasons,
    };
  }

  if (onLeaveToday) {
    reasons.push(restDayLabel
      ? `今日為${restDayLabel}，預設全員休假中，不適用外散／外宿（排留守者例外：禁止出營）`
      : '今日已排定正式休假離營，不適用當晚外散／外宿');
    return {
      personId: person.personId, identityGroup, identityLabel, tierBadgeText,
      canNightPass: false, canNightStay: false, blockedByCommander, blockedByDutyBan: false,
      onLeaveToday: true, restDayLabel, onDutyOrStaybehindToday, reasons,
    };
  }

  if (onDutyOrStaybehindToday) {
    reasons.push(onDutyToday ? '當期值星官／值星班長執勤中，須留營不可外散／外宿' : '今日排定假日留守：例假留守禁止出營，不可外散／外宿');
    return {
      personId: person.personId, identityGroup, identityLabel, tierBadgeText,
      canNightPass: false, canNightStay: false, blockedByCommander, blockedByDutyBan: false,
      onLeaveToday: false, onDutyOrStaybehindToday: true, reasons,
    };
  }

  // 3. 沿用各身分別預設適用規則（無須逐人申請或等連長核定）
  const canNightPass = true;
  let canNightStay = false;

  if (stayBannedByCmd) {
    canNightStay = false;
    reasons.push('今日仍符合身分別外散資格（18:00～24:00），預設可實施外散');
  } else if (identityGroup === 'CONSCRIPT') {
    canNightStay = false;
    reasons.push('符合義務役在營規則：預設可外散（18:00～24:00）；義務役身分別不開放平日外宿');
  } else if (!eff.isApproved) {
    canNightStay = false;
    reasons.push('基本資料待連長核定：依保底規則預設可外散（18:00～24:00），核定前暫無外宿資格');
  } else if (eff.nightOutTier === 'STAY_ELIGIBLE') {
    canNightStay = true;
    reasons.push(`符合「${identityLabel}・已核定外宿資格」適用規則：預設可外散（18:00～24:00）或外宿（18:00～隔日 07:30），免逐人申請`);
  } else {
    canNightStay = false;
    reasons.push(`符合「${identityLabel}・僅外散」適用規則：預設可外散（18:00～24:00）；未具外宿資格`);
  }

  const dir = opts.passOnlyDirective;
  if (dir) {
    canNightStay = false;
    reasons.unshift(`📋 ${dir.setByRoleLabel}指定今日外散（18:00～24:00 收），不可外宿${dir.reason.trim() ? `｜事由：${dir.reason.trim()}` : ''}`);
  }
  if (opts.awaitingDayApproval) {
    reasons.unshift('⏳ 今晚外散宿名單待連長核定：值星／假參呈報、連長核定後才可外散／外宿');
    return {
      personId: person.personId, identityGroup, identityLabel, tierBadgeText,
      canNightPass: false, canNightStay: false, blockedByCommander, blockedByDutyBan: false,
      onLeaveToday: false, onDutyOrStaybehindToday: false, reasons, awaitingDayApproval: true,
    };
  }

  return {
    personId: person.personId, identityGroup, identityLabel, tierBadgeText,
    canNightPass, canNightStay, blockedByCommander, blockedByDutyBan: false,
    onLeaveToday: false, onDutyOrStaybehindToday: false, reasons,
  };
}
