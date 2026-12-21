import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import {
  approveAbsenceRequest, removeAbsenceRequest, returnAbsenceRequest, saveAbsencePeriods, submitAbsenceRequest, type AbsenceRequest,
} from '../../src/services/absencePeriodService';
import type { AbsencePeriod } from '../../src/types/comfortAndCalendarModels';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const P: AbsencePeriod = { id: 'AP_1', kind: 'PARENTAL_LEAVE', startDate: '2026-10-05', endDate: '2026-12-05', returnDate: null, note: '' };
const T: AbsencePeriod = { id: 'AP_2', kind: 'TRAINING', startDate: '2027-03-01', endDate: '2027-05-31', returnDate: null, note: '士官高級班' };
const seg = [{ id: 'S1', startDate: '2020-01-01', endDate: '2021-01-01', note: '' }];
const seed = () => saveAbsencePeriods(db('cmd'), { personId: 'p-m1', record: { personId: 'p-m1', priorSegments: seg, absencePeriods: [] }, absencePeriods: [P], note: '連長新增', actorUid: U.cmd.uid });
const submit = (action: 'ADD' | 'DELETE', period: AbsencePeriod, k: keyof typeof U = 'hr') =>
  submitAbsenceRequest(db(k), U[k].uid, { personId: 'p-m1', personDisplayName: '下士 測試', action, period, effect: '2027 年慰勞假 26 → 28 日' });
const reqs = async () => (await getDocs(collection(db('cmd'), 'lw_absence_requests'))).docs.map((d) => ({ id: d.id, ...d.data() }) as AbsenceRequest);
const rec = async () => (await getDoc(doc(db('m1'), 'lw_absence_records/p-m1'))).data()!;

describe('留停、受訓等不在營期間：只有連長核定才生效', () => {
  it('假參、管理者、本人都不能直接新增或刪除；連長可以', async () => {
    await assertSucceeds(seed());
    for (const k of ['hr', 'mgr', 'm1'] as const) {
      await assertFails(saveAbsencePeriods(db(k), { personId: 'p-m1', record: { personId: 'p-m1', priorSegments: seg, absencePeriods: [P] }, absencePeriods: [], note: '刪', actorUid: U[k].uid }));
    }
    await assertFails(saveAbsencePeriods(db('hr'), { personId: 'p-m2', record: null, absencePeriods: [T], note: '新增', actorUid: U.hr.uid }));
    expect((await rec()).absencePeriods).toHaveLength(1);
  });

  it('假參呈核刪除：核定前資料不變，連長核定才刪，先前服役段不受影響', async () => {
    await seed();
    await assertSucceeds(submit('DELETE', P));
    expect((await rec()).absencePeriods).toHaveLength(1);
    const [r] = await reqs();
    await assertFails(approveAbsenceRequest(db('hr'), U.hr.uid, r, null));
    await assertFails(approveAbsenceRequest(db('mgr'), U.mgr.uid, r, null));
    await assertSucceeds(approveAbsenceRequest(db('cmd'), U.cmd.uid, r, null));
    const d = await rec();
    expect(d.absencePeriods).toHaveLength(0);
    expect(d.priorSegments).toEqual(seg);
    expect(d.lastChangeNote).toContain('連長核定刪除：育嬰');
    await expect(approveAbsenceRequest(db('cmd'), U.cmd.uid, r, null)).rejects.toThrow('已經處理過');
  });

  it('假參呈核新增：核定時保留其他期間；退回則資料不變，假參看得到原因並可收掉', async () => {
    await seed();
    await submit('ADD', T);
    await approveAbsenceRequest(db('cmd'), U.cmd.uid, (await reqs())[0], null);
    expect((await rec()).absencePeriods.map((p: AbsencePeriod) => p.id)).toEqual(['AP_1', 'AP_2']);
    await submit('DELETE', T);
    const r = (await reqs()).find((x) => x.status === 'PENDING')!;
    await assertSucceeds(returnAbsenceRequest(db('cmd'), U.cmd.uid, r, '期間沒錯，不用刪'));
    expect((await rec()).absencePeriods).toHaveLength(2);
    expect((await getDoc(doc(db('hr'), 'lw_absence_requests', r.id))).data()!.returnReason).toBe('期間沒錯，不用刪');
    await assertSucceeds(removeAbsenceRequest(db('hr'), r.id));
  });

  it('不能偽造已核定、不能改內容；一般使用者不能呈核也讀不到；核定過的不能刪', async () => {
    await assertFails(submit('ADD', T, 'm1'));
    await assertFails(setDoc(doc(db('hr'), 'lw_absence_requests/x'), {
      personId: 'p-m1', personDisplayName: '下士 測試', action: 'ADD', period: T, effect: '', status: 'APPROVED', returnReason: '',
      proposedBy: U.hr.uid, decidedBy: U.hr.uid, updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
    }));
    await submit('ADD', T);
    const [r] = await reqs();
    await assertFails(getDoc(doc(db('m1'), 'lw_absence_requests', r.id)));
    await assertFails(updateDoc(doc(db('hr'), 'lw_absence_requests', r.id), { effect: '沒影響', updatedBy: U.hr.uid, updatedAt: serverTimestamp() }));
    await approveAbsenceRequest(db('cmd'), U.cmd.uid, r, null);
    await assertFails(deleteDoc(doc(db('hr'), 'lw_absence_requests', r.id)));
  });
});
