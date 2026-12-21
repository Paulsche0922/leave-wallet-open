import { describe, expect, it } from 'vitest';
import { formatComfortReport } from '../../src/utils/comfortReportText';
import { buildWalletYear } from '../../src/utils/walletEngine';
import { honorGrantedDays } from '../../src/services/honorGrantService';

describe('全連年度慰假一鍵報告', () => {
  it('依排組分組、同組依階級排，算總計；資料不足標待補，抓取時間在最後', () => {
    const text = formatComfortReport({
      year: 2027, capturedAtIso: '2027-01-05T09:30:00+08:00',
      rows: [
        { personDisplayName: '上兵 王小明', department: '一排', rankTier: 'ENLISTED', quota: 7, used: 2, remaining: 5 },
        { personDisplayName: '中士 陳大華', department: '一排', rankTier: 'NCO', quota: 14, used: 0, remaining: 14 },
        { personDisplayName: '上尉 林連長', department: '連部', rankTier: 'OFFICER', quota: 21, used: 3.5, remaining: 17.5 },
        { personDisplayName: '二兵 新兵', department: '一排', rankTier: 'ENLISTED', quota: null, used: 0, remaining: null },
      ],
    });
    expect(text).toBe([
      '【本連 2027 年度慰勞假統計】',
      '全連 4 員',
      '', '▍連部（1 員）',
      '1. 上尉 林連長　慰假 21 日（已休 3.5、剩 17.5）',
      '', '▍一排（3 員）',
      '2. 中士 陳大華　慰假 14 日（已休 0、剩 14）',
      '3. 上兵 王小明　慰假 7 日（已休 2、剩 5）',
      '4. 二兵 新兵　慰假：基本資料不足，待補',
      '', '抓取時間：116/01/05 09:30',
    ].join('\n'));
  });
});

describe('連長核給榮譽假計入存摺', () => {
  const grants = [
    { personId: 'p1', year: 2027, days: 1, status: 'ACTIVE' },
    { personId: 'p1', year: 2027, days: 0.5, status: 'ACTIVE' },
    { personId: 'p1', year: 2027, days: 2, status: 'REVOKED' },
    { personId: 'p1', year: 2026, days: 3, status: 'ACTIVE' },
    { personId: 'p2', year: 2027, days: 5, status: 'ACTIVE' },
  ] as const;
  it('只算本人、本年度、未撤銷的核給，加在期初上', () => {
    expect(honorGrantedDays(grants, 'p1', 2027)).toBe(1.5);
    const w = buildWalletYear({
      personId: 'p1', year: 2027, history: [], records: [], isIndigenous: false, honorGrants: grants,
      opening: { comfortQuota: 0, compensatory: 0, honor: 1, advanceDebt: 0, isApproved: true, pending: null },
    });
    const h = w.rows.find((r) => r.leaveType === 'HONOR')!;
    expect(h.opening).toBe(2.5);
    expect(h.remaining).toBe(2.5);
    expect(h.note).toMatch(/核給 1.5 日/);
  });
});

import { compareDepartment } from '../../src/utils/departmentOrder';
describe('排組固定順序（對齊點名簿）', () => {
  it('連部組→支援組→後勤班→通信班→第一排→第一～四班→第二排→第五～八班→勤務組，名單外排最後；舊寫法連部／一排對照', () => {
    const shuffled = ['勤務組', '第八班', '其他組', '第三班', '通信班', '第二排', '連部', '支援組', '第一班', '後勤班', '第一排', '第五班', '1排'];
    expect([...shuffled].sort(compareDepartment)).toEqual(['連部', '支援組', '後勤班', '通信班', '1排', '第一排', '第一班', '第三班', '第二排', '第五班', '第八班', '勤務組', '其他組']);
  });
});
