import type { LeaveRecord, LeaveType } from '../types/models';
import { applyEarlyRelease } from '../utils/earlyReleaseEngine';

/**
 * rollcall_leave_sync 資料交換契約（Phase 1 只定義與測試，不寫入任何資料庫）。
 *
 * 分工：點名簿＝人員主名冊、實際出勤與回報歷史；休假存摺＝假單、核准與額度。
 * 方向：休假存摺 ➔ 點名簿（單向）。Phase 2 起由休假存摺寫入，點名簿只讀。
 *
 * 推送條件：只推「已核准且生效」的假單起訖與點名所需狀態；待審不推。
 * 取消／更正：更新同一份文件（revision+1）並附人工確認提示，
 *            點名簿不得據此自動送出點名、不得覆蓋人工點名、不得回改歷史。
 * 不同步：電話、病因、處分細節、個人假別餘額、假別名稱（病假等敏感假別一律以 LEAVE 表示）。
 * 例外：公假以 OFFICIAL 表示並附簡短公差事由（officialNote，去除電話、限 40 字），讓值星分辨不是一般休假。
 */
export const ROLLCALL_SYNC_COLLECTION = 'rollcall_leave_sync';
export const ROLLCALL_SYNC_SCHEMA_VERSION = 1;

export type RollcallStatus = 'LEAVE' | 'OFFICIAL' | 'NIGHT_PASS' | 'NIGHT_STAY';
export type SyncState = 'ACTIVE' | 'AMENDED' | 'CANCELLED';

export interface RollcallLeaveSyncDoc {
  schemaVersion: 1;
  /** = 休假存摺假單 ID，作為同步文件 ID */
  syncId: string;
  /** 點名簿 roster 文件 ID（主要對應鍵） */
  rollcallPersonId: string;
  /** 休假存摺人員 ID（備援對應） */
  walletPersonId: string;
  rollcallStatus: RollcallStatus;
  /** ISO 8601，含 +08:00 */
  startAt: string;
  endAt: string;
  state: SyncState;
  revision: number;
  /** 給點名簿人員看的提示；點名簿只顯示，不自動動作 */
  notice: string | null;
  /** 固定為 true：本資料僅供參考，不代表已點名 */
  advisoryOnly: true;
  /** 僅公假（OFFICIAL）有：公差事由摘要，供點名簿顯示「公假：事由」 */
  officialNote?: string | null;
}

export const OFFICIAL_NOTE_MAX = 40;

/** 公假事由摘要：去除手機號碼與換行，限 40 字；空白回 null */
export function toOfficialNote(text: string | null | undefined): string | null {
  const t = String(text ?? '').replace(/09\d{2}[-\s]?\d{3}[-\s]?\d{3}/g, '').replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, OFFICIAL_NOTE_MAX) : null;
}

export const SYNC_ALLOWED_KEYS: readonly (keyof RollcallLeaveSyncDoc)[] = [
  'schemaVersion', 'syncId', 'rollcallPersonId', 'walletPersonId', 'rollcallStatus',
  'startAt', 'endAt', 'state', 'revision', 'notice', 'advisoryOnly', 'officialNote',
];

const FORBIDDEN_KEY_PATTERNS = [/phone/i, /sick/i, /illness/i, /diagnos/i, /punish/i, /balance/i, /quota/i, /reason/i, /leaveType/i, /address/i, /contact/i];

export function toRollcallStatus(t: LeaveType): RollcallStatus {
  if (t === 'NIGHT_PASS') return 'NIGHT_PASS';
  if (t === 'NIGHT_STAY') return 'NIGHT_STAY';
  if (t === 'OFFICIAL') return 'OFFICIAL';
  return 'LEAVE';
}

export interface SyncDecision {
  action: 'NONE' | 'UPSERT';
  doc: RollcallLeaveSyncDoc | null;
  reason: string;
}

