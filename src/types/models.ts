import type { StaybehindConflict, StaybehindConflictDecision } from './staybehindConflict';
// 休假存摺 App — 核心資料模型（對應 SPEC.md §6，並依 Phase 1 指示調整）
// 調整說明：
// 1. 人員以不隨姓名變動的 personId 為主鍵；手機僅作登入帳號，不再當文件 ID。
// 2. 帳號角色（常設職）與輪替值星職分離：值星由 lw_duty/current 指派，換班不換帳號。
// 3. 所有集合以 lw_ 為前綴，避免與共用資料庫中點名簿 App 的 roster/reports/history 衝突。

export type AccountRole = 'commander' | 'manager' | 'sub_manager' | 'hr' | 'member';
export type DutyRole = 'duty_officer' | 'duty_nco';
/** 六級角色（值星官與值星班長合併為同一級） */
export type SixTierRole = AccountRole | DutyRole;

export type EmploymentStatus = 'ACTIVE' | 'ARCHIVED_TRANSFERRED' | 'ARCHIVED_DISCHARGED';
export type RankTier = 'OFFICER' | 'NCO' | 'ENLISTED';
export type ServiceType = 'VOLUNTEER' | 'CONSCRIPT';
export type Gender = 'MALE' | 'FEMALE';
export type ResidenceZone = 'LOCAL_COUNTY' | 'NEARBY_COUNTY' | 'FAR_COUNTY';
export type NightOutTier = 'PASS_ONLY' | 'STAY_ELIGIBLE';
export type ApprovalStatus = 'APPROVED' | 'PENDING' | 'REJECTED';
export type CreatedByMode = 'COMMANDER_BOOTSTRAP' | 'COMMANDER_DIRECT' | 'HR_PROXY' | 'INVITE_SELF' | 'SEED';

/** YYYY-MM-DD（台灣日曆日） */
export type YMD = string;
export interface PersonProfile {
  name: string;
  rank: string;
  rankTier: RankTier;
  serviceType: ServiceType;
  department: string;
  gender: Gender;
  isIndigenous: boolean;
  /** 本人原住民族別（法定 17 族或「未註記族別」） */
  indigenousTribe: string | null;
  /** 父或母原住民族別 1（選填；依國軍休請假作業規定第五點，可擇父母所屬民族歲時祭儀申請） */
  parentTribe?: string | null;
  /** 父或母原住民族別 2（選填；父母不同族時可並記） */
  parentTribe2?: string | null;
  /** 配偶原住民族別（選填；依國軍休請假作業規定第五點，可擇配偶所屬民族歲時祭儀申請） */
  spouseTribe?: string | null;
  residenceZone: ResidenceZone;
  expectedDischargeDate: YMD;
  commissionDate: YMD | null;
  nightOutTier: NightOutTier;
}

export interface Personnel {
  personId: string;
  /** 點名簿 roster/{personId} 的文件 ID；姓名變更不影響對應 */
  rollcallPersonId: string | null;
  phone: string;
  employmentStatus: EmploymentStatus;
  submittedProfile: PersonProfile;
  approvedProfile: PersonProfile | null;
  approvalStatus: ApprovalStatus;
  createdByMode: CreatedByMode;
  createdBy: string;
  accountUid: string | null;
  mustRefillBalancesOnReturn: boolean;
  /** 調出後回鍋復歸生效日（計算復歸當年已用假數時，只採計復歸生效日以後之新假單，不把調離前舊假重複扣入新攜入額度） */
  returnResetDate?: YMD | null;
}

export interface Account {
  uid: string;
  personId: string;
  role: AccountRole;
  phone: string;
  activationCode: string;
  disabled: boolean;
}

/** SHARED_REGISTER＝全連共用邀請碼：期限內不限人數，不標記 usedBy，時間到自動失效 */
export type ActivationType = 'BOOTSTRAP_COMMANDER' | 'PERSON_BOUND' | 'SELF_REGISTER' | 'SHARED_REGISTER';

