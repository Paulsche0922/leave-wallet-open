import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDocs, serverTimestamp, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { anon, asUser, makeEnv, seedBase, U } from './helpers';
import { syncPublicAway } from '../../src/services/publicAwayService';
import { buildAwayEntries, type PublicAway } from '../../src/utils/awayRoster';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const REQ = { personId: 'p-m1', leaveType: 'OFFICIAL', startDate: '2027-01-06', endDate: '2027-01-06', startAt: '2027-01-06T13:30:00+08:00', endAt: '2027-01-06T18:00:00+08:00', days: 0.5, fractionalHours: 0, reason: '回診', status: 'APPROVED', overrideToAdvance: false, revision: 2 };
const SCH = {
  personId: 'p-m2', mode: 'LEAVE', leaveStartDate: '2027-01-08', leaveEndDate: '2027-01-10', scheduledDays: 3, regularHolidayDays: 2, nonRegularDays: 1, restoreEarlyLeave: null,
  allocations: [{ leaveType: 'COMFORT', days: 1, reason: '' }], startAt: '2027-01-07T16:00:00+08:00', endAt: '2027-01-11T07:30:00+08:00', status: 'APPROVED', revision: 1,
};
const HIS = { personId: 'p-m1', kind: 'DETAIL', leaveType: 'PERSONAL', year: 2027, days: 1, startDate: '2027-01-05', endDate: '2027-01-05', note: '' };
const raw = (fn: (d: Firestore) => Promise<unknown>) => env.withSecurityRulesDisabled(async (c) => { await fn(c.firestore() as unknown as Firestore); });
beforeEach(async () => {
  await env.clearFirestore(); await seedBase(env);
  await raw(async (d) => { await setDoc(doc(d, 'lw_leave_requests/R1'), REQ); await setDoc(doc(d, 'lw_weekly_schedules/2027-01-04_p-m2'), SCH); await setDoc(doc(d, 'lw_leave_history/H1'), HIS); });
});
const want = (r: object = REQ) => buildAwayEntries([{ id: '2027-01-04_p-m2', ...SCH }] as never, [{ id: 'R1', ...r }] as never, [{ id: 'H1', ...HIS }] as never);
const have = async (k: keyof typeof U = 'm1') => (await getDocs(collection(db(k), 'lw_public_away'))).docs.map((d) => ({ id: d.id, ...d.data() }) as PublicAway);

describe('全體看的休假／洽公名冊', () => {
  it('假參、管理者、連長可對齊；一般使用者讀得到但沒有假別與事由；沒登入讀不到', async () => {
    for (const k of ['hr', 'mgr', 'cmd'] as const) expect((await syncPublicAway(db(k), U[k].uid, want(), [])).failed).toBe(0);
    const got = await have();
    expect(got.map((g) => g.id).sort()).toEqual(['LH_H1', 'LR_R1', 'WS_2027-01-04_p-m2']);
    expect(JSON.stringify(got)).not.toMatch(/回診|COMFORT|OFFICIAL|PERSONAL/);
    await assertFails(getDocs(collection(anon(env), 'lw_public_away')));
    expect((await syncPublicAway(db('m1'), U.m1.uid, want(), [])).failed).toBe(3);
    expect((await syncPublicAway(db('sub'), U.sub.uid, want(), [])).failed).toBe(3);
  });
  it('沒核定、別人、舊版、洽公寫成休假、偷塞事由都擋', async () => {
    const e = want().find((x) => x.id === 'LR_R1')!;
    const { leaveTypes: _t, reason: _r, id: _i, ...ok } = e;
    const put = (x: object, id = 'LR_R1') => setDoc(doc(db('hr'), 'lw_public_away', id), { ...ok, updatedBy: U.hr.uid, updatedAt: serverTimestamp(), ...x });
    await assertSucceeds(put({}));
    await assertFails(put({ personId: 'p-m2' }));
    await assertFails(put({ revision: 1 }));
    await assertFails(put({ leaveDates: ok.officialDates, officialDates: [] }));
    await assertFails(put({ reason: '回診' }));
    await assertFails(put({ officialDates: ['看診'] }));
    await assertFails(put({}, 'LR_none'));
    await raw((d) => updateDoc(doc(d, 'lw_leave_requests/R1'), { status: 'PENDING_COMMANDER' }));
    await assertFails(put({}));
  });
  it('來源還有效時不能刪；退回或刪掉來源後會清掉', async () => {
    await syncPublicAway(db('hr'), U.hr.uid, want(), []);
    await assertFails(deleteDoc(doc(db('hr'), 'lw_public_away/LR_R1')));
    await raw(async (d) => { await updateDoc(doc(d, 'lw_leave_requests/R1'), { status: 'REJECTED_BY_HR', revision: 3 }); await deleteDoc(doc(d, 'lw_leave_history/H1')); });
    const now = want({ ...REQ, status: 'REJECTED_BY_HR', revision: 3 }).filter((x) => x.id !== 'LH_H1');
    expect((await syncPublicAway(db('hr'), U.hr.uid, now, await have('hr'))).failed).toBe(0);
    expect((await have()).map((g) => g.id)).toEqual(['WS_2027-01-04_p-m2']);
  });
});
