import {
  CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL,
} from '../constants/indigenousTribes';
import type {
  DiscoveredRitualBulletin, RitualCeremonySpec, RitualSyncMeta, RitualYearNotice, YMD,
} from '../types/models';
import {
  enrichBulletinFromDetailHtml, extractApplicableYear, isAmendmentText,
  parseCeremonyTableRows, parseChineseNumerals, parseCipPortalHtml,
} from './cipHtmlAndLunarParser';
import { buildConfirmedNoticeMap } from './indigenousRitualEngine';

export {
  enrichBulletinFromDetailHtml, extractApplicableYear, isAmendmentText,
  parseCeremonyTableRows, parseChineseNumerals, parseCipPortalHtml,
};

/**
 * 原民會歲時祭儀公告定期追蹤、更正比對與失敗保留引擎：
 * - 動態處理 2027、2028 及往後任意年度之新公告與同年度修正／重行公告（更正），不寫死年份、不順延舊日期。
 * - 更新失敗時完整保留上次已確認資料；公告更新／更正僅進入公告集合，不改動任何已核准休假紀錄。
 */
export interface CipFeedPayload {
  portalUrl?: string;
  portalHtml?: string;
  details?: { url: string; html: string }[];
  structuredNotices?: {
    applicableYear: number;
    title: string;
    docNumber?: string;
    sourceUrl?: string;
    publishedDate: YMD;
    sourceUpdatedAt: string;
    isAmendment?: boolean;
    amendmentNote?: string;
    includeAdjacentWorkday?: boolean;
    ceremonies: RitualCeremonySpec[];
  }[];
}

export interface PlannedNoticeSync {
  bulletins: DiscoveredRitualBulletin[];
  upserts: RitualYearNotice[];
  nextMeta: RitualSyncMeta;
}

