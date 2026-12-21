import { go } from '../../hooks/useHashRoute';
import { useMemo, useState } from 'react';
import { Download, FileUp, Sparkles, Upload } from 'lucide-react';
import type { PageProps } from '../../App';
import { db, USE_EMULATOR } from '../../config/firebase';
import { isProductionUiMode } from '../../config/runtimeFeatures';
import { useAllHistory, usePersonnelList } from '../../hooks/useLedger';
import { previewPersonnelCsv, type PreviewResult } from '../../utils/csvImportEngine';
import { previewHistoryCsv } from '../../utils/historyImportEngine';
import { generateRosterCsv, ROSTER_CSV_HEADER } from '../../utils/testRosterGenerator';
import { importPersonnel } from '../../services/personnelService';
import { importHistory } from '../../services/ledgerService';
import { submitHistoryProposals } from '../../services/historyProposalService';
import { personName } from '../../hooks/useLedger';
import type { BatchReport } from '../../services/firestoreBatchWriter';
import type { HistoryEntry } from '../../types/models';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { Button, Card, Field, Input, Notice, Segmented, TextArea } from '../ui';
import PreviewTable from './PreviewTable';

type Mode = 'personnel' | 'history';
const HISTORY_HEADER = '手機,年度,假別,天數,起日,迄日,備註';
const HISTORY_SAMPLE = `${HISTORY_HEADER}\n0900000000,2026,事假,2,,,紙本年度合計日數（請換成實際手機）\n0900000000,2026,補假,3,2026-03-02,2026-03-04,請3天記3天（請換成實際手機）`;

