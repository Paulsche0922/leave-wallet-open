import {
  createUserWithEmailAndPassword, deleteUser, signInWithEmailAndPassword, signOut,
  type Auth, type User,
} from 'firebase/auth';
import { collection, doc, getDoc, serverTimestamp, setDoc, Timestamp, writeBatch, type Firestore } from 'firebase/firestore';
import { C } from './collections';
import { AUTH_EMAIL_DOMAIN, MIN_PASSWORD_LENGTH } from '../constants/leaveTypes';
import type { ActivationType, PersonProfile } from '../types/models';
import { personnelDoc, publicRosterDoc } from './docBuilders';

/**
 * 開通與登入（取代公開預設碼／手機末四碼）：
 * - 帳號＝手機號碼（轉為 {phone}@leave-wallet.invalid），密碼由本人開通時自設（≥ 8 碼）。
 * - 開通碼：限時（預設 72 小時、最長 7 天）、一次性；「全連共用邀請碼」例外，期限內不限人數；由 Firestore Rules 驗證後才建立身分。
 * - 連長首位開通碼只能由管理腳本（Admin SDK）產生，前端無法自行產生。
 */
export const normalizeCode = (s: string) => s.toUpperCase().replace(/[\s-]/g, '');
export const phoneToEmail = (phone: string) => `${phone}@${AUTH_EMAIL_DOMAIN}`;
export const isValidPhone = (s: string) => /^09\d{8}$/.test(s);

export function validatePassword(pw: string, confirm: string, phone?: string): string | null {
  if (pw.length < MIN_PASSWORD_LENGTH) return `密碼至少 ${MIN_PASSWORD_LENGTH} 碼`;
  if (new Set(pw).size < 3) return '密碼過於簡單（至少 3 種不同字元）';
  if (phone && (pw.includes(phone) || pw.includes(phone.slice(-4)))) return '密碼不可包含手機號碼或末四碼';
  if (pw !== confirm) return '兩次輸入的密碼不一致';
  return null;
}