export function planRitualNoticeSync(opts: {
  feed: CipFeedPayload;
  existingDocs: readonly RitualYearNotice[];
  prevMeta: RitualSyncMeta | null;
  syncedAtIso: string;
}): PlannedNoticeSync {
  const { feed, existingDocs, prevMeta, syncedAtIso } = opts;
  const detailMap = new Map((feed.details ?? []).map((d) => [d.url, d.html]));

  const rawBulletins = feed.portalHtml ? parseCipPortalHtml(feed.portalHtml) : [];
  const bulletins = rawBulletins.map((b) => {
    const dHtml = detailMap.get(b.detailUrl);
    return dHtml ? enrichBulletinFromDetailHtml(b, dHtml) : b;
  });

  for (const sn of feed.structuredNotices ?? []) {
    if (!bulletins.some((b) => b.applicableYear === sn.applicableYear && b.updatedAtText === sn.sourceUpdatedAt)) {
      bulletins.push({
        bulletinId: `STRUCT_${sn.applicableYear}_${sn.sourceUpdatedAt}`,
        applicableYear: sn.applicableYear,
        title: sn.title,
        categoryText: `公告日期 / ${sn.applicableYear - 1911}年度`,
        publishedDate: sn.publishedDate,
        updatedAtText: sn.sourceUpdatedAt,
        detailUrl: sn.sourceUrl ?? CIP_RITUAL_ANNOUNCEMENT_URL,
        isAmendment: Boolean(sn.isAmendment) || isAmendmentText(`${sn.title} ${sn.amendmentNote ?? ''}`),
        summary: sn.amendmentNote ?? sn.title,
        attachmentUrls: [],
      });
    }
  }

  const confirmedMap = buildConfirmedNoticeMap(existingDocs);
  const storedByYear = new Map(existingDocs.map((d) => [d.applicableYear, d]));
  const structuredByYear = new Map((feed.structuredNotices ?? []).map((s) => [s.applicableYear, s]));
  const upserts: RitualYearNotice[] = [];

  const yearsSeen = [...new Set(
    bulletins.map((b) => b.applicableYear).filter((y): y is number => y !== null && y >= 2026),
  )].sort((a, b) => a - b);

  for (const yr of yearsSeen) {
    const yearBulletins = bulletins
      .filter((b) => b.applicableYear === yr)
      .sort((a, b) => b.updatedAtText.localeCompare(a.updatedAtText));
    const latest = yearBulletins[0];
    const sn = structuredByYear.get(yr);
    if (!latest && !sn) continue;

    const currentConfirmed = confirmedMap.get(yr) ?? null;
    const currentStored = storedByYear.get(yr) ?? null;

    const candidateCore: Omit<RitualYearNotice, 'pendingCandidate'> = {
      applicableYear: yr,
      status: 'PENDING_REVIEW',
      title: sn?.title ?? latest.title,
      docNumber: sn?.docNumber ?? '',
      sourceName: '原住民族委員會－歲時祭儀專區',
      sourceUrl: sn?.sourceUrl ?? latest.detailUrl ?? CIP_RITUAL_ANNOUNCEMENT_URL,
      portalUrl: feed.portalUrl ?? CIP_RITUAL_PORTAL_URL,
      publishedDate: sn?.publishedDate ?? latest.publishedDate,
      sourceUpdatedAt: sn?.sourceUpdatedAt ?? latest.updatedAtText,
      syncedAt: syncedAtIso,
      confirmedAt: null,
      confirmedBy: null,
      includeAdjacentWorkday: sn?.includeAdjacentWorkday ?? true,
      isAmendment: sn?.isAmendment ?? latest.isAmendment,
      amendmentNote: sn?.amendmentNote ?? latest.summary,
      version: (currentConfirmed?.version ?? currentStored?.version ?? 0) + 1,
      ceremonies: sn?.ceremonies ?? [],
    };

    if (!currentConfirmed) {
      const prevUnchanged = currentStored
        && currentStored.status === 'PENDING_REVIEW'
        && currentStored.sourceUpdatedAt === candidateCore.sourceUpdatedAt
        && currentStored.ceremonies.length === candidateCore.ceremonies.length;
      if (!prevUnchanged) {
        upserts.push({ ...candidateCore, pendingCandidate: null });
      }
    } else if (
      candidateCore.sourceUpdatedAt > currentConfirmed.sourceUpdatedAt
      || (candidateCore.isAmendment && candidateCore.title !== currentConfirmed.title
        && candidateCore.sourceUpdatedAt >= currentConfirmed.sourceUpdatedAt)
    ) {
      const alreadyQueued = currentStored?.pendingCandidate?.sourceUpdatedAt === candidateCore.sourceUpdatedAt
        && currentStored?.pendingCandidate?.title === candidateCore.title;
      if (!alreadyQueued) {
        upserts.push({
          ...currentConfirmed,
          syncedAt: syncedAtIso,
          pendingCandidate: candidateCore,
        });
      }
    }
  }

  const nextMeta: RitualSyncMeta = {
    lastCheckedAt: syncedAtIso,
    lastSuccessAt: syncedAtIso,
    lastCheckStatus: 'OK',
    lastError: null,
    checkIntervalHours: prevMeta?.checkIntervalHours ?? 24,
    discoveredBulletins: bulletins.slice(0, 20),
  };

  return { bulletins, upserts, nextMeta };
}

export function buildFailedSyncMeta(
  prevMeta: RitualSyncMeta | null,
  errorMessage: string,
  checkedAtIso: string,
): RitualSyncMeta {
  return {
    lastCheckedAt: checkedAtIso,
    lastSuccessAt: prevMeta?.lastSuccessAt ?? null,
    lastCheckStatus: 'FAILED',
    lastError: errorMessage.slice(0, 240),
    checkIntervalHours: prevMeta?.checkIntervalHours ?? 24,
    discoveredBulletins: prevMeta?.discoveredBulletins ?? [],
  };
}
