import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { saveAbsencePeriods } from '../../src/services/absencePeriodService';
import type { AbsencePeriod } from '../../src/types/comfortAndCalendarModels';

let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const P: AbsencePeriod = { id: 'AP_1', kind: 'TRAINING', startDate: '2027-03-01', endDate: '2027-05-31', returnDate: null, note: '士官高級班' };

describe('假參／連長設定留停、受訓等不在營期間', () => {
  it('假參可設定不在營期間，本人讀得到說明；一般使用者不能自己改', async () => {
    await assertSucceeds(saveAbsencePeriods(db('hr'), { personId: 'p-m1', record: null, absencePeriods: [P], note: '假參新增：受訓', actorUid: U.hr.uid }));
    const d = (await getDoc(doc(db('m1'), 'lw_absence_records/p-m1'))).data()!;
    expect(d.absencePeriods).toHaveLength(1);
    expect(d.lastChangeNote).toBe('假參新增：受訓');
    await assertFails(saveAbsencePeriods(db('m1'), { personId: 'p-m1', record: null, absencePeriods: [], note: '自己刪', actorUid: U.m1.uid }));
  });

  it('假參不能動先前服役段；連長可以', async () => {
    const seg = [{ id: 'S1', startDate: '2020-01-01', endDate: '2021-01-01', note: '' }];
    await assertFails(setDoc(doc(db('hr'), 'lw_absence_records/p-m1'), {
      personId: 'p-m1', priorSegments: seg, absencePeriods: [], updatedBy: U.hr.uid, updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(setDoc(doc(db('cmd'), 'lw_absence_records/p-m1'), {
      personId: 'p-m1', priorSegments: seg, absencePeriods: [], updatedBy: U.cmd.uid, updatedAt: serverTimestamp(),
    }));
    await assertSucceeds(saveAbsencePeriods(db('hr'), {
      personId: 'p-m1', record: { personId: 'p-m1', priorSegments: seg, absencePeriods: [] }, absencePeriods: [P], note: '假參新增', actorUid: U.hr.uid,
    }));
  });
});