export async function loginWithPhone(auth: Auth, phone: string, password: string, db?: Firestore): Promise<User> {
  const email = db ? await loginEmailFor(db, phone) : phoneToEmail(phone);
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

/** 用過重設碼的人改用登入別名（lw_login_alias/{phone}，免登入可讀單筆、不可列舉） */
export async function loginEmailFor(db: Firestore, phone: string): Promise<string> {
  try {
    const e = (await getDoc(doc(db, C.loginAlias, phone))).data()?.email;
    if (typeof e === 'string' && e.startsWith(`${phone}.r`) && e.endsWith(`@${AUTH_EMAIL_DOMAIN}`)) return e;
  } catch { /* 讀不到就用原本的 */ }
  return phoneToEmail(phone);
}

export const logout = (auth: Auth) => signOut(auth);

/** 開通／登入錯誤轉成看得懂的中文＋下一步，並附原始代碼方便回報排查 */
export function friendlyAuthError(e: unknown, stage: 'login' | 'verify' | 'submit'): string {
  const code = (e as { code?: string }).code ?? '';
  const tail = code ? `（代碼：${code}）` : '';
  if (/network|unavailable|deadline|timeout/i.test(code)) return `網路不穩，請換個訊號好的地方再按一次${tail}`;
  if (code === 'auth/too-many-requests') return `嘗試太多次，請等 5～10 分鐘再試${tail}`;
  if (stage === 'login' && /wrong-password|invalid-credential|user-not-found|invalid-login/.test(code)) return '手機或密碼不對。還沒開通過請按「首次開通」；忘記密碼請按「忘記密碼」。';
  if (code === 'permission-denied') {
    return stage === 'submit'
      ? `送不出去：這組開通碼可能已過期、被註銷，或（個人碼）剛被別人用掉。請向連長或假參要一組新碼${tail}`
      : `開通碼驗證被拒，請確認碼沒打錯，或向假參要新碼${tail}`;
  }
  return `${(e as Error).message || '未知錯誤'}${tail}`;
}

export interface ActivationInfo {
  code: string;
  type: ActivationType;
  personId: string | null;
  phone: string | null;
  grantRole: 'member' | 'commander';
}

export type ActivationStart =
  | { ok: true; info: ActivationInfo; createdNewUser: boolean }
  | { ok: false; error: string };

/** 第一步：建立（或接續）Auth 帳號並驗證開通碼狀態；真正授權由第二步的 batch＋Rules 完成 */
export async function startActivation(auth: Auth, db: Firestore, phone: string, rawCode: string, password: string): Promise<ActivationStart> {
  const code = normalizeCode(rawCode);
  if (!isValidPhone(phone)) return { ok: false, error: '手機須為 09 開頭 10 碼' };
  if (code.length < 10) return { ok: false, error: '開通碼格式錯誤' };
  let createdNewUser = false;
  const resuming = auth.currentUser?.email === phoneToEmail(phone);
  if (!resuming) try {
    await createUserWithEmailAndPassword(auth, phoneToEmail(phone), password);
    createdNewUser = true;
  } catch (e) {
    const c = (e as { code?: string }).code;
    if (c !== 'auth/email-already-in-use') return { ok: false, error: `無法建立帳號（${c ?? '未知錯誤'}）` };
    try {
      await signInWithEmailAndPassword(auth, phoneToEmail(phone), password);
    } catch {
      return { ok: false, error: '這支手機已經開通過了，請回登入頁直接登入；忘記密碼請按登入頁的「忘記密碼」。' };
    }
    const existing = await getDoc(doc(db, C.accounts, auth.currentUser!.uid));
    if (existing.exists()) return { ok: false, error: '此手機已完成開通，請直接登入。' };
  }
  const fail = async (error: string): Promise<ActivationStart> => {
    if (createdNewUser && auth.currentUser) await deleteUser(auth.currentUser).catch(() => undefined);
    else if (!resuming) await signOut(auth);
    return { ok: false, error };
  };
  let snap;
  try {
    snap = await getDoc(doc(db, C.activations, code));
  } catch (e) {
    return fail(friendlyAuthError(e, 'verify'));
  }
  if (!snap.exists()) return fail('查不到這組開通碼：請確認 12 碼英數沒打錯（不會有 0、O、1、I），或向假參要新碼');
  const a = snap.data();
  if (a.usedBy) return fail('這組碼已經有人用過了（每組只能一個人開通），請向連長或假參要一組新的');
  if (a.revoked) return fail('這組碼已被註銷，請向連長或假參要新的');
  if ((a.expiresAt as Timestamp).toMillis() <= Date.now()) return fail('這組碼時間已到、自動失效了，請向連長或假參要新的');
  if (a.phone && a.phone !== phone) return fail('此開通碼不是發給這支手機的');
  return { ok: true, createdNewUser, info: { code, type: a.type, personId: a.personId, phone: a.phone, grantRole: a.grantRole } };
}

/** 第二步（管理端已代建檔）：綁定既有人員主檔 */
export async function completePersonBound(auth: Auth, db: Firestore, info: ActivationInfo, phone: string): Promise<void> {
  const u = auth.currentUser;
  if (!u) throw new Error('尚未登入');
  await commitPersonBound(db, u.uid, info, phone);
}

/** 同一個 batch：建立帳號＋標記開通碼已用＋綁定人員（Rules 三方互相核對） */
export async function commitPersonBound(db: Firestore, uid: string, info: Pick<ActivationInfo, 'code' | 'personId'>, phone: string): Promise<void> {
  if (!info.personId) throw new Error('開通碼資料不完整');
  const b = writeBatch(db);
  b.set(doc(db, C.accounts, uid), { personId: info.personId, role: 'member', phone, activationCode: info.code, disabled: false, createdAt: serverTimestamp() });
  b.update(doc(db, C.activations, info.code), { usedBy: uid, usedAt: serverTimestamp() });
  b.update(doc(db, C.personnel, info.personId), { accountUid: uid });
  await b.commit();
}

/** 第二步（邀請碼自助填報／連長首位開通）：建立新人員主檔並綁定 */
export async function completeWithProfile(auth: Auth, db: Firestore, info: ActivationInfo, phone: string, profile: PersonProfile, rollcallPersonId: string | null = null): Promise<string> {
  const u = auth.currentUser;
  if (!u) throw new Error('尚未登入');
  return commitWithProfile(db, u.uid, info, phone, profile, rollcallPersonId);
}

export async function commitWithProfile(db: Firestore, uid: string, info: Pick<ActivationInfo, 'code' | 'type' | 'grantRole'>, phone: string, profile: PersonProfile, rollcallPersonId: string | null = null): Promise<string> {
  const personRef = doc(collection(db, C.personnel));
  const isBootstrap = info.type === 'BOOTSTRAP_COMMANDER';
  const b = writeBatch(db);
  b.set(personRef, personnelDoc({
    // 自助開通時在點名簿名冊找到本人 → 直接記錄點名簿人員 ID（仍待連長核定）
    personId: personRef.id, phone, profile, rollcallPersonId, actorUid: uid, accountUid: uid,
    mode: isBootstrap ? 'COMMANDER_BOOTSTRAP' : 'INVITE_SELF', approved: isBootstrap,
  }));
  b.set(doc(db, C.publicRoster, personRef.id), publicRosterDoc({
    personId: personRef.id, profile, isApproved: isBootstrap, actorUid: uid,
  }));
  b.set(doc(db, C.accounts, uid), { personId: personRef.id, role: info.grantRole, phone, activationCode: info.code, disabled: false, createdAt: serverTimestamp() });
  // 全連共用碼不標記已用，下一個人才能繼續用同一組
  if (info.type !== 'SHARED_REGISTER') b.update(doc(db, C.activations, info.code), { usedBy: uid, usedAt: serverTimestamp() });
  if (isBootstrap) {
    b.set(doc(db, C.system, 'bootstrap'), {
      commanderUid: uid,
      commanderPersonId: personRef.id,
      bootstrappedAt: serverTimestamp(),
    });
  }
  await b.commit();

  // 獨立空白 Firebase 專案首次連長啟用成功後，若尚無系統設定則自動初始化預設 lw_system/config
  if (isBootstrap) {
    const cfgRef = doc(db, C.system, 'config');
    const cfgSnap = await getDoc(cfgRef).catch(() => null);
    if (!cfgSnap || !cfgSnap.exists()) {
      await setDoc(cfgRef, {
        activationTtlHours: 72,
        inviteRegistrationOpen: true,
        commanderDelegating: false,
        updatedBy: uid,
        updatedAt: serverTimestamp(),
      });
    }
  }
  return personRef.id;
}

/** 開通失敗或放棄時清理剛建立、尚未綁定的 Auth 帳號 */
export async function abandonActivation(auth: Auth, createdNewUser: boolean) {
  if (createdNewUser && auth.currentUser) await deleteUser(auth.currentUser).catch(() => undefined);
  else await signOut(auth);
}