export interface Activation {
  code: string;
  type: ActivationType;
  personId: string | null;
  phone: string | null;
  grantRole: 'member' | 'commander';
  expiresAtMs: number;
  usedBy: string | null;
  /** 使用時間（毫秒；未使用為 null） */
  usedAtMs?: number | null;
  revoked: boolean;
  createdBy: string;
}

/** 值星身分（固定、可多人）：有就開值星看板，沒有就收回；與帳號角色分離，不換帳號不改密碼 */
export interface DutyRoster {
  dutyOfficerUids: string[];
  dutyOfficerPersonIds: string[];
  dutyNcoUids: string[];
  dutyNcoPersonIds: string[];
  validFromMs: number;
  validUntilMs: number;
}

export type LeaveType =
  | 'COMFORT' | 'COMPENSATORY' | 'ADVANCE' | 'HONOR' | 'OFFICIAL' | 'TRAINING_END'
  | 'INDIGENOUS' | 'PERSONAL' | 'FAMILY_CARE' | 'MENTAL_HEALTH' | 'SICK' | 'MENSTRUAL'
  | 'MARRIAGE' | 'BEREAVEMENT' | 'MATERNITY' | 'PRENATAL' | 'PATERNITY'
  | 'NIGHT_PASS' | 'NIGHT_STAY';

export type HistoryKind = 'SUMMARY' | 'DETAIL';

/** 歷史補登（如 2026）：休假只計日數不計次數；SUMMARY 存年度日數合計，DETAIL 存實際起訖日與日數 */
export interface HistoryEntry {
  id: string;
  personId: string;
  year: number;
  leaveType: LeaveType;
  kind: HistoryKind;
  /** 休假日數（0.5 的倍數；請 3 天即記 3） */
  days: number;
  startDate: YMD | null;
  endDate: YMD | null;
  note: string;
  source: 'MANUAL' | 'IMPORT' | 'SEED';
}

export interface CarryIn {
  compensatory: number;
  honor: number;
  advanceDebt: number;
}

export type CarryInSource = 'CARRYOVER_CONFIRMED' | 'TRANSFER_IN' | null;

/** 年度期初額度（依年度獨立存放，與歷史補登分開） */
export interface OpeningBalance {
  personId: string;
  year: number;
  comfortQuota: number;
  carryIn: CarryIn;
  carryInSource: CarryInSource;
  status: ApprovalStatus;
}

export type CarryoverStatus = 'PROPOSED' | 'CONFIRMED' | 'REJECTED';

/** 跨年結轉提案：只有 CONFIRMED 的才寫入下一年度期初 */
export interface CarryoverProposal {
  id: string;
  personId: string;
  fromYear: number;
  toYear: number;
  proposed: CarryIn;
  basis: string;
  status: CarryoverStatus;
}

export type PunishmentType = 'CONFINEMENT' | 'CANCEL_EARLY_LEAVE' | 'BAN_NIGHTOUT';
export type PunishmentStatus = 'ACTIVE' | 'LIFTED' | 'COMPLETED';

export interface Punishment {
  id: string;
  personId: string;
  type: PunishmentType;
  status: PunishmentStatus;
  reason: string;
  startDate: YMD;
  /** CONFINEMENT / BAN_NIGHTOUT 天數 */
  days: number | null;
  /** BAN_NIGHTOUT 區間迄日（含） */
  endDate: YMD | null;
  /** CANCEL_EARLY_LEAVE 次數 */
  count: number | null;
  remainingCount: number | null;
  executedDays: number;
  liftReason: string | null;
}

export type LeaveRecordStatus = 'PENDING' | 'APPROVED' | 'REJECTED_BY_HR' | 'CANCELLED';

/** 歲時祭儀假適用親屬別（依國軍軍官士官士兵休請假作業規定第五點：本人、父母或配偶） */
export type RitualRelation = 'SELF' | 'PARENT' | 'SPOUSE';

