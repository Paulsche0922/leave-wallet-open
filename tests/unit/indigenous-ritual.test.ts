import { describe, expect, it } from 'vitest';
import {
  BUILTIN_CONFIRMED_2026_NOTICE, INDIGENOUS_TRIBES, normalizeTribeName,
} from '../../src/constants/indigenousTribes';
import type { LeaveRecord, Personnel, PersonProfile, RitualYearNotice } from '../../src/types/models';
import { allocateScheduleToDays } from '../../src/utils/dailyLeaveAllocator';
import { resolveEffectiveProfile } from '../../src/utils/effectiveProfileResolver';
import {
  lookupTribeRitualsForYear, resolveLunarRangeToSolar, validateAndEnrichRitualAllocation,
} from '../../src/utils/indigenousRitualEngine';
import {
  buildFailedSyncMeta, enrichBulletinFromDetailHtml, extractApplicableYear,
  parseCeremonyTableRows, parseCipPortalHtml, planRitualNoticeSync,
} from '../../src/utils/indigenousRitualSyncEngine';
import { buildWalletYear } from '../../src/utils/walletEngine';
import {
  buildWeeklyScheduleDraft, buildYearMonthlySummaries, validateAndApplyLeaveReport,
} from '../../src/utils/weeklyScheduleEngine';

function mkPerson(id: string, over: Partial<PersonProfile> = {}, approved = true): Personnel {
  const p: PersonProfile = {
    name: '測試原民兵', rank: '上兵', rankTier: 'ENLISTED', serviceType: 'VOLUNTEER', department: '一排',
    gender: 'MALE', isIndigenous: true, indigenousTribe: '阿美族', parentTribe: '排灣族', spouseTribe: '卑南族',
    residenceZone: 'LOCAL_COUNTY', expectedDischargeDate: '2030-06-30', commissionDate: null, nightOutTier: 'PASS_ONLY',
    ...over,
  };
  return {
    personId: id, rollcallPersonId: `rc-${id}`, phone: '0911888777', employmentStatus: 'ACTIVE',
    submittedProfile: p, approvedProfile: approved ? p : null, approvalStatus: approved ? 'APPROVED' : 'PENDING',
    createdByMode: 'SEED', createdBy: 'seed', accountUid: `u-${id}`, mustRefillBalancesOnReturn: false,
  };
}