/** 表格／CSV 批次匯入（不設筆數上限）：可指定年度（未指定時用台灣當年），先預覽錯誤列與重複列，確認後自動分批寫入 */
export default function ImportPage({ session }: PageProps) {
  const [mode, setMode] = useState<Mode>('personnel');
  const [text, setText] = useState('');
  const [importYear, setImportYear] = useState('');
  const [genN, setGenN] = useState('600');
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [report, setReport] = useState<BatchReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const list = usePersonnelList(true);
  const history = useAllHistory(mode === 'history');
  const actor = { uid: session.account!.uid, role: session.account!.role };
  const curYear = currentYearTaipei();

  const preview: PreviewResult<unknown> | null = useMemo(() => {
    if (!text.trim()) return null;
    if (mode === 'personnel') {
      return previewPersonnelCsv(
        text,
        { phones: new Set(list.data.map((p) => p.phone)), rollcallIds: new Set(list.data.map((p) => p.rollcallPersonId).filter((x): x is string => !!x)) },
        { defaultOpeningYear: importYear },
      );
    }
    return previewHistoryCsv(
      text,
      { byPhone: new Map(list.data.map((p) => [p.phone, p.personId])), byId: new Set(list.data.map((p) => p.personId)) },
      history.data,
      { currentYear: curYear, defaultYear: importYear },
    );
  }, [text, mode, importYear, curYear, list.data, history.data]);

  const onFile = async (f: File | undefined) => { if (f) { setText(await f.text()); setReport(null); } };
  const download = () => {
    const blob = new Blob([`\uFEFF${mode === 'personnel' ? ROSTER_CSV_HEADER : HISTORY_SAMPLE}\n`], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = mode === 'personnel' ? '名冊匯入範本.csv' : '歷史補登範本.csv';
    a.click();
  };
  const commit = async () => {
    if (!preview || preview.okCount === 0) return;
    setErr(null); setReport(null); setProgress([0, preview.okCount]);
    try {
      const ok = preview.rows.filter((r) => r.status === 'OK').map((r) => r.value);
      const onP = (d: number, t: number) => setProgress([d, t]);
      const r = mode === 'personnel' ? await importPersonnel(db, ok as never, actor, onP) : actor.role === 'commander' ? await importHistory(db, ok as never, actor.uid, onP)
        : await submitHistoryProposals(db, { sets: (ok as HistoryEntry[]).map((e) => ({ ...e, prevDays: null })), note: 'CSV 歷史補登匯入', nameOf: (id) => { const p = list.data.find((x) => x.personId === id); return p ? personName(p) : id; } }, actor.uid, onP);
      setReport(r);
      if (r.failureCount === 0) setText('');
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setProgress(null);
    }
  };

  return (
    <>
      <button type="button" onClick={() => go('people', 'opening')} data-testid="import-opening-shortcut"
        className="tap flex min-h-[60px] w-full flex-col justify-center rounded-2xl bg-amber-50 p-3 text-left ring-2 ring-amber-300">
        <span className="text-base font-black text-amber-900">只是要幫已核定的人填假數？點這裡 ➔ 期初假數</span>
        <span className="text-xs font-semibold text-amber-800">不用準備 CSV、不用填手機／性別／居住地／役別／退伍日，點人名照紙本假卡填剩餘就好。</span>
      </button>
      <Segmented ariaLabel="匯入類型" value={mode} onChange={(m) => { setMode(m); setText(''); setReport(null); }}
        options={[{ value: 'personnel', label: '名冊匯入' }, { value: 'history', label: '歷史補登匯入' }]} />
      <Card title={mode === 'personnel' ? '名冊／期初額度批次匯入' : '歷史休假補登（如 2026 及各年度）'}>
        {mode === 'personnel' ? (
          <Notice tone="blue">{actor.role === 'commander' ? '連長匯入直接核定。' : '假參／管理者匯入送連長整批核定。'}攜入補假、榮譽假、欠預假會成為「結轉提案」，須連長確認後才帶入期初。</Notice>
        ) : (
          <Notice tone="blue">{actor.role === 'commander' ? '連長匯入直接生效。' : '假參／管理者匯入會依人員拆成「補登送審單」，連長在簽核「補登已休假」核定後才算進存摺。'}休假只計日數、不填次數：無起訖日的列存為「年度日數合計」；有起訖日的列存為日期明細（留白天數自動依起訖日數計算，跨月／跨年自動拆分）。同年同假別的合計與明細不可並存，補登不改動點名簿歷史。</Notice>
        )}
        <div className="mt-3">
          <Field label={mode === 'personnel' ? '指定期初年度（選填）' : '指定補登年度（選填）'}
            hint={`CSV 各列未填年度欄位時套用此年度；留白未指定時自動使用台灣當年（${curYear}）`}>
            <Input inputMode="numeric" value={importYear} onChange={(e) => { setImportYear(e.target.value); setReport(null); }} placeholder={`${curYear}（未指定時用當年）`} />
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <label className="tap inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-brand-700 px-4 text-sm font-semibold text-white">
            <Upload size={16} />選擇 CSV<input type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
          </label>
          <Button variant="secondary" onClick={download}><Download size={16} />下載範本</Button>
        </div>
        {!isProductionUiMode(USE_EMULATOR) && mode === 'personnel' && (
          <div className="mt-3 flex items-end gap-2">
            <Field label="一鍵產生測試名冊（假資料，人數不限）"><Input inputMode="numeric" value={genN} onChange={(e) => setGenN(e.target.value)} /></Field>
            <Button variant="secondary" onClick={() => { setText(generateRosterCsv(Math.max(1, Number(genN) || 1), { withOpening: true, openingYear: importYear.trim(), phonePrefix: '0979' })); setReport(null); }}><Sparkles size={16} />產生</Button>
          </div>
        )}
        <div className="mt-3">
          <Field label="或直接貼上（可從試算表複製，第一列為欄位名稱）">
            <TextArea rows={6} value={text} onChange={(e) => { setText(e.target.value); setReport(null); }} placeholder={mode === 'personnel' ? ROSTER_CSV_HEADER : HISTORY_HEADER} />
          </Field>
        </div>
      </Card>

      {preview && (
        <Card title="匯入預覽">
          {preview.missingHeaders.length > 0 && <Notice tone="red">缺少必要欄位：{preview.missingHeaders.join('、')}</Notice>}
          <div className="my-3 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-emerald-50 p-2"><div className="text-xl font-black text-emerald-700">{preview.okCount}</div><div className="text-xs">可匯入</div></div>
            <div className="rounded-xl bg-red-50 p-2"><div className="text-xl font-black text-red-700">{preview.errorCount}</div><div className="text-xs">錯誤列</div></div>
            <div className="rounded-xl bg-amber-50 p-2"><div className="text-xl font-black text-amber-700">{preview.duplicateCount}</div><div className="text-xs">重複列</div></div>
          </div>
          {preview.selfRegisterCount > 0 && (
            <Notice tone="blue">有 {preview.selfRegisterCount} 人沒填手機，改由本人用邀請碼開通（不算錯誤）。有填手機的列才會在這裡匯入。</Notice>
          )}
          <PreviewTable rows={preview.rows} />
          <Button className="mt-3 w-full" disabled={preview.okCount === 0 || progress !== null} onClick={commit}>
            <FileUp size={18} />{progress ? `寫入中 ${progress[0]} / ${progress[1]}…` : `確認匯入 ${preview.okCount} 筆（錯誤、重複與待本人開通列不匯入）`}
          </Button>
        </Card>
      )}
      {err && <Notice tone="red">{err}</Notice>}
      {report && (
        <Notice tone={report.failureCount ? 'amber' : 'green'} title="匯入結果">
          成功 {report.successCount} 筆、失敗 {report.failureCount} 筆（共 {report.total} 筆，分 {report.batchesCommitted} 批寫入）
          {report.failures.slice(0, 20).map((f) => <div key={f.key} className="text-xs">✗ {f.key}：{f.error}</div>)}
        </Notice>
      )}
    </>
  );
}