/** 正式假單（依年度歸屬；跨年歲時祭儀假依「公告年度」歸屬額度，排假畫面仍按 startAt/endAt 實際日期顯示） */
export interface LeaveRecord {
  id: string;
  personId: string;
  year: number;
  leaveType: LeaveType;
  startAt: string;
  endAt: string;
  days: number;
  status: LeaveRecordStatus;
  revision: number;
  sourceScheduleId?: string | null;
  /** 歲時祭儀假核准快照：公告更新或更正時不回溯改動已核准假單 */
  ritualNoticeYear?: number | null;
  ritualRelation?: RitualRelation | null;
  ritualTribe?: string | null;
  ritualName?: string | null;
  /** 0.5~3.5 小時零碎請假紀錄（days=0；月底零碎池結算滿 4h 另寫入進位 0.5 日假單） */
  fractionalHours?: number;
  sourceRequestId?: string | null;
}

/** 弟兄回報核銷非例假天數之單筆假別配置 */
export interface LeaveAllocation {
  leaveType: LeaveType;
  days: number;
  reason: string;
  /** 排歲時祭儀假時必填之法定依據快照 */
  ritualRelation?: RitualRelation;
  ritualTribe?: string;
  ritualCeremonyId?: string;
  ritualName?: string;
  /** 跨年度祭儀之額度歸屬公告年度（依國軍規定以公告年度為準） */
  ritualNoticeYear?: number;
  ritualWindowText?: string;
}

/** 固定扣 0.5 日恢復原居住地提早假（補／慰／榮譽假免事由；預假或其他假必填事由） */
export interface EarlyLeaveRestore {
  leaveType: 'COMPENSATORY' | 'COMFORT' | 'HONOR' | 'ADVANCE';
  days: 0.5;
  reason: string;
}

export type WeeklyScheduleMode = 'LEAVE' | 'STAYBEHIND';
export type WeeklyScheduleStatus = 'DRAFT' | 'AWAITING_REPORT' | 'PENDING_HR' | 'REJECTED_BY_HR' | 'PENDING_COMMANDER' | 'APPROVED';
export type ApprovalMode = 'COMMANDER' | 'COMMANDER_DIRECT_OVERRIDE' | 'DELEGATE_MANAGER';

/** 假參每週／月表分梯排表與弟兄假別回報簽核單（相容 {weekStart}_{personId} 與 CAL_* 分梯排表） */
export type { StaybehindConflict, StaybehindConflictDecision };
export interface WeeklyScheduleEntry {
  id: string;
  weekStart: YMD;
  year: number;
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  mode: WeeklyScheduleMode;
  /** 分梯標籤（如「第一梯」、「第二梯」、「假日留守」） */
  batchLabel?: string;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  /** 放假多請半天（前一日提早放：16:00／15:00 改 12:00，其他縣市改 08:00）；收假多請半天由 scheduledDays 推得 */
  headHalfDay?: boolean;
  scheduledDays: number;
  regularHolidayDays: number;
  nonRegularDays: number;
  staybehindDays: number;
  /** 月表批次編入留守時指定之實際留守日期清單 */
  staybehindDates?: YMD[];
  /** 排留守時該員當天已排休之假日（衝突待連長逐筆決定；未決定前不改原排休、不入帳） */
  staybehindConflicts?: StaybehindConflict[];
  /** 連長核定時之逐筆決定（key = 日期）；僅連長於核定時寫入 */
  staybehindConflictDecisions?: Record<YMD, StaybehindConflictDecision>;
  /** 排休被連長核定留守「改為留守」之日期（key = 日期，value = 留守單 id）；這些日期不再算休假、扣假退回存摺 */
  staybehindCancelledDates?: Record<YMD, string>;
  /** 連長整張作廢（狀態為 REJECTED_BY_HR 但不可再重送） */
  voidedByCommander?: boolean;
  staybehindReason: string;
  confinementApplied: boolean;
  cancelEarlyLeaveApplied: boolean;
  restoreEarlyLeave: EarlyLeaveRestore | null;
  allocations: LeaveAllocation[];
  /** 假參批次代填假別者之 uid（代填≠核定，仍須連長核定） */ proxyFilledByUid?: string;
  startAt: string | null;
  endAt: string | null;
  dutyDeputyId: string | null;
  taskNote: string;
  status: WeeklyScheduleStatus;
  rejectionReason: string | null;
  reviewedByHrUid: string | null;
  approvedByUid: string | null;
  approvalMode: ApprovalMode | null;
  isCommanderDirectOverride: boolean;
  /** 連長「核定並公告」之台灣時間 ISO 字串 */
  publishedAt?: string | null;
  revision: number;
}