describe('原住民族別正規化與國軍休請假作業規定第五點檢核', () => {
  it('完整涵蓋原民會法定 17 族，支援「達悟族→雅美族」與省去「族」字正規化，拒絕非法族別', () => {
    expect(INDIGENOUS_TRIBES).toHaveLength(17);
    expect(normalizeTribeName('西拉雅')).toBe('西拉雅族');
    expect(normalizeTribeName('Siraya 西拉雅族', false)).toBe('西拉雅族');
    expect(normalizeTribeName('達悟族')).toBe('雅美族');
    expect(normalizeTribeName('太魯閣')).toBe('太魯閣族');
    expect(normalizeTribeName('未註記族別', true)).toBe('未註記族別');
    expect(normalizeTribeName('未註記族別', false)).toBeNull();
    expect(normalizeTribeName('火星族')).toBeNull();
  });

  it('本人須具已核定原住民身分始得申請；可擇本人、父母或配偶族別，並支援前後一日工作日與農曆祭儀', () => {
    // 1. 非原住民（即使配偶欄誤填也不具資格）與未核定保底人員一律擋下
    const nonIndig = resolveEffectiveProfile(mkPerson('p-non', { isIndigenous: false, indigenousTribe: null, spouseTribe: '阿美族' }));
    expect(validateAndEnrichRitualAllocation({
      effProfile: nonIndig,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'SPOUSE', ritualTribe: '阿美族' },
      allocatedDates: ['2026-08-10'], leaveStartDate: '2026-08-10', leaveEndDate: '2026-08-10', storedNotices: [],
    }).errors[0]).toMatch(/未具已核定原住民身分/);

    const unapproved = resolveEffectiveProfile(mkPerson('p-pend', { isIndigenous: true, indigenousTribe: '阿美族' }, false));
    expect(validateAndEnrichRitualAllocation({
      effProfile: unapproved,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '' },
      allocatedDates: ['2026-08-10'], leaveStartDate: '2026-08-10', leaveEndDate: '2026-08-10', storedNotices: [],
    }).errors[0]).toMatch(/未具已核定原住民身分/);

    // 2. 本人（阿美族）、父母（排灣族，含前一日工作日 2026-06-30 週二）、配偶（邵族農曆 7/1 = 2026-08-13）
    const p = mkPerson('p-multi', { indigenousTribe: '阿美族', parentTribe: '排灣族', spouseTribe: '邵族' });
    const eff = resolveEffectiveProfile(p);

    const selfOk = validateAndEnrichRitualAllocation({
      effProfile: eff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'SELF' },
      allocatedDates: ['2026-12-21'], leaveStartDate: '2026-12-21', leaveEndDate: '2026-12-21', storedNotices: [],
    });
    expect(selfOk.errors).toEqual([]);
    expect(selfOk.enriched?.ritualTribe).toBe('阿美族');
    expect(selfOk.noticeYear).toBe(2026);

    // 冒用非本人族別選 SELF → 擋下
    const fakeSelf = validateAndEnrichRitualAllocation({
      effProfile: eff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'SELF', ritualTribe: '太魯閣族' },
      allocatedDates: ['2026-09-15'], leaveStartDate: '2026-09-15', leaveEndDate: '2026-09-15', storedNotices: [],
    });
    expect(fakeSelf.errors[0]).toMatch(/不符/);

    // 父母排灣族收穫祭 2026-07-01～10-31，依原民會公告事項三可申請前一日工作日 2026-06-30（週二）
    const parentAdj = validateAndEnrichRitualAllocation({
      effProfile: eff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'PARENT', ritualTribe: '排灣族' },
      allocatedDates: ['2026-06-30'], leaveStartDate: '2026-06-30', leaveEndDate: '2026-06-30', storedNotices: [],
    });
    expect(parentAdj.errors).toEqual([]);
    expect(parentAdj.enriched?.ritualName).toMatch(/收穫祭/);

    // 配偶邵族農曆 7/1 狩獵前祭（2026-08-13）
    const lunar = resolveLunarRangeToSolar(2026, { startMonth: 7, startDay: 1, endMonth: 7, endDay: 1 });
    expect(lunar).toEqual({ startDate: '2026-08-13', endDate: '2026-08-13' });
    const spouseLunar = validateAndEnrichRitualAllocation({
      effProfile: eff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'SPOUSE', ritualTribe: '邵族' },
      allocatedDates: ['2026-08-13'], leaveStartDate: '2026-08-13', leaveEndDate: '2026-08-13', storedNotices: [],
    });
    expect(spouseLunar.errors).toEqual([]);
    expect(spouseLunar.enriched?.ritualName).toMatch(/Matansuun/);

    // 本人「未註記族別」：選 SELF 擋下並引導改擇父母／配偶族別；選 PARENT 通過
    const unregEff = resolveEffectiveProfile(mkPerson('p-unreg', { indigenousTribe: '未註記族別', parentTribe: '太魯閣族' }));
    expect(validateAndEnrichRitualAllocation({
      effProfile: unregEff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'SELF' },
      allocatedDates: ['2026-09-10'], leaveStartDate: '2026-09-10', leaveEndDate: '2026-09-10', storedNotices: [],
    }).errors[0]).toMatch(/尚未註記原住民族別/);
    expect(validateAndEnrichRitualAllocation({
      effProfile: unregEff,
      allocation: { leaveType: 'INDIGENOUS', days: 1, reason: '', ritualRelation: 'PARENT', ritualTribe: '太魯閣族' },
      allocatedDates: ['2026-09-10'], leaveStartDate: '2026-09-10', leaveEndDate: '2026-09-10', storedNotices: [],
    }).errors).toEqual([]);
  });
});

