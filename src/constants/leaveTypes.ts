import type { LeaveType, PunishmentType, ResidenceZone, RankTier, AccountRole, SixTierRole } from '../types/models';

export type CarryClass = 'RESET' | 'CARRY' | 'EVENT_DEADLINE' | 'NONE';

export interface LeaveTypeMeta {
  label: string;
  carryClass: CarryClass;
  /** 是否為計日休假假別（外散／外宿屬點名同步福利狀態，不列入休假日數假別表） */
  isDayLeave: boolean;
}

export const LEAVE_TYPES: Record<LeaveType, LeaveTypeMeta> = {
  COMFORT: { label: '慰勞假', carryClass: 'RESET', isDayLeave: true },
  COMPENSATORY: { label: '補假', carryClass: 'CARRY', isDayLeave: true },
  ADVANCE: { label: '預假', carryClass: 'CARRY', isDayLeave: true },
  HONOR: { label: '榮譽假', carryClass: 'CARRY', isDayLeave: true },
  OFFICIAL: { label: '公假', carryClass: 'NONE', isDayLeave: true },
  TRAINING_END: { label: '結訓假', carryClass: 'NONE', isDayLeave: true },
  INDIGENOUS: { label: '歲時祭儀假', carryClass: 'RESET', isDayLeave: true },
  PERSONAL: { label: '事假', carryClass: 'RESET', isDayLeave: true },
  FAMILY_CARE: { label: '家庭照顧假', carryClass: 'RESET', isDayLeave: true },
  MENTAL_HEALTH: { label: '身心調適假', carryClass: 'RESET', isDayLeave: true },
  SICK: { label: '病假', carryClass: 'RESET', isDayLeave: true },
  MENSTRUAL: { label: '生理假', carryClass: 'RESET', isDayLeave: true },
  MARRIAGE: { label: '婚假', carryClass: 'EVENT_DEADLINE', isDayLeave: true },
  BEREAVEMENT: { label: '喪假', carryClass: 'EVENT_DEADLINE', isDayLeave: true },
  MATERNITY: { label: '產假', carryClass: 'EVENT_DEADLINE', isDayLeave: true },
  PRENATAL: { label: '產檢假', carryClass: 'EVENT_DEADLINE', isDayLeave: true },
  PATERNITY: { label: '陪產檢及陪產假', carryClass: 'EVENT_DEADLINE', isDayLeave: true },
  NIGHT_PASS: { label: '外散', carryClass: 'NONE', isDayLeave: false },
  NIGHT_STAY: { label: '外宿', carryClass: 'NONE', isDayLeave: false },
};

export const LEAVE_TYPE_KEYS = Object.keys(LEAVE_TYPES) as LeaveType[];
export const DAY_LEAVE_TYPE_KEYS = LEAVE_TYPE_KEYS.filter((k) => LEAVE_TYPES[k].isDayLeave);

/** 匯入時接受的中文／英文假別名稱 */
export function parseLeaveType(input: string): LeaveType | null {
  const s = input.trim();
  if (!s) return null;
  const upper = s.toUpperCase();
  if ((LEAVE_TYPE_KEYS as string[]).includes(upper)) return upper as LeaveType;
  const hit = LEAVE_TYPE_KEYS.find((k) => LEAVE_TYPES[k].label === s || LEAVE_TYPES[k].label.replace('假', '') === s);
  if (hit) return hit;
  const aliases: Record<string, LeaveType> = { 慰假: 'COMFORT', 祭儀假: 'INDIGENOUS', 家照假: 'FAMILY_CARE', 陪產假: 'PATERNITY' };
  return aliases[s] ?? null;
}

export const PUNISHMENT_LABELS: Record<PunishmentType, { label: string; icon: string; unit: string }> = {
  CONFINEMENT: { label: '禁足', icon: '🔴', unit: '日' },
  CANCEL_EARLY_LEAVE: { label: '取消提早假', icon: '🟠', unit: '次' },
  BAN_NIGHTOUT: { label: '禁止外散宿', icon: '🟡', unit: '日' },
};

export const PUNISHMENT_QUICK_DAYS = [7, 30, 90, 180, 360] as const;

export const RESIDENCE_LABELS: Record<ResidenceZone, string> = {
  LOCAL_COUNTY: '駐地縣市',
  NEARBY_COUNTY: '鄰近縣市',
  FAR_COUNTY: '其他縣市',
};

export const RANK_TIER_LABELS: Record<RankTier, string> = { OFFICER: '軍官', NCO: '士官', ENLISTED: '士兵' };

export const ROLE_LABELS: Record<SixTierRole, string> = {
  commander: '連長',
  manager: '管理者',
  sub_manager: '副管理者',
  hr: '假參',
  duty_officer: '值星官',
  duty_nco: '值星班長',
  member: '一般使用者',
};

export const ASSIGNABLE_ROLES: AccountRole[] = ['commander', 'manager', 'sub_manager', 'hr', 'member'];

export const RANKS = [
  '上將', '中將', '少將', '上校', '中校', '少校', '上尉', '中尉', '少尉',
  '一等士官長', '二等士官長', '三等士官長', '上士', '中士', '下士',
  '上等兵', '一等兵', '二等兵', '上兵', '一兵', '二兵',
] as const;

export function rankTierOf(rank: string): RankTier | null {
  if (/(將|校|尉)$/.test(rank)) return 'OFFICER';
  if (/(士官長|上士|中士|下士)$/.test(rank)) return 'NCO';
  if (/兵$/.test(rank)) return 'ENLISTED';
  return null;
}

export const ACTIVATION_TTL_HOURS_DEFAULT = 72;
export const ACTIVATION_TTL_HOURS_MAX = 168;
export const AUTH_EMAIL_DOMAIN = 'leave-wallet.invalid';
export const MIN_PASSWORD_LENGTH = 8;

/** 公假（洽公）沒有額度可扣：時數只記錄，不進零碎池、不折算半日、不月結 */
export const usesFragmentPool = (t: LeaveType): boolean => t !== 'OFFICIAL';