export interface SystemConfig {
  activationTtlHours: number;
  inviteRegistrationOpen: boolean;
  /** 連長休假／公出不在營時，開放管理者（副連長／輔導長）代理複審准假 */
  commanderDelegating: boolean;
  /** 回報簡訊連隊顯示名稱（由連長於後台自行填寫，避免程式碼寫死番號） */
  unitDisplayName?: string;
}

export type RuleCategory = 'STATUTE' | 'UNIT_RULE' | 'PENDING';

export interface LunarRangeSpec {
  startMonth: number;
  startDay: number;
  endMonth: number;
  endDay: number;
}

/** 原民會公告之單一民族歲時祭儀期間項目 */
export interface RitualCeremonySpec {
  id: string;
  tribe: string;
  name: string;
  /** 公告放假起日（YYYY-MM-DD） */
  startDate: YMD;
  /** 公告放假迄日（YYYY-MM-DD；跨年度祭儀可落在 applicableYear + 1 年初） */
  endDate: YMD;
  /** 是否為跨年度祭儀（額度歸屬依 applicableYear 公告年度為準） */
  isCrossYear?: boolean;
  /** 若原公告為農曆區間（如邵族、撒奇萊雅族），保留農曆定義供核對 */
  lunarSpec?: LunarRangeSpec | null;
}

export type RitualNoticeStatus = 'CONFIRMED' | 'PENDING_REVIEW';

/** 各年度原民會歲時祭儀正式公告與更正紀錄（lw_ritual_notices/{applicableYear}） */
export interface RitualYearNotice {
  applicableYear: number;
  status: RitualNoticeStatus;
  title: string;
  docNumber: string;
  sourceName: string;
  sourceUrl: string;
  portalUrl: string;
  publishedDate: YMD;
  sourceUpdatedAt: string;
  syncedAt: string;
  confirmedAt: string | null;
  confirmedBy: string | null;
  /** 原民會公告事項三：是否適用放假日期前後一日之工作日 */
  includeAdjacentWorkday: boolean;
  isAmendment: boolean;
  amendmentNote: string;
  version: number;
  ceremonies: RitualCeremonySpec[];
  /** 追蹤到更新／更正但尚待假參核對之候選公告（核對確認前保留原 ceremonies 生效） */
  pendingCandidate?: Omit<RitualYearNotice, 'pendingCandidate'> | null;
}

export interface DiscoveredRitualBulletin {
  bulletinId: string;
  applicableYear: number | null;
  title: string;
  categoryText: string;
  publishedDate: YMD;
  updatedAtText: string;
  detailUrl: string;
  isAmendment: boolean;
  summary: string;
  attachmentUrls: string[];
}

export interface RitualSyncMeta {
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  lastCheckStatus: 'IDLE' | 'OK' | 'FAILED';
  lastError: string | null;
  checkIntervalHours: number;
  discoveredBulletins: DiscoveredRitualBulletin[];
  lastSyncSource?: 'BACKEND_SCHEDULE' | 'BACKEND_MANUAL' | 'CLIENT_FALLBACK';
}

export * from './comfortAndCalendarModels';
export * from './phase3Models';
