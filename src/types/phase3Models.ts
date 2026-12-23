import type {
  ApprovalMode, CarryIn, LeaveType, RankTier, RitualRelation, WeeklyScheduleMode, YMD,
} from './models';

/** 扣 0.5 日折抵取消提早假或禁止外散宿（補／慰／榮譽假免事由；預假必填事由且退伍欠假警告時鎖死） */
export type OffsetDeductionLeaveType = 'COMPENSATORY' | 'COMFORT' | 'HONOR' | 'ADVANCE';

export interface PunishmentHalfDayOffset {
  targetPunishmentType: 'CANCEL_EARLY_LEAVE' | 'BAN_NIGHTOUT';
  deductLeaveType: OffsetDeductionLeaveType;
  days: 0.5;
  reason: string;
}

export type LeaveRequestStatus =
  | 'PENDING_HR'
  | 'REJECTED_BY_HR'
  | 'PENDING_COMMANDER'
  | 'AWAITING_BATTALION'
  | 'APPROVED'
  | 'CANCELLED';

/**
 * 平日請假／外散宿／結訓假申請單（lw_leave_requests/{reqId}）：
 * - 休假只計日數（days，0.5 倍數）；0.5~3.5 小時零碎請假記 days=0、fractionalHours=0.5..3.5，月底滿 4h 進位扣 0.5 日。
 * - 連續離營 >= 7.0 日強制走「呈營長批示兩段鎖」（PENDING_COMMANDER -> AWAITING_BATTALION -> APPROVED）。
 */
export interface LeaveRequest {
  id: string;
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  year: number;
  leaveType: LeaveType;
  startDate: YMD;
  endDate: YMD;
  startAt: string;
  endAt: string;
  /** 正式扣假／計假日數（外散宿與 0.5~3.5h 零碎假時為 0） */
  days: number;
  /** 0.5~3.5 小時零碎假時（整日／半日假與外散宿為 0） */
  fractionalHours: number;
  reason: string;
  dutyDeputyId: string | null;
  dutyDeputyDisplayName: string | null;
  /** 取消提早假自動改首日 08:00 放假是否套用 */
  cancelEarlyLeaveApplied: boolean;
  /** 禁足期間急迫請法定假：標記當日禁足未執行（不折抵禁足天數） */
  confinementUnexecutedWarning: boolean;
  /** 固定扣 0.5 日恢復提早假或於禁外散宿期間換取外散宿 */
  punishmentOffset: PunishmentHalfDayOffset | null;
  /** 結訓假專用：結訓生效日（起假鎖定隔日連續）與撞週末／國定假日被吃掉之日數 */
  trainingEndDate: YMD | null;
  eatenHolidayDays: number;
  /** 原住民族歲時祭儀假依據快照 */
  ritualRelation: RitualRelation | null;
  ritualTribe: string | null;
  ritualName: string | null;
  ritualNoticeYear: number | null;
  /** 婚、喪、產、產檢、陪產：事件日期（結婚日、親屬亡故日、分娩日／預產期）；其他假別不寫入此欄 */
  eventDate?: YMD | null;
  /** 喪假：親屬關係（PARENT_SPOUSE／STEP_INLAW_CHILD／GRAND_SIBLING）；其他事件假為 null */
  eventRelation?: string | null;
  /** 串連相鄰例假與續假之實際連續離營日數（<=6.5 連長決行 vs >=7.0 呈營長批示兩段鎖） */
  continuousAwayDays: number;
  requiresBattalionApproval: boolean;
  /** >=7.0 日假參初審必勾：已建立營部書面／電子簽呈檢核 */
  battalionMemoChecked: boolean;
  /** >=7.0 日第二段連長奉營長批示文號／摘要 */
  battalionApprovalNote: string | null;
  forwardedToBattalionByUid: string | null;
  forwardedToBattalionAt: string | null;
  /** 連長複審事假時可改扣預假 */
  overrideToAdvance: boolean;
  status: LeaveRequestStatus;
  rejectionReason: string | null;
  reviewedByHrUid: string | null;
  approvedByUid: string | null;
  approvalMode: ApprovalMode | null;
  approvedAt: string | null;
  revision: number;
}

/**
 * 月底零碎假時池結算紀錄（lw_fractional_settlements/{personId}_{yearMonth}_{leaveType}）：
 * - 每滿 4.0 小時進位扣 0.5 日，寫入正式假單 FRAC_{personId}_{yearMonth}_{leaveType}。
 * - 未滿 4.0 小時零頭跨月保留；惟 12 月底跨年時，RESET 類假別（慰／事／病／祭儀等）未滿 4h 零頭依跨年三分類強制歸零。
 */
export interface FractionalSettlement {
  id: string;
  personId: string;
  personDisplayName: string;
  yearMonth: string; // YYYY-MM
  year: number;
  leaveType: LeaveType;
  carryInHours: number;
  addedHours: number;
  totalHours: number;
  settledDays: number;
  carryOutHours: number;
  yearEndResetApplied: boolean;
  leaveRecordId: string | null;
  settledByUid: string;
  settledAt: string;
}

