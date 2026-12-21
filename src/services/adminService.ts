import { deleteDoc, doc, serverTimestamp, Timestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import type { AccountRole, LeaveType } from '../types/models';
import { quotaKey, quotaYearKey } from '../constants/leaveRulesHelp';
import { canAssignRole } from '../utils/rbacGuard';
import { activationDoc, generateActivationCode } from './docBuilders';

/** 連長專屬：角色指派、值星指派、邀請碼、規則確認、系統設定 */
export async function assignRole(db: Firestore, actor: { uid: string; role: AccountRole }, targetUid: string, role: AccountRole) {
  const g = canAssignRole(actor, targetUid);
  if (!g.ok) throw new Error(g.reason);
  const b = writeBatch(db);
  b.update(doc(db, C.accounts, targetUid), { role, updatedBy: actor.uid, updatedAt: serverTimestamp() });
  await b.commit();
}

export async function setAccountDisabled(db: Firestore, actorUid: string, targetUid: string, disabled: boolean) {
  const b = writeBatch(db);
  b.update(doc(db, C.accounts, targetUid), { disabled, updatedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
}

/** 值星官／值星班長改為固定身分：指派後一直有效，換人時再改（以遠期迄時表示，沿用既有規則與資料格式） */
export const PERMANENT_DUTY_UNTIL_MS = Date.parse('2099-12-31T23:59:59+08:00');
export const isPermanentDuty = (d: { validUntilMs: number } | null | undefined) => !!d && d.validUntilMs >= PERMANENT_DUTY_UNTIL_MS - 86_400_000;

export interface DutyMember { uid: string; personId: string }

/** 值星身分只改 lw_duty/current（可多位值星官、多位值星班長），不動帳號與密碼；移出名單即收回值星看板 */
export async function setDutyMembers(db: Firestore, actorUid: string, a: { officers: DutyMember[]; ncos: DutyMember[] }) {
  const officers = a.officers.filter((m, i, arr) => arr.findIndex((x) => x.uid === m.uid) === i);
  const ncos = a.ncos.filter((m, i, arr) => arr.findIndex((x) => x.uid === m.uid) === i && !officers.some((o) => o.uid === m.uid));
  const b = writeBatch(db);
  b.set(doc(db, C.duty, 'current'), {
    dutyOfficerUids: officers.map((m) => m.uid),
    dutyOfficerPersonIds: officers.map((m) => m.personId),
    dutyNcoUids: ncos.map((m) => m.uid),
    dutyNcoPersonIds: ncos.map((m) => m.personId),
    validFrom: Timestamp.fromMillis(Date.now() - 60_000),
    validUntil: Timestamp.fromMillis(PERMANENT_DUTY_UNTIL_MS),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/** 連隊邀請碼（自助填報用）：限時、一次性，每碼只能開通一人 */
export async function createInviteCodes(db: Firestore, actorUid: string, count: number, ttlHours: number): Promise<string[]> {
  if (!Number.isInteger(count) || count < 1 || count > 200) throw new Error('一次可產生 1～200 組');
  const codes = Array.from({ length: count }, () => generateActivationCode());
  for (let i = 0; i < codes.length; i += 400) {
    const b = writeBatch(db);
    codes.slice(i, i + 400).forEach((c) => b.set(doc(db, C.activations, c), activationDoc({ type: 'SELF_REGISTER', personId: null, phone: null, actorUid, ttlHours })));
    await b.commit();
  }
  return codes;
}

/** 全連共用邀請碼：同一組碼期限內不限人數使用，時間到（最長 7 天）或按註銷即失效；開通後仍須連長核定 */
export async function createSharedInviteCode(db: Firestore, actorUid: string, ttlHours: number): Promise<string> {
  const code = generateActivationCode();
  const b = writeBatch(db);
  b.set(doc(db, C.activations, code), activationDoc({ type: 'SHARED_REGISTER', personId: null, phone: null, actorUid, ttlHours }));
  await b.commit();
  return code;
}

export async function revokeActivation(db: Firestore, actorUid: string, code: string) {
  const b = writeBatch(db);
  b.update(doc(db, C.activations, code), { revoked: true, revokedBy: actorUid });
  await b.commit();
}

export async function setRuleConfirmed(db: Firestore, actorUid: string, ruleId: string, confirmed: boolean) {
  const b = writeBatch(db);
  b.set(doc(db, C.ruleStatus, ruleId), { confirmed, updatedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
}

/** 連長休假或公出不在營時，切換是否開放管理者（副連長／輔導長）代理複審准假 */
export async function setCommanderDelegating(
  db: Firestore,
  actorUid: string,
  commanderDelegating: boolean,
  existing?: { activationTtlHours?: number; inviteRegistrationOpen?: boolean; unitDisplayName?: string } | null,
) {
  const b = writeBatch(db);
  b.set(doc(db, C.system, 'config'), {
    activationTtlHours: existing?.activationTtlHours ?? 72,
    inviteRegistrationOpen: existing?.inviteRegistrationOpen ?? true,
    commanderDelegating,
    unitDisplayName: existing?.unitDisplayName ?? '',
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/** 連長設定回報簡訊連隊抬頭（不寫死於程式碼，由連長於後台自行填寫） */
export async function setUnitDisplayName(
  db: Firestore,
  actorUid: string,
  unitDisplayName: string,
  existing?: { activationTtlHours?: number; inviteRegistrationOpen?: boolean; commanderDelegating?: boolean } | null,
) {
  const clean = unitDisplayName.trim();
  if (clean.length > 20) throw new Error('連隊抬頭最多 20 字');
  if (/09\d{8}/.test(clean)) throw new Error('連隊抬頭請勿輸入手機號碼');
  const b = writeBatch(db);
  b.set(doc(db, C.system, 'config'), {
    activationTtlHours: existing?.activationTtlHours ?? 72,
    inviteRegistrationOpen: existing?.inviteRegistrationOpen ?? true,
    commanderDelegating: existing?.commanderDelegating === true,
    unitDisplayName: clean,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  await b.commit();
}

/** 人事總處假別額度：啟用並設定日數（0.5 的倍數），或停用（存摺不再顯示該假別剩餘） */
/**
 * 設定假別額度：year 省略＝預設（各年度沿用）；給 year＝只改該年度。
 * days＝null 停用；year 模式下 days＝'inherit' 刪掉該年度設定、恢復沿用預設。
 */
export async function setLeaveQuota(db: Firestore, actorUid: string, leaveType: LeaveType, days: number | null | 'inherit', year?: number) {
  if (typeof days === 'number' && (!(days >= 0.5) || days > 400 || (days * 2) % 1 !== 0)) throw new Error('額度須為 0.5～400 日、0.5 的倍數');
  const id = year !== undefined ? quotaYearKey(leaveType, year) : quotaKey(leaveType);
  if (days === 'inherit') {
    if (year === undefined) throw new Error('預設額度不能設成沿用');
    await deleteDoc(doc(db, C.ruleStatus, id));
    return;
  }
  const b = writeBatch(db);
  b.set(doc(db, C.ruleStatus, id), days === null
    ? { confirmed: false, updatedBy: actorUid, updatedAt: serverTimestamp() }
    : { confirmed: true, days, updatedBy: actorUid, updatedAt: serverTimestamp() });
  await b.commit();
}
