import { describe, expect, it } from 'vitest';
import { BUILTIN_CONFIRMED_2026_NOTICE, INDIGENOUS_TRIBES } from '../../src/constants/indigenousTribes';
import type { RitualYearNotice } from '../../src/types/models';
import { buildConfirmedNoticeMap, lookupTribeRitualsForYear } from '../../src/utils/indigenousRitualEngine';
import { parseCeremonyTableRows } from '../../src/utils/indigenousRitualSyncEngine';

describe('原住民族歲時祭儀公告：僅由假參依年度與族別人工填入、未填顯示待公告、既有公告資料保留', () => {
  it('未填入之未來年度（如 2027、2028）一律回傳 AWAITING_NOTICE（待公告），絕不順延 2026 舊日期，且既有 2026 16 族公告完整保留', () => {
    // 西拉雅族 2026/7 月底才核定，7/9 的 2026 公告沒有該族日期
    expect(lookupTribeRitualsForYear('西拉雅族', 2026, []).windows).toEqual([]);
    for (const tribe of INDIGENOUS_TRIBES.filter((t) => t !== '西拉雅族')) {
      const y2026 = lookupTribeRitualsForYear(tribe, 2026, []);
      expect(y2026.status).toBe('CONFIRMED');
      expect(y2026.windows.length).toBeGreaterThan(0);

      const y2027 = lookupTribeRitualsForYear(tribe, 2027, []);
      expect(y2027.status).toBe('AWAITING_NOTICE');
      expect(y2027.windows).toHaveLength(0);
    }

    // 跨年祭儀（如 2026 公告之卑南族年祭跨至 2027 年初）在 2027 待公告時仍保留於 prevYearCrossWindows 供跨年申請
    const puyuma2027 = lookupTribeRitualsForYear('卑南族', 2027, []);
    expect(puyuma2027.status).toBe('AWAITING_NOTICE');
    expect(puyuma2027.prevYearCrossWindows.length).toBeGreaterThan(0);
    expect(puyuma2027.prevYearCrossWindows[0].applicableYear).toBe(2026);
  });

  it('假參按年度與族別人工填入或更正後：指定年度轉為 CONFIRMED，未填之下一年度仍維持待公告，既有 2026 公告不變動', () => {
    const parsed = parseCeremonyTableRows(
      '阿美族,malalikid 豐年祭,2027-07-01,2027-10-06\n賽夏族,paSta\'ay 巴斯達隘,2027-11-01,2027-11-15',
      2027,
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.ceremonies).toHaveLength(2);

    const manual2027: RitualYearNotice = {
      ...BUILTIN_CONFIRMED_2026_NOTICE,
      applicableYear: 2027,
      title: '公告116年度原住民族歲時祭儀放假日期',
      docNumber: '原民綜字第1160012345號',
      publishedDate: '2027-06-12',
      sourceUpdatedAt: '2027-06-12T10:00:00+08:00',
      syncedAt: '2027-06-12T10:00:00+08:00',
      confirmedAt: '2027-06-12T10:00:00+08:00',
      confirmedBy: 'u-hr',
      isAmendment: false,
      amendmentNote: '',
      version: 1,
      ceremonies: parsed.ceremonies,
      pendingCandidate: null,
    };

    const map = buildConfirmedNoticeMap([manual2027]);
    expect(map.get(2026)?.ceremonies).toEqual(BUILTIN_CONFIRMED_2026_NOTICE.ceremonies);
    expect(lookupTribeRitualsForYear('阿美族', 2027, [manual2027]).status).toBe('CONFIRMED');
    expect(lookupTribeRitualsForYear('阿美族', 2028, [manual2027]).status).toBe('AWAITING_NOTICE');
  });
});
