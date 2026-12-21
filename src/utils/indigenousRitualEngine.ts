import {
  BUILTIN_CONFIRMED_2026_NOTICE, INDIGENOUS_TRIBES, RITUAL_RELATION_LABELS, UNREGISTERED_TRIBE,
  RITUAL_PENDING_TRIBES, isOfficialTribe, normalizeTribeName, ritualPendingText, type IndigenousTribe,
} from '../constants/indigenousTribes';
import type {
  LeaveAllocation, RitualCeremonySpec, RitualRelation, RitualYearNotice, YMD,
} from '../types/models';
import type { EffectiveProfile } from './effectiveProfileResolver';
import { addDaysYmd, daysBetween, isValidYmd, isWeekendYmd } from './taipeiTime';
import type { WalletYear } from './walletEngine';

export { resolveLunarRangeToSolar } from './cipHtmlAndLunarParser';

/**
 * 國軍原住民族歲時祭儀假檢核與跨年公告年度歸屬引擎
 * 法源：《國軍軍官士官士兵休請假作業規定》第五點（law.mnd.gov.tw 1A003714035）＆原民會公告。
 */

export interface ResolvedCeremonyWindow {
  ceremony: RitualCeremonySpec;
  applicableYear: number;
  noticeTitle: string;
  docNumber: string;
  sourceUrl: string;
  sourceUpdatedAt: string;
  isAmendment: boolean;
  announcedStart: YMD;
  announcedEnd: YMD;
  /** 含原民會公告事項三「前後一日之工作日」後之實際可申請起日 */
  applyStart: YMD;
  /** 含原民會公告事項三「前後一日之工作日」後之實際可申請迄日 */
  applyEnd: YMD;
  adjacentBeforeWorkday: YMD | null;
  adjacentAfterWorkday: YMD | null;
  isCrossYear: boolean;
}

export function computeEffectiveCeremonyWindow(
  ceremony: RitualCeremonySpec,
  notice: Pick<RitualYearNotice, 'applicableYear' | 'title' | 'docNumber' | 'sourceUrl' | 'sourceUpdatedAt' | 'includeAdjacentWorkday' | 'isAmendment'>,
): ResolvedCeremonyWindow {
  const prev = addDaysYmd(ceremony.startDate, -1);
  const next = addDaysYmd(ceremony.endDate, 1);
  const adjacentBeforeWorkday = notice.includeAdjacentWorkday && !isWeekendYmd(prev) ? prev : null;
  const adjacentAfterWorkday = notice.includeAdjacentWorkday && !isWeekendYmd(next) ? next : null;
  const applyStart = adjacentBeforeWorkday ?? ceremony.startDate;
  const applyEnd = adjacentAfterWorkday ?? ceremony.endDate;
  const isCrossYear = Boolean(ceremony.isCrossYear) || ceremony.startDate.slice(0, 4) !== ceremony.endDate.slice(0, 4);

  return {
    ceremony,
    applicableYear: notice.applicableYear,
    noticeTitle: notice.title,
    docNumber: notice.docNumber,
    sourceUrl: notice.sourceUrl,
    sourceUpdatedAt: notice.sourceUpdatedAt,
    isAmendment: notice.isAmendment,
    announcedStart: ceremony.startDate,
    announcedEnd: ceremony.endDate,
    applyStart,
    applyEnd,
    adjacentBeforeWorkday,
    adjacentAfterWorkday,
    isCrossYear,
  };
}

/** 合併資料庫公告與內建 2026 已驗證公告（資料庫有同年度 CONFIRMED 時以資料庫最新確認版為準；絕不自動產生未公告年度） */
export function buildConfirmedNoticeMap(stored: readonly RitualYearNotice[]): Map<number, RitualYearNotice> {
  const map = new Map<number, RitualYearNotice>();
  map.set(BUILTIN_CONFIRMED_2026_NOTICE.applicableYear, BUILTIN_CONFIRMED_2026_NOTICE);
  for (const n of stored) {
    if (n.status === 'CONFIRMED') {
      map.set(n.applicableYear, n);
    }
  }
  return map;
}

/** 本人族別的歲時祭儀假是否尚未開放（族別已核定，但還沒有任何已確認公告列出該族祭儀） */
export function ritualLeaveBlockedText(selfTribe: string | null | undefined, stored: readonly RitualYearNotice[]): string | null {
  const tribe = normalizeTribeName(selfTribe, false);
  if (!tribe || !RITUAL_PENDING_TRIBES.includes(tribe)) return null;
  const opened = [...buildConfirmedNoticeMap(stored).values()].some((n) => n.ceremonies.some((c) => normalizeTribeName(c.tribe, false) === tribe));
  return opened ? null : ritualPendingText(tribe);
}

