import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, setDoc, Timestamp, type Firestore } from 'firebase/firestore';
import type { AccountRole, PersonProfile } from '../../src/types/models';

export const PROJECT = 'demo-leave-wallet-test';

export async function makeEnv(): Promise<RulesTestEnvironment> {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  return initializeTestEnvironment({
    projectId: PROJECT,
    firestore: { rules: readFileSync('firestore.rules', 'utf8'), host, port: Number(port) },
  });
}

export const emailOf = (phone: string) => `${phone}@leave-wallet.invalid`;

export function asUser(env: RulesTestEnvironment, uid: string, phone: string): Firestore {
  return env.authenticatedContext(uid, { email: emailOf(phone) }).firestore() as unknown as Firestore;
}

export const anon = (env: RulesTestEnvironment) => env.unauthenticatedContext().firestore() as unknown as Firestore;

export function profile(name: string, over: Partial<PersonProfile> = {}): PersonProfile {
  return {
    name, rank: '上兵', rankTier: 'ENLISTED', serviceType: 'VOLUNTEER', department: '一排', gender: 'MALE',
    isIndigenous: false, indigenousTribe: null, residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '2028-06-30',
    commissionDate: null, nightOutTier: 'PASS_ONLY', ...over,
  };
}

export interface SeedUser {
  uid: string;
  personId: string;
  phone: string;
  role: AccountRole;
}

export const U: Record<string, SeedUser> = {
  cmd: { uid: 'u-cmd', personId: 'p-cmd', phone: '0911000001', role: 'commander' },
  mgr: { uid: 'u-mgr', personId: 'p-mgr', phone: '0911000002', role: 'manager' },
  sub: { uid: 'u-sub', personId: 'p-sub', phone: '0911000003', role: 'sub_manager' },
  hr: { uid: 'u-hr', personId: 'p-hr', phone: '0911000004', role: 'hr' },
  m1: { uid: 'u-m1', personId: 'p-m1', phone: '0911000005', role: 'member' },
  m2: { uid: 'u-m2', personId: 'p-m2', phone: '0911000006', role: 'member' },
};

const ts = Timestamp.fromMillis(Date.parse('2026-12-01T00:00:00+08:00'));

export function personSeed(u: Pick<SeedUser, 'personId' | 'phone'>, accountUid: string | null, approved = true) {
  const p = profile(`人員${u.personId}`);
  return {
    personId: u.personId, rollcallPersonId: null, phone: u.phone, employmentStatus: 'ACTIVE',
    submittedProfile: p, approvedProfile: approved ? p : null, approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: 'SEED', createdBy: 'seed', accountUid, mustRefillBalancesOnReturn: false,
    createdAt: ts, updatedAt: ts, updatedBy: 'seed',
  };
}

export async function seedBase(env: RulesTestEnvironment) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    for (const u of Object.values(U)) {
      await setDoc(doc(db, 'lw_personnel', u.personId), personSeed(u, u.uid));
      await setDoc(doc(db, 'lw_accounts', u.uid), { personId: u.personId, role: u.role, phone: u.phone, activationCode: 'SEEDSEEDSEED', disabled: false, createdAt: ts });
    }
    await setDoc(doc(db, 'lw_leave_history', 'S_p-m1_2026_COMFORT'), {
      personId: 'p-m1', year: 2026, leaveType: 'COMFORT', kind: 'SUMMARY', days: 7, startDate: null, endDate: null,
      note: '', source: 'IMPORT', createdBy: 'seed', createdAt: ts,
    });
    await setDoc(doc(db, 'lw_leave_history', 'S_p-m2_2026_COMFORT'), {
      personId: 'p-m2', year: 2026, leaveType: 'COMFORT', kind: 'SUMMARY', days: 10, startDate: null, endDate: null,
      note: '', source: 'IMPORT', createdBy: 'seed', createdAt: ts,
    });
    await setDoc(doc(db, 'lw_punishments', 'pun-m2'), {
      personId: 'p-m2', type: 'CONFINEMENT', status: 'ACTIVE', reason: '測試事由', startDate: '2027-01-02', days: 7, endDate: null,
      count: null, remainingCount: null, executedDays: 0, liftReason: null, issuedBy: 'u-cmd', issuedAt: ts, liftedBy: null, liftedAt: null,
    });
  });
}

export async function seedActivation(env: RulesTestEnvironment, code: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore() as unknown as Firestore;
    await setDoc(doc(db, 'lw_activations', code), {
      type: 'PERSON_BOUND', personId: null, phone: null, grantRole: 'member',
      expiresAt: Timestamp.fromMillis(Date.now() + 3_600_000), usedBy: null, usedAt: null,
      revoked: false, revokedBy: null, createdBy: 'u-hr', createdAt: ts, ...data,
    });
  });
}

export async function seedDoc(env: RulesTestEnvironment, path: string, data: Record<string, unknown>) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore() as unknown as Firestore, path), data);
  });
}
