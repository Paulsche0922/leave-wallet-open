import { serverTimestamp, Timestamp } from 'firebase/firestore';
import type { CarryIn, CreatedByMode, EmploymentStatus, PersonProfile } from '../types/models';
import { ACTIVATION_TTL_HOURS_DEFAULT, ACTIVATION_TTL_HOURS_MAX } from '../constants/leaveTypes';

/** Firestore 文件建構器：欄位形狀必須與 firestore.rules 的驗證函式一致 */

export function publicRosterDoc(o: {
  personId: string;
  profile: PersonProfile;
  employmentStatus?: EmploymentStatus;
  isApproved: boolean;
  actorUid: string;
}) {
  return {
    personId: o.personId,
    personDisplayName: `${o.profile.rank} ${o.profile.name}`,
    department: o.profile.department,
    rankTier: o.profile.rankTier,
    employmentStatus: o.employmentStatus ?? 'ACTIVE',
    isApproved: o.isApproved,
    updatedBy: o.actorUid,
    updatedAt: serverTimestamp(),
  };
}

/** 點名簿對應鏡像（lw_rollcall_links/{personId}）：只放點名簿人員 ID，給值星看誰已對上 */
export function rollcallLinkDoc(rollcallPersonId: string | null, actorUid: string) {
  return { rollcallPersonId, updatedBy: actorUid, updatedAt: serverTimestamp() };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去除易混淆的 I O 0 1
export const CODE_LENGTH = 12;

/** 以密碼學亂數產生開通碼（32^12 ≈ 1.2e18 種組合） */
export function generateActivationCode(len = CODE_LENGTH): string {
  const bytes = new Uint8Array(len);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('');
}

export function activationDoc(opts: { type: 'PERSON_BOUND' | 'SELF_REGISTER' | 'SHARED_REGISTER'; personId: string | null; phone: string | null; actorUid: string; ttlHours?: number; nowMs?: number }) {
  const ttl = Math.min(Math.max(1, opts.ttlHours ?? ACTIVATION_TTL_HOURS_DEFAULT), ACTIVATION_TTL_HOURS_MAX);
  return {
    type: opts.type,
    personId: opts.personId,
    phone: opts.phone,
    grantRole: 'member',
    // 保留 2 分鐘安全邊際，避免用戶端時鐘偏快時超過 Rules 的 168 小時上限
    expiresAt: Timestamp.fromMillis((opts.nowMs ?? Date.now()) + ttl * 3_600_000 - (ttl === ACTIVATION_TTL_HOURS_MAX ? 120_000 : 0)),
    usedBy: null,
    usedAt: null,
    revoked: false,
    revokedBy: null,
    createdBy: opts.actorUid,
    createdAt: serverTimestamp(),
  };
}

export function personnelDoc(o: {
  personId: string; phone: string; profile: PersonProfile; rollcallPersonId: string | null;
  actorUid: string; accountUid: string | null; mode: CreatedByMode; approved: boolean;
}) {
  return {
    personId: o.personId,
    rollcallPersonId: o.rollcallPersonId,
    phone: o.phone,
    employmentStatus: 'ACTIVE',
    submittedProfile: o.profile,
    approvedProfile: o.approved ? o.profile : null,
    approvalStatus: o.approved ? 'APPROVED' : 'PENDING',
    createdByMode: o.mode,
    createdBy: o.actorUid,
    accountUid: o.accountUid,
    mustRefillBalancesOnReturn: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: o.actorUid,
  };
}

export function openingDoc(personId: string, year: number, comfortQuota: number, actorUid: string, approved: boolean) {
  return {
    personId, year, comfortQuota,
    carryIn: { compensatory: 0, honor: 0, advanceDebt: 0 },
    carryInSource: null,
    status: approved ? 'APPROVED' : 'PENDING',
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
}

export function carryoverDoc(personId: string, fromYear: number, proposed: CarryIn, basis: string, actorUid: string) {
  return {
    personId, fromYear, toYear: fromYear + 1, proposed, basis,
    status: 'PROPOSED', proposedBy: actorUid, confirmedBy: null, updatedAt: serverTimestamp(),
  };
}
