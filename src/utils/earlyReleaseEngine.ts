import type { YMD } from '../types/models';

/**
 * 全連提早放假（連長核定，不扣假）：例如連續假期前，連長宣布當天全連 12:00 放假。
 * - 只影響「放假時間落在那一天、且原本比核定時間晚」的人（例：原 16:00、15:00 放 → 12:00 放）；
 *   原本就更早放（取消提早假 08:00、其他縣市 12:00）或那天收假、續假的人都不變。
 * - 不改請假單與扣假日數，只在值星看板、點名簿帶入與首頁公告套用。
 */
export interface EarlyRelease {
  date: YMD;
  /** HH:MM，預設 12:00 */
  departTime: string;
  note: string;
  status: 'PENDING' | 'APPROVED';
  proposedBy: string;
  approvedBy: string | null;
}

export const EARLY_RELEASE_TIMES = ['10:00', '12:00', '13:30'] as const;

/** 放假時間套用連長核定的全連提早放假（只套已核定的） */
export function applyEarlyRelease(startAt: string | null | undefined, releases: readonly EarlyRelease[] = registry): string | null | undefined {
  if (!startAt) return startAt;
  const r = releases.find((x) => x.status === 'APPROVED' && x.date === startAt.slice(0, 10));
  if (!r || startAt.slice(11, 16) <= r.departTime) return startAt;
  return `${r.date}T${r.departTime}:00+08:00`;
}

/** 今天起 7 天內已核定的提早放假（首頁公告用） */
export function upcomingEarlyReleases(releases: readonly EarlyRelease[], today: YMD, days = 7): EarlyRelease[] {
  const end = new Date(Date.parse(`${today}T12:00:00+08:00`) + days * 86_400_000).toISOString().slice(0, 10);
  return releases.filter((r) => r.status === 'APPROVED' && r.date >= today && r.date <= end).sort((a, b) => a.date.localeCompare(b.date));
}

/** 慶祝公告：最近一筆還沒看過的；改了時間算新的一則 */
export function nextEarlyReleaseToCelebrate(releases: readonly EarlyRelease[], today: YMD, seen: readonly string[]): { release: EarlyRelease; key: string } | null {
  for (const release of upcomingEarlyReleases(releases, today)) {
    const key = `${release.date}|${release.departTime}`;
    if (!seen.includes(key)) return { release, key };
  }
  return null;
}

/** 已登入時由 App 同步的全連提早放假清單（點名簿同步 decideSync 在各處呼叫，統一由此讀取） */
let registry: EarlyRelease[] = [];
export function setEarlyReleaseRegistry(list: readonly EarlyRelease[]): void { registry = [...list]; }
export function earlyReleaseRegistry(): readonly EarlyRelease[] { return registry; }
