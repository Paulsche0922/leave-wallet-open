import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import {
  CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL,
} from '../../src/constants/indigenousTribes';
import type { RitualSyncMeta, RitualYearNotice } from '../../src/types/models';
import {
  enrichBulletinFromDetailHtml, extractApplicableYear, isAmendmentText,
  parseCeremonyTableRows, parseCipPortalHtml,
} from '../../src/utils/cipHtmlAndLunarParser';
import {
  buildFailedSyncMeta, planRitualNoticeSync, type CipFeedPayload,
} from '../../src/utils/indigenousRitualSyncEngine';

export type BackendSyncSource = 'BACKEND_SCHEDULE' | 'BACKEND_MANUAL';

const DEFAULT_CIP_ORIGIN = 'https://www.cip.gov.tw';
const PORTAL_PATH = '/zh-tw/news/data-list/0991B05985DBFF77/index.html';
const BASELINE_NOTICE_PATH = '/zh-tw/news/data-list/0991B05985DBFF77/C782A9E0C4FE437EDAFFA5ED88C834AE-info.html';

export function nowIsoTaipeiBackend(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')}T${g('hour')}:${g('minute')}:${g('second')}+08:00`;
}

function stripCellHtml(s: string): string {
  return s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 從原民會公告內頁 HTML 表格擷取「族別,祭儀名稱,日期／起日,迄日」列（支援 rowspan 跨列族別／祭儀名稱，並略過檔案下載表） */
export function extractTableRowsFromDetailHtml(html: string): string {
  const lines: string[] = [];
  const tableRe = /<table[^>]*>([\s\S]*?)<\/table>/gi;
  let tbl: RegExpExecArray | null;
  while ((tbl = tableRe.exec(html)) !== null) {
    const tableBody = tbl[1];
    if (/檔案名稱[\s\S]{0,80}檔案格式/.test(tableBody)) continue;
    const spans: ({ text: string; remain: number } | null)[] = [];
    const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let tr: RegExpExecArray | null;
    while ((tr = trRe.exec(tableBody)) !== null) {
      const rawCells: { text: string; rowspan: number }[] = [];
      const tdRe = /<t[dh]([^>]*)>([\s\S]*?)<\/t[dh]>/gi;
      let td: RegExpExecArray | null;
      while ((td = tdRe.exec(tr[1])) !== null) {
        const rs = Number(td[1].match(/\browspan=["']?(\d+)/i)?.[1] ?? '1') || 1;
        rawCells.push({ text: stripCellHtml(td[2]), rowspan: rs });
      }
      const rowCols: string[] = [];
      let rawIdx = 0;
      for (let col = 0; rawIdx < rawCells.length || col < spans.length; col++) {
        const active = spans[col];
        if (active && active.remain > 0) {
          rowCols.push(active.text);
          active.remain -= 1;
          if (active.remain <= 0) spans[col] = null;
        } else if (rawIdx < rawCells.length) {
          const c = rawCells[rawIdx++];
          rowCols.push(c.text);
          if (c.rowspan > 1) spans[col] = { text: c.text, remain: c.rowspan - 1 };
        }
      }
      if (rowCols.length >= 3) {
        if (rowCols[0] === '族別' || rowCols[0].toLowerCase() === 'tribe') continue;
        lines.push(rowCols.slice(0, 4).join('\t'));
      }
    }
  }
  return lines.filter((l) => !l.startsWith('族別\t')).map((l) => {
    const parts = l.split('\t');
    return parts.every((p) => !p.includes(',')) ? parts.join(',') : l;
  }).join('\n');
}

function extractDocNumber(text: string): string {
  const m = text.match(/原民[^\s，。；<>]{1,6}字第\d{8,12}號/);
  return m ? m[0] : '';
}

async function resolveUpstreamOrigin(db: Firestore): Promise<string> {
  const isEmulator = process.env.FUNCTIONS_EMULATOR === 'true' || Boolean(process.env.FIRESTORE_EMULATOR_HOST);
  if (isEmulator) {
    if (process.env.CIP_UPSTREAM_ORIGIN) return process.env.CIP_UPSTREAM_ORIGIN.replace(/\/+$/, '');
    const snap = await db.doc('_emulator_test_config/cip_upstream').get();
    if (snap.exists) {
      const origin = snap.data()?.baseUrl;
      if (typeof origin === 'string' && origin.startsWith('http')) {
        return origin.replace(/\/+$/, '');
      }
    }
  }
  return DEFAULT_CIP_ORIGIN;
}

async function fetchTextWithTimeout(url: string, timeoutMs = 10_000): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (LeaveWallet-CloudFunctions-RitualTracker/2.0)' },
    });
    if (!res.ok) {
      throw new Error(`原民會公告來源回應異常（HTTP ${res.status}：${url}）`);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 後端實際抓取原民會「歲時祭儀專區」與公告內頁（完全在伺服器端執行，不依賴任何前端頁面或本機 Vite 代理）。
 */
export async function fetchUpstreamCipFeed(db: Firestore): Promise<CipFeedPayload> {
  const origin = await resolveUpstreamOrigin(db);
  const portalUrl = `${origin}${PORTAL_PATH}`;
  const portalBase = `${origin}/zh-tw/news/data-list/0991B05985DBFF77/`;
  const portalHtml = await fetchTextWithTimeout(portalUrl);

  const rawBulletins = parseCipPortalHtml(portalHtml, portalBase);
  const detailUrls = new Set<string>();
  for (const b of rawBulletins.slice(0, 5)) {
    detailUrls.add(b.detailUrl);
  }
  if (origin === DEFAULT_CIP_ORIGIN) {
    detailUrls.add(`${origin}${BASELINE_NOTICE_PATH}`);
  }

  const details: { url: string; html: string }[] = [];
  const structuredNotices: NonNullable<CipFeedPayload['structuredNotices']> = [];

  for (const u of detailUrls) {
    try {
      const html = await fetchTextWithTimeout(u);
      details.push({ url: u, html });

      const matchedBulletin = rawBulletins.find((b) => b.detailUrl === u);
      const enriched = matchedBulletin
        ? enrichBulletinFromDetailHtml(matchedBulletin, html, origin)
        : null;
      const plainText = stripCellHtml(html);
      const yr = enriched?.applicableYear ?? extractApplicableYear(plainText);
      if (!yr || yr < 2026) continue;

      // 若內頁含 HTML 明細表格或附有 CSV 明細附件，自動解析為待假參核對之結構化祭儀明細
      let tableText = extractTableRowsFromDetailHtml(html);
      const csvAttachment = enriched?.attachmentUrls.find((a) => /\.csv(?:\?|$)/i.test(a));
      if (!tableText && csvAttachment) {
        try {
          tableText = await fetchTextWithTimeout(csvAttachment, 8_000);
        } catch {
          // CSV 附件失敗仍保留專區主公告供假參人工核對
        }
      }

      if (tableText) {
        const parsed = parseCeremonyTableRows(tableText, yr);
        if (parsed.ceremonies.length > 0) {
          const docNo = extractDocNumber(plainText);
          const amendNoteMatch = plainText.match(/更正說明\s*[:：]\s*([^。；\n]{2,120})/);
          structuredNotices.push({
            applicableYear: yr,
            title: enriched?.title ?? `公告${yr - 1911}年度原住民族歲時祭儀放假日期`,
            docNumber: docNo,
            sourceUrl: origin === DEFAULT_CIP_ORIGIN ? u : CIP_RITUAL_ANNOUNCEMENT_URL,
            publishedDate: enriched?.publishedDate ?? `${yr - 1}-11-01`,
            sourceUpdatedAt: enriched?.updatedAtText ?? `${yr - 1}-11-01T10:00:00+08:00`,
            isAmendment: enriched?.isAmendment ?? isAmendmentText(plainText.slice(0, 600)),
            amendmentNote: amendNoteMatch?.[1]?.trim() ?? enriched?.summary ?? '',
            includeAdjacentWorkday: true,
            ceremonies: parsed.ceremonies,
          });
        }
      }
    } catch {
      // 單一附加內頁抓取逾時不中斷專區主列表解析
    }
  }

  return {
    portalUrl: origin === DEFAULT_CIP_ORIGIN ? portalUrl : CIP_RITUAL_PORTAL_URL,
    portalHtml,
    details,
    structuredNotices,
  };
}

/**
 * 後端執行原民會歲時祭儀公告追蹤並寫入 Firestore（供排程 onSchedule 與管理端手動 onCall 共用）：
 * 1. 新公告存為 PENDING_REVIEW，已確認年度之更正存為 pendingCandidate，假參開啟 App 即可看到待核對更新。
 * 2. 失敗時絕不覆蓋或刪除 lw_ritual_notices 已確認資料，僅記錄失敗狀態於 lw_system/ritual_sync。
 * 3. 絕不讀取或修改任何已核准之 lw_leave_records 或 lw_weekly_schedules。
 */
export async function executeBackendRitualSync(opts: {
  db: Firestore;
  actorUid: string;
  triggerSource: BackendSyncSource;
  nowIso?: string;
}): Promise<{
  ok: boolean;
  upsertedYears: number[];
  bulletinCount: number;
  error: string | null;
  syncedAt: string;
}> {
  const { db, actorUid, triggerSource } = opts;
  const syncedAtIso = opts.nowIso ?? nowIsoTaipeiBackend();

  const [noticesSnap, metaSnap] = await Promise.all([
    db.collection('lw_ritual_notices').get(),
    db.doc('lw_system/ritual_sync').get(),
  ]);

  const existingDocs = noticesSnap.docs.map((d) => d.data() as RitualYearNotice);
  const prevMeta = metaSnap.exists ? (metaSnap.data() as RitualSyncMeta) : null;

  try {
    const feed = await fetchUpstreamCipFeed(db);
    const planned = planRitualNoticeSync({
      feed,
      existingDocs,
      prevMeta,
      syncedAtIso,
    });

    const batch = db.batch();
    for (const u of planned.upserts) {
      batch.set(db.doc(`lw_ritual_notices/${u.applicableYear}`), {
        applicableYear: u.applicableYear,
        status: u.status,
        title: u.title,
        docNumber: u.docNumber,
        sourceName: u.sourceName,
        sourceUrl: u.sourceUrl,
        portalUrl: u.portalUrl,
        publishedDate: u.publishedDate,
        sourceUpdatedAt: u.sourceUpdatedAt,
        syncedAt: u.syncedAt,
        confirmedAt: u.confirmedAt,
        confirmedBy: u.confirmedBy,
        includeAdjacentWorkday: u.includeAdjacentWorkday,
        isAmendment: u.isAmendment,
        amendmentNote: u.amendmentNote,
        version: u.version,
        ceremonies: u.ceremonies,
        pendingCandidate: u.pendingCandidate ?? null,
        updatedBy: actorUid,
        updatedAt: FieldValue.serverTimestamp(),
      });
    }

    batch.set(db.doc('lw_system/ritual_sync'), {
      ...planned.nextMeta,
      lastSyncSource: triggerSource,
      updatedBy: actorUid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    await batch.commit();

    return {
      ok: true,
      upsertedYears: planned.upserts.map((u) => u.applicableYear),
      bulletinCount: planned.bulletins.length,
      error: null,
      syncedAt: syncedAtIso,
    };
  } catch (err) {
    const errMsg = (err as Error).message || '後端連線或解析原民會歲時祭儀專區失敗';
    const failedMeta = buildFailedSyncMeta(prevMeta, errMsg, syncedAtIso);
    await db.doc('lw_system/ritual_sync').set({
      ...failedMeta,
      lastSyncSource: triggerSource,
      updatedBy: actorUid,
      updatedAt: FieldValue.serverTimestamp(),
    });
    return {
      ok: false,
      upsertedYears: [],
      bulletinCount: 0,
      error: errMsg,
      syncedAt: syncedAtIso,
    };
  }
}
