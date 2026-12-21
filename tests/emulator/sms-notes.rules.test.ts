import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, doc, getDocs, serverTimestamp, setDoc, Timestamp } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, seedDoc, U } from './helpers';

/** 值星簡訊事由（lw_sms_notes）：只有連長（或代理管理者）能寫，幹部與當期值星可讀，一般人讀不到 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await seedDoc(env, 'lw_duty/current', {
    dutyOfficerUids: [U.m2.uid], dutyOfficerPersonIds: [U.m2.personId], dutyNcoUids: [], dutyNcoPersonIds: [],
    validFrom: Timestamp.fromMillis(Date.now() - 3_600_000), validUntil: Timestamp.fromMillis(Date.now() + 86_400_000),
    updatedBy: U.cmd.uid, updatedAt: Timestamp.now(),
  });
  await seedDoc(env, 'lw_leave_requests/r1', { personId: U.m1.personId, reason: '看醫生（私事）', status: 'APPROVED' });
});

const as = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const note = (uid: string, over: Record<string, unknown> = {}) => ({
  personId: U.m1.personId, note: '家中有事', updatedBy: uid, updatedAt: serverTimestamp(), ...over,
});

describe('lw_sms_notes', () => {
  it('連長可寫、假參不可寫；人員要對上假單、不可含手機；值星與幹部可讀，一般人不可讀', async () => {
    await assertFails(setDoc(doc(as('hr'), 'lw_sms_notes/LR_r1'), note(U.hr.uid)));
    await assertFails(setDoc(doc(as('cmd'), 'lw_sms_notes/LR_r1'), note(U.cmd.uid, { personId: U.m2.personId })));
    await assertFails(setDoc(doc(as('cmd'), 'lw_sms_notes/LR_r1'), note(U.cmd.uid, { note: '請打0911222333' })));
    await assertFails(setDoc(doc(as('cmd'), 'lw_sms_notes/LR_r1'), note(U.cmd.uid, { note: '這段事由超過三十個字這段事由超過三十個字這段事由超過三十個字！' })));
    await assertSucceeds(setDoc(doc(as('cmd'), 'lw_sms_notes/LR_r1'), note(U.cmd.uid)));
    await assertSucceeds(getDocs(collection(as('m2'), 'lw_sms_notes')));
    await assertSucceeds(getDocs(collection(as('hr'), 'lw_sms_notes')));
    await assertFails(getDocs(collection(as('m1'), 'lw_sms_notes')));
  });
});