export type SeparationType = 'TRANSFERRED_OUT' | 'DISCHARGED';
export type SeparationStatus = 'PENDING_COMMANDER' | 'APPROVED' | 'REJECTED';

export interface FinalBalancesSnapshot {
  balanceYear: number;
  comfortRemaining: number;
  compensatoryRemaining: number;
  advanceDebtRemaining: number;
  honorRemaining: number;
  unexecutedConfinementDays: number;
  remainingCancelEarlyLeaveCount: number;
}

/**
 * 人員離職（調出 TRANSFERRED_OUT）與離退（退伍 DISCHARGED）結算存檔單（lw_separations/{settlementId}）：
 * - 假參／管理者可發起預審，強制僅限連長（commander）最終審認核准。
 */
export interface SeparationDoc {
  settlementId: string;
  personId: string;
  personDisplayName: string;
  department: string;
  separationType: SeparationType;
  effectiveDate: YMD;
  note: string;
  finalBalancesSnapshot: FinalBalancesSnapshot;
  fractionalClearedHours: number;
  fractionalSettledDays: number;
  hasDebtWarning: boolean;
  debtConfirmedByCommander: boolean;
  status: SeparationStatus;
  rejectionReason: string | null;
  initiatedByUid: string;
  initiatedAt: string;
  approvedByCommanderUid: string | null;
  approvedAt: string | null;
}

export type ReturnRefillStatus = 'PENDING_HR' | 'REJECTED_BY_HR' | 'PENDING_COMMANDER' | 'APPROVED';

/**
 * 調出人員回鍋復歸攜入假數重填單（lw_return_refills/{personId}）：
 * - 自動保留舊檔基本身分，但強制歸零舊假數並重新填報當年度攜入額度，經假參初審、連長複審後啟用。
 */
export interface ReturnBalanceRefillRequest {
  personId: string;
  personDisplayName: string;
  department: string;
  returnDate: YMD;
  year: number;
  comfortQuota: number;
  carryIn: CarryIn;
  note: string;
  status: ReturnRefillStatus;
  rejectionReason: string | null;
  submittedByUid: string;
  reviewedByHrUid: string | null;
  approvedByCommanderUid: string | null;
  approvedAt: string | null;
}

export type SwapRequestStatus =
  | 'AWAITING_COUNTERPARTY'
  | 'DECLINED_BY_COUNTERPARTY'
  | 'PENDING_HR'
  | 'REJECTED_BY_HR'
  | 'PENDING_COMMANDER'
  | 'APPROVED'
  | 'CANCELLED';

export interface SwapSchedulePatch {
  scheduleId: string;
  mode: WeeklyScheduleMode;
  batchLabel: string;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  scheduledDays: number;
  regularHolidayDays: number;
  nonRegularDays: number;
  staybehindDays: number;
  staybehindDates: YMD[];
  staybehindReason: string;
  cancelEarlyLeaveApplied: boolean;
  startAt: string | null;
  endAt: string | null;
}

/**
 * 同袍換班／換假申請單（lw_swap_requests/{swapId}）：
 * 甲方發起 -> 乙方本人確認同意 -> 假參初審 -> 連長（或代理管理者）複審核定才更新雙方假表、公開行事曆與點名簿同步。
 */
export interface SwapRequest {
  id: string;
  requesterPersonId: string;
  requesterDisplayName: string;
  requesterDepartment: string;
  requesterScheduleId: string;
  requesterBeforeSummary: string;
  requesterAfterPatch: SwapSchedulePatch;
  targetPersonId: string;
  targetDisplayName: string;
  targetDepartment: string;
  targetScheduleId: string;
  targetBeforeSummary: string;
  targetAfterPatch: SwapSchedulePatch;
  reason: string;
  manningWarning: string | null;
  status: SwapRequestStatus;
  /** 甲方確認（交易式：甲乙各自確認、可單方面取消確認；舊單缺欄位視為 true） */
  requesterConfirmed?: boolean;
  counterpartyConfirmedByUid: string | null;
  counterpartyConfirmedAt: string | null;
  reviewedByHrUid: string | null;
  approvedByUid: string | null;
  approvalMode: ApprovalMode | null;
  approvedAt: string | null;
  rejectionReason: string | null;
  revision: number;
}

/**
 * Phase 4：值星官／值星班長當日收假現場清點打勾紀錄（lw_duty_checkoffs/{date}_{personId}）：
 * - 僅供值星與管理幹部於收假時段現場打勾清點同步，不改動假單、不覆蓋點名簿人工點名。
 */
export interface DutyReturnCheckoff {
  id: string;
  date: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  returnClock: string;
  checked: boolean;
  checkedAt: string | null;
  /** 本人按的返營回報 */
  bySelf?: boolean;
}
