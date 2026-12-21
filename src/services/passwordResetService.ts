import { createUserWithEmailAndPassword, deleteUser, signOut, type Auth } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch, type Firestore } from 'firebase/firestore';
import { AUTH_EMAIL_DOMAIN } from '../constants/leaveTypes';
import type { Personnel } from '../types/models';
import { isValidPhone, normalizeCode } from './authAndOnboardingService';
import { C } from './collections';
import { generateActivationCode } from './docBuilders';

/**
 * 忘記密碼（免 Cloud Functions）：
 * ① 假參（只能給一般使用者）或連長（任何人）產生「重設碼」（24 小時、一次性）當面交給本人。
 * ② 本人在登入頁「我有重設碼」輸入手機＋重設碼＋新密碼 → 建立一個新的登入，
 *    同一批寫入：新帳號承接原本的人員與「原本的角色」（連長還是連長）、原帳號停用、記下登入別名。
 * 安全規則逐項核對，重設碼本身就是秘密，不能列舉。
 */
export const RESET_TTL_HOURS = 24;
/** 重設進行中（新登入已建立、帳號還沒寫好）：App 先顯示等待畫面，不要跳開通頁 */
export const RESET_BUSY = 'lw_reset_busy';
export const RESET_ERROR = 'lw_reset_error';

export type ResetCodeStatus = 'ACTIVE' | 'USED' | 'REVOKED' | 'EXPIRED';

export interface PasswordResetRecord {
  code: string;
  personId: string;
  personDisplayName: string;
  phone: string;
  oldAccountUid: string;
  expiresAtMs: number;
  usedBy: string | null;
  usedAtMs: number | null;
  revoked: boolean;
  createdBy: string;
  createdAtMs: number | null;
}

export function resetRecordStatus(r: Pick<PasswordResetRecord, 'usedBy' | 'revoked' | 'expiresAtMs'>, nowMs: number = Date.now()): ResetCodeStatus {
  if (r.usedBy) return 'USED';
  if (r.revoked) return 'REVOKED';
  if (r.expiresAtMs <= nowMs) return 'EXPIRED';
  return 'ACTIVE';
}

/** 清單僅顯示遮蔽碼；完整 12 碼只在產生當下顯示，維持「只顯示一次」 */
export function maskResetCode(code: string): string {
  return code.length <= 6 ? '••••••' : `${code.slice(0, 3)}••••••${code.slice(-3)}`;
}

export async function issuePasswordResetCode(db: Firestore, p: Pick<Personnel, 'personId' | 'phone' | 'accountUid'>, name: string, actorUid: string): Promise<string> {
  if (!p.accountUid) throw new Error('這個人還沒開通，請改發「開通碼」');
  const code = generateActivationCode();
  // 預留 60 秒誤差，避免手機時間略快於伺服器時超過規則的 24 小時上限
  await setDoc(doc(db, C.passwordResets, code), {
    personId: p.personId, personDisplayName: name, phone: p.phone, oldAccountUid: p.accountUid,
    expiresAt: Timestamp.fromMillis(Date.now() + RESET_TTL_HOURS * 3_600_000 - 60_000),
    usedBy: null, usedAt: null, revoked: false, createdBy: actorUid, createdAt: serverTimestamp(),
  });
  return code;
}

export async function revokePasswordResetCode(db: Firestore, code: string): Promise<void> {
  await updateDoc(doc(db, C.passwordResets, code), { revoked: true });
}

const aliasEmail = (phone: string) => {
  const r = new Uint8Array(6); globalThis.crypto.getRandomValues(r);
  return `${phone}.r${Array.from(r, (b) => (b % 36).toString(36)).join('')}@${AUTH_EMAIL_DOMAIN}`;
};

export async function redeemPasswordReset(auth: Auth, db: Firestore, phone: string, rawCode: string, newPassword: string): Promise<void> {
  const code = normalizeCode(rawCode);
  if (!isValidPhone(phone)) throw new Error('手機須為 09 開頭 10 碼');
  if (code.length < 10) throw new Error('重設碼是 12 碼英數，請再確認');
  const email = aliasEmail(phone);
  sessionStorage.setItem(RESET_BUSY, '1');
  let cred;
  try { cred = await createUserWithEmailAndPassword(auth, email, newPassword); }
  catch (e) { sessionStorage.removeItem(RESET_BUSY); throw e; }
  const uid = cred.user.uid;
  try {
    const snap = await getDoc(doc(db, C.passwordResets, code));
    const r = snap.data();
    if (!r) throw new Error('查不到這組重設碼，請確認沒打錯，或向假參／連長要新的');
    if (r.phone !== phone) throw new Error('這組重設碼不是發給這支手機的');
    if (r.usedBy) throw new Error('這組重設碼已經用過了，請向假參／連長要新的');
    if (r.revoked) throw new Error('這組重設碼已被撤銷');
    if ((r.expiresAt as Timestamp).toMillis() <= Date.now()) throw new Error('重設碼已過期（24 小時），請向假參／連長要新的');
    const old = await getDoc(doc(db, C.accounts, r.oldAccountUid)).catch(() => null);
    await commitPasswordReset(db, { uid, email, phone, code, personId: r.personId, oldAccountUid: r.oldAccountUid, role: old?.data()?.role ?? 'member' });
    sessionStorage.removeItem(RESET_BUSY);
  } catch (e) {
    const c = (e as { code?: string }).code;
    const msg = c === 'permission-denied'
      ? '重設失敗：重設碼不對、已用過或已過期，或帳號已變動。請向假參／連長要新的重設碼（代碼 RESET-DENIED）'
      : (e as Error).message;
    sessionStorage.setItem(RESET_ERROR, msg);
    sessionStorage.removeItem(RESET_BUSY);
    await deleteUser(cred.user).catch(() => signOut(auth));
    throw new Error(msg);
  }
}

/** 同一批：建新帳號（原角色）＋重設碼已用＋人員改綁＋停用原帳號＋登入別名（安全規則逐項互相核對） */
export async function commitPasswordReset(db: Firestore, o: {
  uid: string; email: string; phone: string; code: string; personId: string; oldAccountUid: string; role: string;
}): Promise<void> {
  const b = writeBatch(db);
  b.set(doc(db, C.accounts, o.uid), { personId: o.personId, role: o.role, phone: o.phone, activationCode: o.code, disabled: false, createdAt: serverTimestamp() });
  b.update(doc(db, C.passwordResets, o.code), { usedBy: o.uid, usedAt: serverTimestamp() });
  b.update(doc(db, C.personnel, o.personId), { accountUid: o.uid });
  b.update(doc(db, C.accounts, o.oldAccountUid), { disabled: true });
  b.set(doc(db, C.loginAlias, o.phone), { email: o.email, updatedAt: serverTimestamp() });
  await b.commit();
}
