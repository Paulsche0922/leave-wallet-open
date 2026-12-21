import type { ApprovalStatus, RankTier, WeeklyScheduleMode, YMD } from './models';

/** 不在職／中斷紀錄類別（依 CKPage 與國軍軍官士官請假規則第 3 條） */
export type AbsenceKind =
  | 'TRAINING'          // 受訓（校班／逾 6 個月長訓）：年資照計，前一年在職月按逐日扣除
  | 'HOSPITAL'          // 疾病休養或住院：年資照計，前一年在職月按逐日扣除
  | 'STUDY_LEAVE'       // 進修研讀留職：年資照計，前一年不在營期間按逐日扣除
  | 'PARENTAL_LEAVE'    // 育嬰留職停薪：停薪期間年資不累計，且不在營期間扣除在職日
  | 'SUSPENSION_BREAK'; // 退伍再入營中斷：中斷期間年資不累計，且不在營期間扣除在職日

export interface AbsencePeriod {
  id: string;
  kind: AbsenceKind;
  startDate: YMD;
  endDate: YMD;
  /** 若屬復職／再入營，實際復職生效日（預設為 endDate 隔日） */
  returnDate?: YMD | null;
  note: string;
}

export interface PriorServiceSegment {
  id: string;
  startDate: YMD;
  endDate: YMD;
  note: string;
}

/** 人員已核定之先前服役段與不在職紀錄（lw_absence_records/{personId}） */
export interface PersonSeniorityRecord {
  personId: string;
  priorSegments: PriorServiceSegment[];
  absencePeriods: AbsencePeriod[];
  /** 假參／連長最近一次直接設定留停／受訓等期間的說明（本人首頁新消息會顯示） */
  lastChangeNote?: string;
  updatedBy?: string;
  updatedAt?: unknown;
}

export type SeniorityRequestStatus = 'PENDING_HR' | 'REJECTED_BY_HR' | 'PENDING_COMMANDER' | 'APPROVED';

/** 使用者提出之「年資／不在職資料修正申請」（假參初審 → 連長複審） */
export interface SeniorityCorrectionRequest {
  id: string;
  personId: string;
  personDisplayName: string;
  department: string;
  proposedCommissionDate: YMD;
  priorSegments: PriorServiceSegment[];
  absencePeriods: AbsencePeriod[];
  reason: string;
  status: SeniorityRequestStatus;
  rejectionReason: string | null;
  reviewedByHrUid: string | null;
  approvedByUid: string | null;
}

/**
 * 全連公開名冊摘要（lw_public_roster/{personId}）：
 * 只含非機敏欄位（姓名階級、排組、官士兵層級、在職狀態），絕不含電話、退伍／任官日、族別或餘額，
 * 供共用行事曆與值星看板動態計算每日在營／休假人數與時間條。
 */
export interface PublicRosterEntry {
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  employmentStatus: 'ACTIVE' | 'ARCHIVED_TRANSFERRED' | 'ARCHIVED_DISCHARGED';
  isApproved: boolean;
}

/**
 * 全連共用放假行事曆公開投影（lw_public_calendar/{entryId}）：
 * 資料層級權限遮罩——只有連長（或授權代理管理者）「核定並公告」後才寫入，草稿與待審絕不寫入；
 * 白名單只含「休假（含放收假鐘點）」或「在營留守」，物理上不含他人具體假別、請假事由或處罰事由。
 */
export interface PublicCalendarEntry {
  entryId: string;
  weekStart: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  mode: WeeklyScheduleMode;
  batchLabel: string;
  leaveStartDate: YMD | null;
  leaveEndDate: YMD | null;
  scheduledDays: number;
  startAt: string | null;
  endAt: string | null;
  staybehindDates: YMD[];
  state: 'PUBLISHED' | 'CANCELLED';
  publishedAt: string;
  revision: number;
}

/** 全連公開任務行事曆項目（lw_unit_tasks/{taskId}，嚴禁填寫真實番號與機敏駐地） */
export interface UnitTask {
  id: string;
  title: string;
  category: 'TRAINING' | 'MAINTENANCE' | 'INSPECTION' | 'DUTY';
  startDate: YMD;
  endDate: YMD;
  note: string;
}

/** 連隊每日官／士／兵留守底線設定（lw_system/manning_rules） */
export interface ManningRulesConfig {
  minTotalRatioPercent: number;
  minOfficer: number;
  minNco: number;
  minEnlisted: number;
  approvalStatus?: ApprovalStatus;
}
