/** 排留守選到已排休之假日：排休與留守衝突（待連長逐筆決定「保留休假」或「改為留守」） */
export type StaybehindConflictDecision = 'KEEP_LEAVE' | 'CONVERT_TO_STAY';

export interface StaybehindConflict {
  /** YYYY-MM-DD */
  date: string;
  sourceKind: 'SCHEDULE' | 'REQUEST' | 'RECORD';
  sourceId: string;
  /** 原排休摘要，如「排週表 12/26～12/27」 */
  label: string;
}
