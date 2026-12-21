import type { RankTier } from '../types/models'; import { compareDepartment } from './departmentOrder';
import { byRank, DEFAULT_UNIT_NAME } from './dutySmsReport';

export interface ComfortReportRow {
  personDisplayName: string;
  department: string;
  rankTier: RankTier;
  /** 年度慰假總天數（null＝基本資料不足、算不出來） */
  quota: number | null;
  used: number;
  remaining: number | null;
}

const toRoc = (ymd: string) => { const [y, m, d] = ymd.slice(0, 10).split('-'); return `${Number(y) - 1911}/${m}/${d}`; };
const n = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

/** 全連年度慰勞假一鍵輸出文字：依排組分組、同組依階級排；算不出來的人單獨標示 */
export function formatComfortReport(opts: { unitName?: string; year: number; rows: readonly ComfortReportRow[]; capturedAtIso: string }): string {
  const unit = opts.unitName?.trim() || DEFAULT_UNIT_NAME;
  const lines = [
    `【${unit} ${opts.year} 年度慰勞假統計】`,
    `全連 ${opts.rows.length} 員`,
  ];
  const groups = new Map<string, ComfortReportRow[]>();
  for (const r of opts.rows) groups.set(r.department || '未分組', [...(groups.get(r.department || '未分組') ?? []), r]);
  let i = 0;
  for (const [dept, list] of [...groups.entries()].sort(([a], [b]) => compareDepartment(a, b))) {
    lines.push('', `▍${dept}（${list.length} 員）`);
    for (const r of byRank(list)) {
      i += 1;
      lines.push(r.quota === null
        ? `${i}. ${r.personDisplayName}　慰假：基本資料不足，待補`
        : `${i}. ${r.personDisplayName}　慰假 ${n(r.quota)} 日（已休 ${n(r.used)}、剩 ${n(r.remaining ?? 0)}）`);
    }
  }
  lines.push('', `抓取時間：${toRoc(opts.capturedAtIso)} ${opts.capturedAtIso.slice(11, 16)}`);
  return lines.join('\n');
}
