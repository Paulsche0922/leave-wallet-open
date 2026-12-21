import { describe, expect, it } from 'vitest';
import { masterTargets, rollcallPatch, selfIdentityIssue, splitDisplayName, toRollcallRank } from '../../src/utils/rollcallMaster';

const w = { name: '測試甲', rank: '一兵', department: '第二班' };
describe('點名簿名冊以休假存摺為主', () => {
  it('三項一致就不寫；二等兵與二兵視為相同', () => {
    expect(rollcallPatch(w, { name: '測試甲', rank: '一兵', squad: '第二班' })).toEqual({ patch: null, problem: null });
    expect(rollcallPatch({ ...w, rank: '二等兵' }, { name: '測試甲', rank: '二兵', squad: '第二班' }).patch).toBeNull();
  });
  it('升階、改名、換班組：分類跟著級職走，並留下前後對照', () => {
    const { patch } = rollcallPatch({ name: '測試乙', rank: '下士', department: '勤務組' }, { name: '測試甲', rank: '上兵', squad: '第二班' });
    expect(patch!.fields).toEqual({ name: '測試乙', rank: '下士', category: '士官', squad: '勤務組' });
    expect(patch!.detail).toBe('下士 測試乙：姓名 測試甲 → 測試乙；級職 上兵 → 下士；班組 第二班 → 勤務組（依休假存摺更新）');
  });
  it('點名簿不認得的級職或班組不寫，說明原因', () => {
    expect(rollcallPatch({ ...w, department: '伙房' }, { name: '測試甲', rank: '一兵', squad: '第二班' })).toMatchObject({ patch: null, problem: '點名簿沒有「伙房」這個班組' });
    expect(toRollcallRank('少將')).toBeNull();
  });
  it('本人填寫檢查與公開名冊拆欄', () => {
    expect(selfIdentityIssue(w)).toBeNull();
    expect(selfIdentityIssue({ ...w, name: '  ' })).toBe('姓名要填 1～20 個字');
    expect(selfIdentityIssue({ ...w, rank: '' })).toBe('請點選你的級職');
    expect(selfIdentityIssue({ ...w, department: '一排' })).toBe('請點選你的班組');
    expect(splitDisplayName('一兵 測試甲')).toEqual({ rank: '一兵', name: '測試甲' });
  });
  it('性別：有帶才比對；離退標移除，但同一人已由在職者接手就不移除；未核定不處理', () => {
    expect(rollcallPatch({ ...w, gender: 'FEMALE' }, { name: '測試甲', rank: '一兵', squad: '第二班', female: false }).patch).toMatchObject({ fields: { female: true } });
    expect(rollcallPatch(w, { name: '測試甲', rank: '一兵', squad: '第二班', female: true }).patch).toBeNull();
    const row = (personId: string, employmentStatus = 'ACTIVE', isApproved = true) => ({ personId, personDisplayName: `一兵 ${personId}`, department: '第二班', employmentStatus, isApproved });
    const out = masterTargets([row('a'), row('b', 'ARCHIVED_DISCHARGED'), row('c', 'ARCHIVED_DISCHARGED'), row('d', 'ACTIVE', false), row('e')],
      new Map([['a', 'p1'], ['b', 'p2'], ['c', 'p1'], ['d', 'p4'], ['e', null]]), new Map([['a', 'MALE' as const]]));
    expect(out.map((t) => [t.rollcallPersonId, t.archived, t.identity.gender])).toEqual([['p1', false, 'MALE'], ['p2', true, undefined]]);
  });
});
