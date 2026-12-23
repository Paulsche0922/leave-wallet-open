import type { Account, AccountRole, DutyRoster, SixTierRole } from '../types/models';

/**
 * 六級角色權限守衛（前端顯示用）。
 * ⚠️ 真正的權限邊界由 firestore.rules 強制驗證；本檔只決定 UI 是否顯示按鈕，
 *    即使有人繞過 UI 直接呼叫 Firestore，Rules 仍會拒絕越權讀寫。
 */
export type Capability =
  | 'MANAGE_ROLES'
  | 'MANAGE_INVITES'
  | 'ASSIGN_DUTY'
  | 'ISSUE_PUNISHMENT'
  | 'GRANT_HONOR'
  | 'FINAL_SEPARATION'
  | 'INITIATE_SEPARATION'
  | 'VIEW_ALL_WALLETS'
  /** 查看其他人的存摺與行事曆排假（連長、管理者、副管理者、假參） */
  | 'VIEW_OTHERS_LEAVE'
  | 'PROXY_CREATE'
  | 'APPROVE_PROFILE'
  | 'HISTORY_BACKFILL'
  | 'PROPOSE_CARRYOVER'
  | 'CONFIRM_CARRYOVER'
  | 'CONFIRM_RULES'
  | 'SCHEDULE_WEEK'
  | 'SCHEDULE_STAYBEHIND'
  | 'MANAGE_RITUAL_NOTICES'
  | 'MANAGE_DUTY_NIGHTOUT_BAN'
  | 'INITIAL_REVIEW'
  | 'FINAL_APPROVE_LEAVE'
  | 'DIRECT_OVERRIDE_APPROVE'
  | 'VIEW_DUTY_BOARD'
  | 'VIEW_OWN_WALLET';

/** 連長擁有假參、值星與一般使用者全部權限，另加最高管理權（角色、邀請碼、處罰、榮譽假、離退審認、最終核定） */
const MATRIX: Record<SixTierRole, ReadonlySet<Capability>> = {
  commander: new Set<Capability>([
    'MANAGE_ROLES', 'MANAGE_INVITES', 'ASSIGN_DUTY', 'ISSUE_PUNISHMENT', 'GRANT_HONOR', 'FINAL_SEPARATION',
    'INITIATE_SEPARATION', 'VIEW_ALL_WALLETS', 'VIEW_OTHERS_LEAVE', 'PROXY_CREATE', 'APPROVE_PROFILE', 'HISTORY_BACKFILL',
    'PROPOSE_CARRYOVER', 'CONFIRM_CARRYOVER', 'CONFIRM_RULES', 'SCHEDULE_WEEK', 'SCHEDULE_STAYBEHIND', 'MANAGE_RITUAL_NOTICES',
    'MANAGE_DUTY_NIGHTOUT_BAN',
    'INITIAL_REVIEW', 'FINAL_APPROVE_LEAVE', 'DIRECT_OVERRIDE_APPROVE', 'VIEW_DUTY_BOARD', 'VIEW_OWN_WALLET',
  ]),
  manager: new Set<Capability>([
    'INITIATE_SEPARATION', 'VIEW_ALL_WALLETS', 'VIEW_OTHERS_LEAVE', 'PROXY_CREATE', 'HISTORY_BACKFILL', 'PROPOSE_CARRYOVER',
    'INITIAL_REVIEW', 'FINAL_APPROVE_LEAVE', 'VIEW_DUTY_BOARD', 'VIEW_OWN_WALLET',
  ]),
  sub_manager: new Set<Capability>(['VIEW_ALL_WALLETS', 'VIEW_OTHERS_LEAVE', 'INITIAL_REVIEW', 'VIEW_DUTY_BOARD', 'VIEW_OWN_WALLET']),
  hr: new Set<Capability>([
    'INITIATE_SEPARATION', 'VIEW_ALL_WALLETS', 'VIEW_OTHERS_LEAVE', 'PROXY_CREATE', 'HISTORY_BACKFILL', 'PROPOSE_CARRYOVER',
    'SCHEDULE_WEEK', 'SCHEDULE_STAYBEHIND', 'MANAGE_RITUAL_NOTICES', 'MANAGE_DUTY_NIGHTOUT_BAN',
    'INITIAL_REVIEW', 'VIEW_DUTY_BOARD', 'VIEW_OWN_WALLET',
  ]),
  duty_officer: new Set<Capability>(['VIEW_DUTY_BOARD', 'MANAGE_DUTY_NIGHTOUT_BAN']),
  duty_nco: new Set<Capability>(['VIEW_DUTY_BOARD', 'MANAGE_DUTY_NIGHTOUT_BAN']),
  member: new Set<Capability>(['VIEW_OWN_WALLET']),
};

export const STANDING_ADMIN_ROLES: ReadonlySet<AccountRole> = new Set(['commander', 'manager', 'sub_manager', 'hr']);

/** 帳號目前的輪替值星身分（與帳號角色分離；換班不換帳號、不改密碼） */
export function activeDutyRole(uid: string, duty: DutyRoster | null, nowMs: number = Date.now()): 'duty_officer' | 'duty_nco' | null {
  if (!duty) return null;
  if (nowMs < duty.validFromMs || nowMs > duty.validUntilMs) return null;
  if (duty.dutyOfficerUids.includes(uid)) return 'duty_officer';
  if (duty.dutyNcoUids.includes(uid)) return 'duty_nco';
  return null;
}

/**
 * 重設密碼會換一個新帳號，值星名單上還是舊帳號代號；人員代號在名單上就把新帳號一起算進去。
 */
export function dutyForAccount(duty: DutyRoster | null, uid: string, personId: string): DutyRoster | null {
  if (!duty) return null;
  const add = (uids: string[], pids: string[]) => (!uids.includes(uid) && pids.includes(personId) ? [...uids, uid] : uids);
  return { ...duty, dutyOfficerUids: add(duty.dutyOfficerUids, duty.dutyOfficerPersonIds), dutyNcoUids: add(duty.dutyNcoUids, duty.dutyNcoPersonIds) };
}

/** 帳號實際擁有的角色集合：常設角色 ＋（若在值星期間）值星角色 */
export function effectiveRoles(account: Pick<Account, 'uid' | 'role' | 'disabled'>, duty: DutyRoster | null, nowMs?: number): SixTierRole[] {
  if (account.disabled) return [];
  const roles: SixTierRole[] = [account.role];
  const d = activeDutyRole(account.uid, duty, nowMs);
  if (d) roles.push(d);
  return roles;
}

export function can(roles: readonly SixTierRole[], cap: Capability): boolean {
  return roles.some((r) => MATRIX[r].has(cap));
}

export function capabilitiesOf(role: SixTierRole): Capability[] {
  return [...MATRIX[role]];
}

/** 角色指派守衛：只有連長能改角色，且不能改自己的角色（避免全連失去最高管理者） */
export function canAssignRole(actor: Pick<Account, 'uid' | 'role'>, targetUid: string): { ok: boolean; reason?: string } {
  if (actor.role !== 'commander') return { ok: false, reason: '只有連長可以設定角色權限' };
  if (actor.uid === targetUid) return { ok: false, reason: '連長不可變更自己的角色' };
  return { ok: true };
}
