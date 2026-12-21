import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc } from 'firebase/firestore';
import { asUser, makeEnv, seedBase, U } from './helpers';
import { createSwapRequest, respondToSwapRequest } from '../../src/services/swapService';
import { cancelSwapTrade, setMySwapConfirm, submitSwapToCommander } from '../../src/services/swapTradeService';
import type { SwapRequest } from '../../src/types/models';

/** 交易式換班：甲乙各自確認（可取消）→ 任一方送連長 → 連長可撤銷 */
let env: RulesTestEnvironment;
beforeAll(async () => { env = await makeEnv(); });
afterAll(async () => { await env.cleanup(); });
beforeEach(async () => { await env.clearFirestore(); await seedBase(env); });

const db = (k: keyof typeof U) => asUser(env, U[k].uid, U[k].phone);
const read = async (k: keyof typeof U) => ({ id: 'T1', ...(await getDoc(doc(db(k), 'lw_swap_requests/T1'))).data() }) as SwapRequest;
const patch = { mode: 'LEAVE', leaveStartDate: '2027-04-10', leaveEndDate: '2027-04-11', scheduledDays: 2, regularHolidayDays: 2, nonRegularDays: 0, staybehindDays: 0, staybehindDates: [], staybehindReason: '', startAt: null, endAt: null };
const create = () => createSwapRequest(db('m1'), {
  requesterPersonId: 'p-m1', requesterDisplayName: '上兵 王小明', requesterDepartment: '一排', requesterScheduleId: 'S1',
  requesterBeforeSummary: '留守', requesterAfterPatch: patch as never,
  targetPersonId: 'p-m2', targetDisplayName: '上兵 李大華', targetDepartment: '一排', targetScheduleId: 'S2',
  targetBeforeSummary: '休假', targetAfterPatch: { ...patch, mode: 'STAYBEHIND' } as never, reason: '家中有事互換', manningWarning: null,
}, U.m1.uid, 'T1');

describe('lw_swap_requests 交易式流程', () => {
  it('乙確認 → 甲取消確認 → 不能送；甲再確認 → 乙送連長；甲撤回送審 → 回交易中', async () => {
    await create();
    await assertSucceeds(respondToSwapRequest(db('m2'), await read('m2'), { accept: true, actorUid: U.m2.uid, actorPersonId: 'p-m2' }));
    expect((await read('m1')).status).toBe('AWAITING_COUNTERPARTY');
    await assertSucceeds(setMySwapConfirm(db('m1'), await read('m1'), { confirm: false, actorUid: U.m1.uid, actorPersonId: 'p-m1' }));
    await expect(submitSwapToCommander(db('m2'), await read('m2'), U.m2.uid)).rejects.toThrow(/雙方都按/);
    await assertSucceeds(setMySwapConfirm(db('m1'), await read('m1'), { confirm: true, actorUid: U.m1.uid, actorPersonId: 'p-m1' }));
    await assertSucceeds(submitSwapToCommander(db('m2'), await read('m2'), U.m2.uid));
    expect((await read('cmd')).status).toBe('PENDING_COMMANDER');
    await assertSucceeds(setMySwapConfirm(db('m1'), await read('m1'), { confirm: false, actorUid: U.m1.uid, actorPersonId: 'p-m1' }));
    expect(await read('cmd')).toMatchObject({ status: 'AWAITING_COUNTERPARTY', requesterConfirmed: false });
  });
  it('乙方已同意後也能自己撤銷；第三人不能動；連長可撤銷', async () => {
    await create();
    await respondToSwapRequest(db('m2'), await read('m2'), { accept: true, actorUid: U.m2.uid, actorPersonId: 'p-m2' });
    await assertFails(cancelSwapTrade(db('sub'), await read('cmd'), { actorUid: U.sub.uid, byLabel: '副管理者' }));
    await assertFails(cancelSwapTrade(db('hr'), await read('cmd'), { actorUid: U.hr.uid, byLabel: '假參' }));
    await assertSucceeds(cancelSwapTrade(db('m2'), await read('m2'), { actorUid: U.m2.uid, byLabel: '上兵 李大華' }));
    expect((await read('cmd')).status).toBe('CANCELLED');
  });
  it('連長可撤銷已送審的交易', async () => {
    await create();
    await respondToSwapRequest(db('m2'), await read('m2'), { accept: true, actorUid: U.m2.uid, actorPersonId: 'p-m2' });
    await submitSwapToCommander(db('m1'), await read('m1'), U.m1.uid);
    await assertSucceeds(cancelSwapTrade(db('cmd'), await read('cmd'), { actorUid: U.cmd.uid, byLabel: '連長' }));
    expect((await read('cmd')).rejectionReason).toBe('連長 撤銷交易');
  });
});
