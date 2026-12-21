import { describe, expect, it } from 'vitest';
import type { Personnel } from '../../src/types/models';
import { autoJoinCandidates, planAutoJoin, similarName } from '../../src/utils/rollcallAutoJoin';

const p = (personId: string, rank: string, name: string, o: object = {}) => {
  const profile = { name, rank };
  return { personId, rollcallPersonId: null, employmentStatus: 'ACTIVE', submittedProfile: profile, approvedProfile: profile, ...o } as unknown as Personnel;
};
const r = (id: string, rank: string, name: string) => ({ id, rank, name, category: '士兵', squad: '通信班', active: true });

describe('新人自動進點名簿', () => {
  it('只收已核定、沒對過的在職者；手動解除過（鏡像 null）、已對上、已離退都不動', () => {
    const people = [p('new', '一兵', '測試甲'), p('wait', '一兵', '測試乙', { approvedProfile: null }), p('off', '一兵', '測試丙'), p('done', '一兵', '測試丁', { rollcallPersonId: 'x' }), p('gone', '一兵', '測試戊', { employmentStatus: 'ARCHIVED_DISCHARGED' })];
    expect(autoJoinCandidates(people, new Map([['off', null]])).map((x) => x.personId)).toEqual(['new']);
  });
  it('唯一相符就對上（二等兵＝二兵）、沒有就新增；級職不同或只差一字留給人確認', () => {
    const people = [p('a', '二等兵', '測試甲'), p('b', '一兵', '全新人'), p('c', '上兵', '測試丙'), p('d', '一兵', '王大名')];
    const plan = planAutoJoin(people, people, [r('p1', '二兵', '測試甲'), r('p3', '一兵', '測試丙'), r('p4', '一兵', '王大明')]);
    expect(plan.link).toEqual([{ personId: 'a', rollcallPersonId: 'p1' }]);
    expect(plan.create.map((x) => x.personId)).toEqual(['b']);
    expect([similarName('王大名', '王大明'), similarName('王明', '王名'), similarName('王大明', '王大明')]).toEqual([true, false, false]);
  });
});