describe('跨年度祭儀：額度歸屬公告年度，排假畫面按實際日期顯示', () => {
  it('2026 公告之卑南族跨年年祭（2026-12-15～2027-01-05）於 2027/01/04～01/05 排假：排假顯示在 2027 年 1 月，存摺扣 2026 年度額度', () => {
    const p = mkPerson('p-puyuma', { indigenousTribe: '阿美族', spouseTribe: '卑南族' });
    const { entry } = buildWeeklyScheduleDraft({
      weekStart: '2026-12-28', person: p, punishments: [], mode: 'LEAVE',
      leaveStartDate: '2027-01-02', leaveEndDate: '2027-01-05', scheduledDays: 4,
      regularHolidayDays: 2, staybehindDays: 0, staybehindReason: '', today: '2026-12-20',
    });

    const walletForYear = (yr: number) => buildWalletYear({
      personId: p.personId, year: yr, history: [], records: [], opening: null, isIndigenous: true,
    });

    const noReason = validateAndApplyLeaveReport({
      entry: entry!, person: p, restoreEarlyLeave: null, wallet: walletForYear(2027), walletForYear, ritualNotices: [], lockAdvanceLeave: false,
      allocations: [{ leaveType: 'INDIGENOUS', days: 2, reason: '', ritualRelation: 'SPOUSE', ritualTribe: '卑南族' }],
    });
    expect(noReason.errors.join()).toMatch(/歲時祭儀假須填寫事由/);

    const rep = validateAndApplyLeaveReport({
      entry: entry!,
      person: p,
      allocations: [{ leaveType: 'INDIGENOUS', days: 2, reason: '參加年祭', ritualRelation: 'SPOUSE', ritualTribe: '卑南族' }],
      restoreEarlyLeave: null,
      wallet: walletForYear(2027),
      walletForYear,
      ritualNotices: [],
      lockAdvanceLeave: false,
    });
    expect(rep.errors).toEqual([]);
    expect(rep.updated!.allocations[0].ritualNoticeYear).toBe(2026);
    expect(rep.updated!.allocations[0].ritualName).toMatch(/'amiyan/);

    const approvedSched = { ...rep.updated!, status: 'APPROVED' as const };
    const daily = allocateScheduleToDays(approvedSched);
    expect(daily.map((d) => `${d.date}:${d.tag}:${d.ritualMeta?.noticeYear ?? '-'}`)).toEqual([
      '2027-01-02:REGULAR:-',
      '2027-01-03:REGULAR:-',
      '2027-01-04:INDIGENOUS:2026',
      '2027-01-05:INDIGENOUS:2026',
    ]);

    // 正式假單歸屬 2026 公告年度，起訖保留 2027-01-04～2027-01-05 實際日期
    const approvedRecord: LeaveRecord = {
      id: `WSR_${approvedSched.id}_2026_INDIGENOUS`,
      personId: p.personId,
      year: 2026,
      leaveType: 'INDIGENOUS',
      startAt: '2027-01-04T00:00:00+08:00',
      endAt: '2027-01-05T23:59:59+08:00',
      days: 2,
      status: 'APPROVED',
      revision: 1,
      sourceScheduleId: approvedSched.id,
      ritualNoticeYear: 2026,
      ritualRelation: 'SPOUSE',
      ritualTribe: '卑南族',
      ritualName: "'amiyan 年祭（跨年度祭期）",
    };

    // 排假月曆摘要：顯示於實際日期所在之 2027 年 1 月（共 4 日：例假 2 日＋歲時祭儀假 2 日），2026 年 12 月為 0 日
    const cards2026 = buildYearMonthlySummaries(2026, [approvedSched], [approvedRecord], []);
    const cards2027 = buildYearMonthlySummaries(2027, [approvedSched], [approvedRecord], []);
    expect(cards2026[11].leaveDays).toBe(0);
    expect(cards2027[0].leaveDays).toBe(4);
    expect(cards2027[0].byTag).toEqual([
      { tag: 'REGULAR', label: '例假', days: 2 },
      { tag: 'INDIGENOUS', label: '歲時祭儀假', days: 2 },
    ]);

    // 存摺額度：扣在 2026 公告年度（已用 2 日、剩餘 1 日），2027 年度仍保有完整 3 日！
    const w2026 = buildWalletYear({ personId: p.personId, year: 2026, history: [], records: [approvedRecord], opening: null, isIndigenous: true });
    const w2027 = buildWalletYear({ personId: p.personId, year: 2027, history: [], records: [approvedRecord], opening: null, isIndigenous: true });
    expect(w2026.rows.find((r) => r.leaveType === 'INDIGENOUS')).toMatchObject({ opening: 3, usedDays: 2, remaining: 1 });
    expect(w2027.rows.find((r) => r.leaveType === 'INDIGENOUS')).toMatchObject({ opening: 3, usedDays: 0, remaining: 3 });

    // 若 2026 公告年度僅剩 1 日，再以同一跨年祭儀於 2027/01/05 申請 2 日 → 超出 2026 公告年度 3 日上限，精準阻擋！
    const overQuota = validateAndEnrichRitualAllocation({
      effProfile: resolveEffectiveProfile(p),
      allocation: { leaveType: 'INDIGENOUS', days: 2, reason: '', ritualRelation: 'SPOUSE', ritualTribe: '卑南族' },
      allocatedDates: ['2027-01-04', '2027-01-05'],
      leaveStartDate: '2027-01-04',
      leaveEndDate: '2027-01-05',
      storedNotices: [],
      walletForYear: (yr) => (yr === 2026 ? w2026 : w2027),
    });
    expect(overQuota.errors[0]).toMatch(/2026 公告年度歲時祭儀假剩餘額度不足/);
  });
});

describe('原民會公告動態追蹤：不寫死年份、不順延舊日期、待公告顯示、新公告／更正與失敗保留', () => {
  it('未公告之 2027、2028 年度一律回傳「待公告（AWAITING_NOTICE）」，絕不自行順延 2026 舊日期', () => {
    const r2027 = lookupTribeRitualsForYear('阿美族', 2027, []);
    const r2028 = lookupTribeRitualsForYear('排灣族', 2028, []);
    expect(r2027.status).toBe('AWAITING_NOTICE');
    expect(r2027.windows).toHaveLength(0);
    expect(r2028.status).toBe('AWAITING_NOTICE');

    // 嘗試在尚未公告的 2027 年 8 月排阿美族豐年祭 → 擋下並提示「待公告」
    const eff = resolveEffectiveProfile(mkPerson('p1'));
    const blocked = validateAndEnrichRitualAllocation({
      effProfile: eff,
      allocation: { leaveType: 'INDIGENOUS', days: 2, reason: '', ritualRelation: 'SELF' },
      allocatedDates: ['2027-08-10', '2027-08-11'],
      leaveStartDate: '2027-08-10',
      leaveEndDate: '2027-08-11',
      storedNotices: [],
    });
    expect(blocked.errors[0]).toMatch(/2027 年度.*待公告/);
  });

  it('動態解析 116（2027）、一百十七（2028）、120（2031）年度公告與重行更正 HTML，並支援更新失敗保留上次確認資料', () => {
    expect(extractApplicableYear('公告116年度原住民族歲時祭儀放假日期')).toBe(2027);
    expect(extractApplicableYear('修正一百十七年度原住民族歲時祭儀放假日期')).toBe(2028);
    expect(extractApplicableYear('公告日期 / 120年度 公告原住民族歲時祭儀放假日期')).toBe(2031);

    const mockPortalHtml = `
      <div class="l_items4">
        <a href="AABBCCDD112233445566778899001122-info.html">
          <div class="cate">公告日期 / 117年度</div>
          <div class="h3title">公告一百十七年度原住民族歲時祭儀放假日期<time>2027/11/20</time></div>
          <p>公告117年度各族歲時祭儀放假日期</p>
        </a>
      </div>
      <div class="l_items4">
        <a href="11223344556677889900AABBCCDDEEFF-info.html">
          <div class="cate">公告日期 / 116年度</div>
          <div class="h3title">重行公告116年度原住民族歲時祭儀放假日期<time>2027/03/15</time></div>
          <p>更正賽夏族歲時祭儀放假區間</p>
        </a>
      </div>
    `;
    const mockDetailHtml = `
      <div>上線日期:2027/03/15 更新時間:2027/03/15 14:20:00</div>
      <a href="/data/news/202703/T-2027amend.pdf">修正附表.pdf</a>
    `;

    const bulletins = parseCipPortalHtml(mockPortalHtml);
    expect(bulletins).toHaveLength(2);
    expect(bulletins[0]).toMatchObject({ applicableYear: 2028, isAmendment: false });
    const enriched2027 = enrichBulletinFromDetailHtml(bulletins[1], mockDetailHtml);
    expect(enriched2027).toMatchObject({
      applicableYear: 2027,
      isAmendment: true,
      updatedAtText: '2027-03-15T14:20:00+08:00',
      attachmentUrls: ['https://www.cip.gov.tw/data/news/202703/T-2027amend.pdf'],
    });

    // 假設 2027 原本已有 v1 已確認公告；追蹤到 2027 更正與 2028 新公告時：
    // 2027 原已確認 ceremonies 保持不變、新更正掛入 pendingCandidate；2028 建立 PENDING_REVIEW
    const parsed2027v1 = parseCeremonyTableRows('賽夏族,paSta\'ay 巴斯達隘,2027-11-01,2027-11-30', 2027);
    expect(parsed2027v1.errors).toEqual([]);
    const existing2027: RitualYearNotice = {
      ...BUILTIN_CONFIRMED_2026_NOTICE,
      applicableYear: 2027,
      title: '公告116年度原住民族歲時祭儀放假日期',
      publishedDate: '2026-11-10',
      sourceUpdatedAt: '2026-11-10T09:00:00+08:00',
      version: 1,
      ceremonies: parsed2027v1.ceremonies,
    };

    const plan = planRitualNoticeSync({
      feed: {
        portalHtml: mockPortalHtml,
        details: [{ url: bulletins[1].detailUrl, html: mockDetailHtml }],
      },
      existingDocs: [existing2027],
      prevMeta: null,
      syncedAtIso: '2027-03-16T08:00:00+08:00',
    });

    const up2027 = plan.upserts.find((u) => u.applicableYear === 2027)!;
    const up2028 = plan.upserts.find((u) => u.applicableYear === 2028)!;
    expect(up2027.status).toBe('CONFIRMED');
    expect(up2027.ceremonies).toEqual(parsed2027v1.ceremonies); // 假參核對前保留原已確認日期！
    expect(up2027.pendingCandidate?.isAmendment).toBe(true);
    expect(up2028.status).toBe('PENDING_REVIEW');
    expect(up2028.ceremonies).toEqual([]); // 絕不把 2026/2027 舊日期自動順延塞進 2028！

    // 更新失敗：回傳 FAILED 中繼資料，原已確認之 existing2027 完全不受影響
    const failedMeta = buildFailedSyncMeta(plan.nextMeta, 'HTTP 503 Service Unavailable', '2027-03-17T08:00:00+08:00');
    expect(failedMeta.lastCheckStatus).toBe('FAILED');
    expect(failedMeta.lastSuccessAt).toBe('2027-03-16T08:00:00+08:00');
    expect(failedMeta.discoveredBulletins).toHaveLength(2);
  });

  it('未來年度（2027、2028、2029、2035）免改程式碼驗證：16 族官方中英並列格式、單欄區間／農曆動態換算、無年份標題推導，且未公告年度絕不沿用去年日期', () => {
    // 1. 原民會官方附表 16 族中英並列／含空白寫法皆精準唯一對應，模糊並列（兩族同格）或非法族別拒絕
    const officialBilingual16: [string, string][] = [
      ['amis 阿美族', '阿美族'],
      ['atayal 泰雅族', '泰雅族'],
      ['paiwan 排灣族', '排灣族'],
      ['Bunun 布農族', '布農族'],
      ['Pinuyumayan (卑南族)', '卑南族'],
      ['Rukai 魯凱族 (Ngudradrekai)', '魯凱族'],
      ['Cou 鄒 族', '鄒族'],
      ['SaiSiyat 賽夏族', '賽夏族'],
      ['Yami 雅美族', '雅美族'],
      ['Thau 邵族', '邵族'],
      ['kevalan 噶瑪蘭族', '噶瑪蘭族'],
      ['Truku 太魯閣族', '太魯閣族'],
      ['sakizaya 撒奇萊雅族', '撒奇萊雅族'],
      ['Sediq 賽德克族', '賽德克族'],
      ["Hla'alua 拉阿魯哇族", '拉阿魯哇族'],
      ['kanakanavu 卡那卡那富族', '卡那卡那富族'],
    ];
    for (const [raw, expected] of officialBilingual16) {
      expect(normalizeTribeName(raw, false)).toBe(expected);
    }
    expect(normalizeTribeName('阿美族／泰雅族', false)).toBeNull();

    // 2. 尚未公告的未來年度（2027、2028、2029、2035）對全 16 族一律回傳「待公告」，絕不沿用上一年日期
    for (const futureYear of [2027, 2028, 2029, 2035]) {
      for (const tribe of INDIGENOUS_TRIBES) {
        const res = lookupTribeRitualsForYear(tribe, futureYear, []);
        expect(res.status).toBe('AWAITING_NOTICE');
        expect(res.windows).toEqual([]);
      }
    }

    // 3. 未來年度原民會三欄式表格（含農曆單日、農曆跨月、跨年度次年日期）於 2027 與 2028 自動對應不同國曆日期
    const officialRows = [
      'amis 阿美族\t捕魚祭(海祭)\t3月1日至6月30日',
      'Pinuyumayan (卑南族)\t\'amiyan(年祭)\t12月15日至次年1月5日',
      'Thau 邵族\tMatansuun 狩獵前祭\t農曆7月1日',
      'sakizaya 撒奇萊雅族\tmila\'dis 海神祭\t農曆2月1日至6月30日',
      'Cou 鄒 族\tmayasvi 戰祭\t2月1日至8月31日',
    ].join('\n');
    const p2027 = parseCeremonyTableRows(officialRows, 2027);
    const p2028 = parseCeremonyTableRows(officialRows, 2028);
    expect(p2027.errors).toEqual([]);
    expect(p2028.errors).toEqual([]);
    expect(p2027.ceremonies.find((c) => c.tribe === '卑南族')).toMatchObject({
      startDate: '2027-12-15', endDate: '2028-01-05', isCrossYear: true,
    });
    const thau2027 = p2027.ceremonies.find((c) => c.tribe === '邵族')!;
    const thau2028 = p2028.ceremonies.find((c) => c.tribe === '邵族')!;
    expect(thau2027.startDate.slice(0, 4)).toBe('2027');
    expect(thau2028.startDate.slice(0, 4)).toBe('2028');
    expect(thau2027.startDate.slice(5)).not.toBe(thau2028.startDate.slice(5)); // 農曆每年對應不同國曆月日

    // 4. 未來年度原民會若比照 2026/07/29 格式省略標題年份（僅寫「公告原住民族歲時祭儀放假日期」），或年份僅在附件 title 屬性，皆免改碼自動辨識
    const futurePortal = `
      <div class="l_items4"><a href="FUTURE20290710ABCDEF-info.html">
        <div class="cate">歲時祭儀專區 / 公告日期</div>
        <div class="h3title">公告原住民族歲時祭儀放假日期<time>2029/07/10</time></div>
        <p>公告原住民族歲時祭儀放假日期</p>
      </a></div>
      <div class="l_items4"><a href="FUTURE2030DEC15ABCDEF-info.html">
        <div class="cate">歲時祭儀專區 / 公告日期</div>
        <div class="h3title">公告原住民族歲時祭儀放假日期<time>2029/12/15</time></div>
        <p>公告原住民族歲時祭儀放假日期</p>
      </a></div>
    `;
    const parsedFuture = parseCipPortalHtml(futurePortal);
    expect(parsedFuture[0].applicableYear).toBe(2029);
    // 第二筆雖於 2029/12/15 上線，但內頁附件 title 寫明「119年度」（2030）→ 自動修正為 2030 年度！
    const enriched2030 = enrichBulletinFromDetailHtml(
      parsedFuture[1],
      '<a href="/data/news/202912/T-1.pdf" title="下載檔案:119年度原住民族歲時祭儀放假日期.pdf">原住民族歲時祭儀放假日期.pdf</a>',
    );
    expect(enriched2030.applicableYear).toBe(2030);
  });
});
