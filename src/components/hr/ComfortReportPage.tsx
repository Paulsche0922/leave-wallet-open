import { useMemo, useState } from 'react';
import { Check, ClipboardCopy, FileText } from 'lucide-react';
import type { PageProps } from '../../App';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { personName, useAllHistory, useAllLeaveRecords, useAllOpenings, useAllSchedules, usePersonnelList } from '../../hooks/useLedger';
import { useHonorGrants } from '../../services/honorGrantService';
import { useAdvanceOffsets } from '../../services/advanceOffsetService';
import { formatComfortReport, type ComfortReportRow } from '../../utils/comfortReportText';
import { resolveEffectiveOpening, resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { currentYearTaipei, nowIsoTaipei } from '../../utils/taipeiTime';
import { buildWalletYear } from '../../utils/walletEngine';
import { Button, Card, Notice, Segmented } from '../ui';

/** 假參／連長統計報告：一鍵輸出全連在職人員的年度慰勞假天數（每人已休、剩餘），可直接貼到群組 */
export default function ComfortReportPage({ session }: PageProps) {
  const thisYear = currentYearTaipei();
  const [year, setYear] = useState<number>(thisYear);
  const [copied, setCopied] = useState(false);
  const people = usePersonnelList(true);
  const history = useAllHistory(true);
  const records = useAllLeaveRecords(true);
  const schedules = useAllSchedules(true, false);
  const openings = useAllOpenings(true);
  const absence = useAllAbsenceRecords(true);
  const honorGrants = useHonorGrants(); const advanceOffsets = useAdvanceOffsets();
  const loading = people.loading || history.loading || records.loading || schedules.loading || openings.loading || absence.loading;

  const rows = useMemo<ComfortReportRow[]>(() => people.data.filter((p) => p.employmentStatus === 'ACTIVE').map((p) => {
    const eff = resolveEffectiveProfile(p);
    const op = openings.data.find((o) => o.personId === p.personId && o.year === year) ?? null;
    const w = buildWalletYear({
      honorGrants, advanceOffsets, personId: p.personId, year, history: history.data, records: records.data, schedules: schedules.data,
      opening: op ? resolveEffectiveOpening(op) : null, isIndigenous: eff.isIndigenous, rules: session.rules,
      returnResetDate: p.returnResetDate ?? null, person: p,
      seniorityRecord: absence.data.find((a) => a.personId === p.personId) ?? null,
    });
    const c = w.rows.find((r) => r.leaveType === 'COMFORT');
    return {
      personDisplayName: personName(p), department: eff.department || '未分組', rankTier: eff.rankTier,
      quota: c?.opening ?? null, used: c?.usedDays ?? 0, remaining: c?.remaining ?? null,
    };
  }), [people.data, openings.data, history.data, records.data, schedules.data, absence.data, honorGrants, advanceOffsets, year, session.rules]);

  const text = useMemo(() => formatComfortReport({ unitName: session.config.unitDisplayName, year, rows, capturedAtIso: nowIsoTaipei() }), [session.config.unitDisplayName, year, rows]);
  const missing = rows.filter((r) => r.quota === null).length;

  const copy = async () => {
    try { await navigator.clipboard.writeText(text); } catch {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    setCopied(true); window.setTimeout(() => setCopied(false), 2500);
  };

  return (
    <Card title={<span className="flex items-center gap-1.5"><FileText size={18} />全連年度慰勞假統計</span>}
      right={<Segmented ariaLabel="統計年度" value={year} onChange={setYear} options={[{ value: thisYear, label: `${thisYear}` }, { value: thisYear + 1, label: `${thisYear + 1}` }]} />}>
      <div className="space-y-3" data-testid="comfort-report">
        {loading ? <p className="text-sm text-stone-600">讀取全連存摺中…</p> : <>
          <div className="rounded-2xl bg-emerald-50 p-2.5 text-center ring-1 ring-emerald-200"><span className="text-sm font-bold text-emerald-800">在職人數 </span><span className="text-lg font-black text-emerald-950">{rows.length} 員</span></div>
          {missing > 0 && <Notice tone="amber">有 {missing} 人基本資料不足（如初任日），慰假算不出來，報告中會標「待補」。</Notice>}
          <Button className="w-full py-3 text-base" onClick={copy} data-testid="comfort-report-copy">
            {copied ? <><Check size={18} />已複製，可直接貼到群組</> : <><ClipboardCopy size={18} />一鍵複製全連慰假報告</>}
          </Button>
          <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap rounded-xl bg-stone-50 p-3 text-sm leading-relaxed ring-1 ring-stone-200" data-testid="comfort-report-text">{text}</pre>
        </>}
      </div>
    </Card>
  );
}