export interface TribeRitualLookupResult {
  tribe: IndigenousTribe;
  /** 與查詢區間重疊、可涵蓋之已公告祭儀（含前一年度跨年祭儀） */
  matchingWindows: ResolvedCeremonyWindow[];
  /** 相關已確認公告年度中該族之所有祭儀清單（供介面完整顯示祭儀名稱與日期） */
  allRelevantWindows: ResolvedCeremonyWindow[];
  /** 查詢區間觸及、但目前尚無已確認正式公告之年份（應顯示「待公告」） */
  unannouncedYears: number[];
  /** 尚待假參核對之候選新公告或更正 */
  pendingNotices: RitualYearNotice[];
}

export function lookupTribeRitualsForRange(opts: {
  tribe: string | null | undefined;
  startDate: YMD;
  endDate: YMD;
  storedNotices: readonly RitualYearNotice[];
}): TribeRitualLookupResult | null {
  const norm = normalizeTribeName(opts.tribe, false);
  if (!norm || norm === UNREGISTERED_TRIBE) return null;
  const tribe = norm as IndigenousTribe;
  if (!isValidYmd(opts.startDate) || !isValidYmd(opts.endDate)) return null;

  const confirmedMap = buildConfirmedNoticeMap(opts.storedNotices);
  const yStart = Number(opts.startDate.slice(0, 4));
  const yEnd = Number(opts.endDate.slice(0, 4));
  const touchedYears: number[] = [];
  for (let y = yStart; y <= yEnd; y++) touchedYears.push(y);

  // 候選公告年度：包含 touchedYears 本身，以及 yStart - 1（因前一年公告之跨年度祭儀可延續至 yStart 年初）
  const candidateNoticeYears = [...new Set([yStart - 1, ...touchedYears])].sort((a, b) => a - b);
  const allRelevantWindows: ResolvedCeremonyWindow[] = [];

  for (const ny of candidateNoticeYears) {
    const notice = confirmedMap.get(ny);
    if (!notice) continue;
    for (const c of notice.ceremonies) {
      if (normalizeTribeName(c.tribe, false) !== tribe) continue;
      const win = computeEffectiveCeremonyWindow(c, notice);
      // 若為 yStart - 1 年度公告，僅納入確實跨入 yStart（或與查詢區間重疊）之跨年度祭儀
      if (ny === yStart - 1 && !touchedYears.includes(ny) && win.applyEnd < `${yStart}-01-01`) continue;
      allRelevantWindows.push(win);
    }
  }

  const matchingWindows = allRelevantWindows.filter(
    (w) => w.applyStart <= opts.endDate && w.applyEnd >= opts.startDate,
  );
  const unannouncedYears = touchedYears.filter((y) => !confirmedMap.has(y));
  const pendingNotices = opts.storedNotices.filter(
    (n) => touchedYears.includes(n.applicableYear) && (n.status === 'PENDING_REVIEW' || Boolean(n.pendingCandidate)),
  );

  return { tribe, matchingWindows, allRelevantWindows, unannouncedYears, pendingNotices };
}

/** 查詢單一公告年度某族別之公告狀態（未公告時明確回傳 status = 'AWAITING_NOTICE'「待公告」） */
export function lookupTribeRitualsForYear(
  tribeRaw: string | null | undefined,
  year: number,
  storedNotices: readonly RitualYearNotice[],
): {
  status: 'CONFIRMED' | 'AWAITING_NOTICE';
  notice: RitualYearNotice | null;
  pendingReview: RitualYearNotice | null;
  windows: ResolvedCeremonyWindow[];
  prevYearCrossWindows: ResolvedCeremonyWindow[];
} {
  const confirmedMap = buildConfirmedNoticeMap(storedNotices);
  const notice = confirmedMap.get(year) ?? null;
  const pendingReview = storedNotices.find(
    (n) => n.applicableYear === year && (n.status === 'PENDING_REVIEW' || Boolean(n.pendingCandidate)),
  ) ?? null;
  const norm = normalizeTribeName(tribeRaw, false);
  const tribe = norm && norm !== UNREGISTERED_TRIBE ? (norm as IndigenousTribe) : null;

  const windows = notice && tribe
    ? notice.ceremonies
        .filter((c) => normalizeTribeName(c.tribe, false) === tribe)
        .map((c) => computeEffectiveCeremonyWindow(c, notice))
    : [];

  const prevNotice = confirmedMap.get(year - 1) ?? null;
  const prevYearCrossWindows = prevNotice && tribe
    ? prevNotice.ceremonies
        .filter((c) => normalizeTribeName(c.tribe, false) === tribe)
        .map((c) => computeEffectiveCeremonyWindow(c, prevNotice))
        .filter((w) => w.isCrossYear && w.applyEnd >= `${year}-01-01`)
    : [];

  return {
    status: notice ? 'CONFIRMED' : 'AWAITING_NOTICE',
    notice,
    pendingReview,
    windows,
    prevYearCrossWindows,
  };
}