/**
 * 依假單目前狀態與上次已同步內容，決定要不要推送以及推送內容。
 * @param nowIso 判斷「生效」用：Phase 1 定義為已核准即生效（含未來日期假單），
 *               已結束超過 1 日的假單不再推送新的 ACTIVE（避免回改歷史）。
 * @param officialText 公假事由原文（只在公假時使用，會經 toOfficialNote 去敏）
 */
export function decideSync(record: LeaveRecord, rollcallPersonId: string | null, previous: RollcallLeaveSyncDoc | null, nowIso: string, officialText?: string | null): SyncDecision {
  if (!rollcallPersonId) return { action: 'NONE', doc: null, reason: '人員尚未對應點名簿 ID' };
  const ended = Date.parse(record.endAt) < Date.parse(nowIso) - 86_400_000;

  if (record.status === 'PENDING' || record.status === 'REJECTED_BY_HR') {
    if (!previous || previous.state === 'CANCELLED') return { action: 'NONE', doc: null, reason: '待審或退件假單不推送' };
    // 已推送過的假單被退回重審：視同取消並提示
    return cancelDoc(previous, '假單已退回重審，原核准時段暫停，請人工確認點名');
  }
  if (record.status === 'CANCELLED') {
    if (!previous || previous.state === 'CANCELLED') return { action: 'NONE', doc: null, reason: '未曾推送的取消假單不需同步' };
    return cancelDoc(previous, '假單已取消，請人工確認點名');
  }
  // APPROVED
  if (ended && !previous) return { action: 'NONE', doc: null, reason: '已結束的假單不補推，避免回改點名歷史' };
  const base = {
    schemaVersion: 1 as const,
    syncId: record.id,
    rollcallPersonId,
    walletPersonId: record.personId,
    rollcallStatus: toRollcallStatus(record.leaveType),
    startAt: applyEarlyRelease(record.startAt) as string, // 連長核定全連提早放假：放假時間提早
    endAt: record.endAt,
    advisoryOnly: true as const,
    ...(record.leaveType === 'OFFICIAL' ? { officialNote: toOfficialNote(officialText) } : {}),
  };
  if (!previous) return { action: 'UPSERT', doc: { ...base, state: 'ACTIVE', revision: 1, notice: null }, reason: '新核准假單' };
  const changed = previous.startAt !== base.startAt || previous.endAt !== base.endAt || previous.rollcallStatus !== base.rollcallStatus || previous.state === 'CANCELLED'
    || (previous.officialNote ?? null) !== (base.officialNote ?? null);
  if (!changed) return { action: 'NONE', doc: null, reason: '內容未變更' };
  return {
    action: 'UPSERT',
    doc: { ...base, state: 'AMENDED', revision: previous.revision + 1, notice: base.startAt !== record.startAt && previous.endAt === base.endAt
      ? `連長核定全連提早 ${base.startAt.slice(11, 16)} 放假（不扣假），放假時間已提早`
      : '假單時段已更正，請人工確認點名（已完成的點名不受影響）' },
    reason: '核准假單更正',
  };
}

function cancelDoc(previous: RollcallLeaveSyncDoc, notice: string): SyncDecision {
  return { action: 'UPSERT', doc: { ...previous, state: 'CANCELLED', revision: previous.revision + 1, notice }, reason: notice };
}

/** 防呆：同步文件只能含白名單欄位，且不得出現敏感欄位 */
export function assertSyncDocSafe(doc: Record<string, unknown>): void {
  for (const k of Object.keys(doc)) {
    if (!(SYNC_ALLOWED_KEYS as readonly string[]).includes(k)) throw new Error(`rollcall_leave_sync 不允許欄位：${k}`);
    if (FORBIDDEN_KEY_PATTERNS.some((re) => re.test(k))) throw new Error(`rollcall_leave_sync 含敏感欄位：${k}`);
  }
  const json = JSON.stringify(doc);
  if (/09\d{8}/.test(json)) throw new Error('rollcall_leave_sync 疑似含手機號碼');
}