export function formatWindowRangeText(w: Pick<ResolvedCeremonyWindow, 'announcedStart' | 'announcedEnd' | 'adjacentBeforeWorkday' | 'adjacentAfterWorkday'>): string {
  const base = `${w.announcedStart} ～ ${w.announcedEnd}`;
  const adj: string[] = [];
  if (w.adjacentBeforeWorkday) adj.push(`前一日工作日 ${w.adjacentBeforeWorkday}`);
  if (w.adjacentAfterWorkday) adj.push(`後一日工作日 ${w.adjacentAfterWorkday}`);
  return adj.length > 0 ? `${base}（含${adj.join('、')}）` : base;
}

/** 依人員核定基本資料推導本人／父母／配偶預設與可選族別 */
export function resolveRelationTribeOptions(eff: EffectiveProfile, relation: RitualRelation): {
  lockedTribe: IndigenousTribe | null;
  options: readonly IndigenousTribe[];
  defaultTribe: IndigenousTribe | '';
  hint: string;
  errorIfSelected: string | null;
} {
  if (!eff.isIndigenous) {
    return {
      lockedTribe: null, options: [], defaultTribe: '', hint: '',
      errorIfSelected: '依《國軍軍官士官士兵休請假作業規定》第五點，申請人本人須具已核定之法定原住民身分（未具原住民身分者不適用配偶或親屬之歲時祭儀假）',
    };
  }
  if (relation === 'SELF') {
    const selfNorm = normalizeTribeName(eff.indigenousTribe, true);
    if (!selfNorm || selfNorm === UNREGISTERED_TRIBE) {
      return {
        lockedTribe: null, options: [], defaultTribe: '',
        hint: '本人戶籍為「未註記族別」，依規定請切換為「父母族別」或「配偶族別」申請，或先完成民族別註記。',
        errorIfSelected: '本人尚未註記原住民族別，請改擇具原住民身分之父母或配偶族別申請',
      };
    }
    return {
      lockedTribe: selfNorm, options: [selfNorm], defaultTribe: selfNorm,
      hint: `依本人已核定族別（${selfNorm}）申請，應備戶籍謄本或戶口名簿備查。`, errorIfSelected: null,
    };
  }
  if (relation === 'PARENT') {
    const uniqueRecorded = [...new Set(
      [eff.parentTribe, eff.parentTribe2].map((t) => normalizeTribeName(t, false)).filter((t): t is IndigenousTribe => isOfficialTribe(t)),
    )];
    const options = uniqueRecorded.length > 0 ? uniqueRecorded : INDIGENOUS_TRIBES;
    return {
      lockedTribe: uniqueRecorded.length === 1 ? uniqueRecorded[0] : null,
      options,
      defaultTribe: uniqueRecorded[0] ?? INDIGENOUS_TRIBES[0],
      hint: uniqueRecorded.length > 0
        ? `已登錄父母原住民族別：${uniqueRecorded.join('、')}（請休時應持戶籍謄本或戶口名簿辦理）。`
        : '可擇父母所屬原住民族別（依規定請休時應持父母原住民身分之戶籍謄本或戶口名簿向單位辦理）。',
      errorIfSelected: null,
    };
  }
  const sp = normalizeTribeName(eff.spouseTribe, false);
  const spTribe = isOfficialTribe(sp) ? sp : null;
  return {
    lockedTribe: spTribe,
    options: spTribe ? [spTribe] : INDIGENOUS_TRIBES,
    defaultTribe: spTribe ?? INDIGENOUS_TRIBES[0],
    hint: spTribe
      ? `已登錄配偶原住民族別：${spTribe}（請休時應持戶籍謄本或戶口名簿辦理）。`
      : '可擇配偶所屬原住民族別（依規定請休時應持配偶原住民身分之戶籍謄本或戶口名簿向單位辦理）。',
    errorIfSelected: null,
  };
}

export interface ValidateRitualAllocationInput {
  effProfile: EffectiveProfile;
  allocation: LeaveAllocation;
  allocatedDates: readonly YMD[];
  leaveStartDate: YMD;
  leaveEndDate: YMD;
  storedNotices: readonly RitualYearNotice[];
  walletForYear?: ((year: number) => WalletYear | null) | null;
}

export function validateAndEnrichRitualAllocation(input: ValidateRitualAllocationInput): {
  enriched: LeaveAllocation | null;
  noticeYear: number | null;
  errors: string[];
} {
  const { effProfile, allocation, storedNotices } = input;
  const fail = (msg: string) => ({ enriched: null, noticeYear: null, errors: [msg] });
  if (!effProfile.isIndigenous) return fail('未具已核定原住民身分，不可申請歲時祭儀假（未核定人員或僅配偶／親屬為原住民者不適用）');

  const blocked = ritualLeaveBlockedText(effProfile.indigenousTribe, storedNotices);
  if (blocked) return fail(blocked);

  const relation: RitualRelation = allocation.ritualRelation ?? 'SELF';
  if (!['SELF', 'PARENT', 'SPOUSE'].includes(relation)) return fail('請選擇歲時祭儀假適用對象（本人、父母或配偶）');

  const relMeta = resolveRelationTribeOptions(effProfile, relation);
  if (relMeta.errorIfSelected) return fail(relMeta.errorIfSelected);

  const rawTribe = allocation.ritualTribe ?? (relation === 'SELF' ? effProfile.indigenousTribe : relMeta.defaultTribe);
  const normTribe = normalizeTribeName(rawTribe, false);
  if (!normTribe || normTribe === UNREGISTERED_TRIBE) return fail('請選擇歲時祭儀假適用之法定 17 原住民族別');
  if (!(relMeta.options as readonly string[]).includes(normTribe)) {
    return fail(`所選${RITUAL_RELATION_LABELS[relation]}（${normTribe}）與基本資料已核定之${RITUAL_RELATION_LABELS[relation]}（${relMeta.options.join('、')}）不符`);
  }

  const datesToCheck = input.allocatedDates.length > 0 ? [...input.allocatedDates].sort() : [input.leaveStartDate, input.leaveEndDate];
  const lookup = lookupTribeRitualsForRange({
    tribe: normTribe, startDate: datesToCheck[0], endDate: datesToCheck[datesToCheck.length - 1], storedNotices,
  });
  if (!lookup) return fail('無法查詢歲時祭儀公告資料');

  const chosenWindow = (allocation.ritualCeremonyId
    ? lookup.matchingWindows.find((w) => w.ceremony.id === allocation.ritualCeremonyId)
    : undefined)
    ?? lookup.matchingWindows.find((w) => datesToCheck.every((d) => daysBetween(w.applyStart, d) >= 0 && daysBetween(d, w.applyEnd) >= 0));

  if (!chosenWindow) {
    if (lookup.unannouncedYears.length > 0 && lookup.allRelevantWindows.length === 0) {
      return fail(`${lookup.unannouncedYears.join('、')} 年度原民會「${normTribe}」歲時祭儀放假日期目前為「待公告」（系統不自行順延舊年度日期，請待正式公告並經假參核對後再申請）`);
    }
    const hints = lookup.allRelevantWindows.map((w) => `${w.ceremony.name}（${formatWindowRangeText(w)}｜${w.applicableYear}公告年度）`).join('；');
    return fail(`所排歲時祭儀假日期（${datesToCheck.join('、')}）不在原民會公告之「${normTribe}」可申請祭儀期間內${hints ? `。已公告期間：${hints}` : '（該期間尚待公告）'}`);
  }

  const outOfRange = datesToCheck.filter((d) => daysBetween(chosenWindow.applyStart, d) < 0 || daysBetween(d, chosenWindow.applyEnd) < 0);
  if (outOfRange.length > 0) {
    return fail(`日期 ${outOfRange.join('、')} 超出「${normTribe}－${chosenWindow.ceremony.name}」可申請期間（${formatWindowRangeText(chosenWindow)}）`);
  }

  const noticeYear = chosenWindow.applicableYear;
  if (input.walletForYear) {
    const avail = input.walletForYear(noticeYear)?.rows.find((r) => r.leaveType === 'INDIGENOUS')?.remaining ?? 3;
    if (allocation.days > avail + 1e-6) {
      return {
        enriched: null, noticeYear,
        errors: [`${noticeYear} 公告年度歲時祭儀假剩餘額度不足（需 ${allocation.days} 日，該公告年度目前可用 ${avail} 日；跨年祭儀依規定歸屬 ${noticeYear} 公告年度額度）`],
      };
    }
  }

  const windowText = formatWindowRangeText(chosenWindow);
  const autoReason = `${RITUAL_RELATION_LABELS[relation]}（${normTribe}）－${chosenWindow.ceremony.name}［${noticeYear}公告年度］`;
  return {
    errors: [],
    noticeYear,
    enriched: {
      ...allocation, leaveType: 'INDIGENOUS', reason: allocation.reason.trim() || autoReason,
      ritualRelation: relation, ritualTribe: normTribe, ritualCeremonyId: chosenWindow.ceremony.id,
      ritualName: chosenWindow.ceremony.name, ritualNoticeYear: noticeYear, ritualWindowText: windowText,
    },
  };
}
