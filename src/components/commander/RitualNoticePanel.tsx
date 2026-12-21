import { useMemo, useState } from 'react';
import { CheckCheck, ExternalLink, FilePlus2 } from 'lucide-react';
import { db } from '../../config/firebase';
import {
  CIP_RITUAL_ANNOUNCEMENT_URL, CIP_RITUAL_PORTAL_URL, INDIGENOUS_TRIBES, MND_LEAVE_REGULATION_URL,
  type IndigenousTribe,
} from '../../constants/indigenousTribes';
import {
  confirmPendingRitualNotice, saveVerifiedRitualYearNotice,
} from '../../services/ritualNoticeService';
import type { RitualYearNotice } from '../../types/models';
import {
  buildConfirmedNoticeMap, formatWindowRangeText, lookupTribeRitualsForYear,
} from '../../utils/indigenousRitualEngine';
import { parseCeremonyTableRows } from '../../utils/indigenousRitualSyncEngine';
import { currentYearTaipei, todayTaipei } from '../../utils/taipeiTime';
import { Badge, Button, Card, Empty, Field, Notice, Segmented, Select } from '../ui';
import { RitualNoticeEditorSheet } from './RitualNoticeEditorSheet';

export interface RitualNoticePanelProps {
  notices: readonly RitualYearNotice[];
  canManage: boolean; // 僅假參（hr）為 true
  actorUid: string;
}

function serializeCeremoniesToLines(notice: RitualYearNotice | undefined): string {
  if (!notice || notice.ceremonies.length === 0) return '';
  return notice.ceremonies
    .map((c) => `${c.tribe},${c.name.replaceAll(',', '，')},${c.startDate},${c.endDate}`)
    .join('\n');
}

/**
 * 原住民族歲時祭儀公告管理面板（僅由假參依年度與族別人工填入／更正核對）：
 * - 免升級雲端方案、不啟用背景自動排程。
 * - 既有已確認公告資料（含 2026 年度與資料庫各年度紀錄）完整保留。
 * - 未填入之年度明確顯示「待公告」（絕不自行將舊年度日期順延）；公告更正不改動已核准休假紀錄。
 */
export default function RitualNoticePanel({ notices, canManage, actorUid }: RitualNoticePanelProps) {
  const curYear = currentYearTaipei();
  const selectableYears = useMemo(() => {
    const s = new Set<number>([2026, curYear, curYear + 1, curYear + 2, ...notices.map((n) => n.applicableYear)]);
    return [...s].sort((a, b) => a - b);
  }, [curYear, notices]);

  const [viewYear, setViewYear] = useState<number>(() => curYear);
  const [selectedTribe, setSelectedTribe] = useState<IndigenousTribe>('阿美族');
  const [msg, setMsg] = useState<{ tone: 'green' | 'amber' | 'red'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [editorOpen, setEditorOpen] = useState(false);
  const [edYear, setEdYear] = useState<string>(() => String(curYear + 1));
  const [edTitle, setEdTitle] = useState('');
  const [edDocNo, setEdDocNo] = useState('');
  const [edPubDate, setEdPubDate] = useState(() => todayTaipei());
  const [edIsAmend, setEdIsAmend] = useState(false);
  const [edAmendNote, setEdAmendNote] = useState('');
  const [rowTribe, setRowTribe] = useState<IndigenousTribe>('阿美族');
  const [rowName, setRowName] = useState('');
  const [rowStart, setRowStart] = useState('');
  const [rowEnd, setRowEnd] = useState('');
  const [edTable, setEdTable] = useState('');

  const confirmedMap = useMemo(() => buildConfirmedNoticeMap(notices), [notices]);
  const lookup = useMemo(
    () => lookupTribeRitualsForYear(selectedTribe, viewYear, notices),
    [selectedTribe, viewYear, notices],
  );
  const pendingDocs = useMemo(
    () => notices.filter((n) => n.status === 'PENDING_REVIEW' || Boolean(n.pendingCandidate)),
    [notices],
  );

  const populateEditorForYear = (yrStr: string, tribeForRow: IndigenousTribe = selectedTribe) => {
    setEdYear(yrStr);
    const yr = Number(yrStr.trim());
    const exist = Number.isInteger(yr) ? confirmedMap.get(yr) : undefined;
    const roc = Number.isInteger(yr) && yr > 1911 ? yr - 1911 : curYear - 1911;
    setEdTitle(exist ? `修正${roc}年度原住民族歲時祭儀放假日期` : `公告${roc}年度原住民族歲時祭儀放假日期`);
    setEdDocNo(exist?.docNumber ?? '');
    setEdPubDate(todayTaipei());
    setEdIsAmend(Boolean(exist));
    setEdAmendNote('');
    setRowTribe(tribeForRow);
    setRowName('');
    setRowStart('');
    setRowEnd('');
    // 若該年度已有確認公告，預先帶入該年度既有族別明細供新增或更正；若尚未公告則保持空白（絕不順延舊年度日期）
    setEdTable(serializeCeremoniesToLines(exist));
  };

  const handleAddTribeRow = () => {
    setMsg(null);
    if (!rowName.trim() || !rowStart.trim() || !rowEnd.trim()) {
      setMsg({ tone: 'red', text: '請完整填寫族別、祭儀名稱、放假起日與放假迄日' });
      return;
    }
    const newLine = `${rowTribe},${rowName.trim().replaceAll(',', '，')},${rowStart.trim()},${rowEnd.trim()}`;
    setEdTable((prev) => (prev.trim() ? `${prev.trim()}\n${newLine}` : newLine));
    setRowName('');
    setRowStart('');
    setRowEnd('');
  };

  const handleConfirmPending = async (n: RitualYearNotice) => {
    setMsg(null);
    const cand = n.pendingCandidate ?? n;
    if (cand.ceremonies.length === 0) {
      populateEditorForYear(String(cand.applicableYear));
      setEdTitle(cand.title);
      setEdDocNo(cand.docNumber);
      setEdPubDate(cand.publishedDate);
      setEdIsAmend(cand.isAmendment);
      setEdAmendNote(cand.amendmentNote);
      setEditorOpen(true);
      return;
    }
    setBusy(true);
    try {
      await confirmPendingRitualNotice(db, n, actorUid);
      setViewYear(cand.applicableYear);
      setMsg({
        tone: 'green',
        text: `已核對確認 ${cand.applicableYear} 年度原民會${cand.isAmendment ? '更正公告' : '正式公告'}（版次 v${cand.version}）；既有已核准之休假紀錄保持不變。`,
      });
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveManual = async () => {
    setMsg(null);
    const yr = Number(edYear.trim());
    const pendingSingleLine = rowName.trim() && rowStart.trim() && rowEnd.trim()
      ? `${rowTribe},${rowName.trim().replaceAll(',', '，')},${rowStart.trim()},${rowEnd.trim()}`
      : '';
    const combinedTable = [edTable.trim(), pendingSingleLine].filter(Boolean).join('\n');
    const parsed = parseCeremonyTableRows(combinedTable, yr);
    if (parsed.errors.length) return setMsg({ tone: 'red', text: parsed.errors.join('；') });
    if (!edTitle.trim()) return setMsg({ tone: 'red', text: '請填寫公告標題' });
    setBusy(true);
    try {
      const existingVer = confirmedMap.get(yr)?.version ?? 0;
      await saveVerifiedRitualYearNotice(db, {
        applicableYear: yr, title: edTitle, docNumber: edDocNo, publishedDate: edPubDate,
        isAmendment: edIsAmend, amendmentNote: edAmendNote, ceremonies: parsed.ceremonies, existingVersion: existingVer,
      }, actorUid);
      setEditorOpen(false);
      setRowName(''); setRowStart(''); setRowEnd('');
      setViewYear(yr);
      setMsg({ tone: 'green', text: `已核對儲存 ${yr} 年度原民會${edIsAmend ? '更正公告' : '正式公告'}（共 ${parsed.ceremonies.length} 筆祭儀區間）；不改動已核准休假紀錄。` });
    } catch (e) {
      setMsg({ tone: 'red', text: `儲存失敗：${(e as Error).message}` });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card
      title="原住民族歲時祭儀公告核對與登錄"
      right={
        <Badge tone={lookup.status === 'CONFIRMED' ? 'green' : 'amber'}>
          {viewYear} 年：{lookup.status === 'CONFIRMED' ? '已公告確認' : '待公告'}
        </Badge>
      }
    >
      <div className="space-y-3" data-testid="ritual-notice-panel">
        <div className="rounded-xl bg-stone-50 p-3 text-xs text-stone-700 ring-1 ring-stone-200">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold">
            <span>官方來源：</span>
            <a href={CIP_RITUAL_ANNOUNCEMENT_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-800 underline">
              原民會公告<ExternalLink size={12} />
            </a>
            <a href={CIP_RITUAL_PORTAL_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-800 underline">
              歲時祭儀專區<ExternalLink size={12} />
            </a>
            <a href={MND_LEAVE_REGULATION_URL} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-brand-800 underline">
              國軍休請假作業規定<ExternalLink size={12} />
            </a>
          </div>
          <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-stone-600">
            <span>
              由假參對照原民會正式公告或重行更正函，依年度與族別人工填入；未填年度顯示「待公告」，既有公告與已核准假單完整保留。
            </span>
            {canManage && (
              <Button variant="secondary" className="!px-2.5 !py-1 !text-xs" disabled={busy} onClick={() => {
                setMsg(null);
                populateEditorForYear(String(viewYear), selectedTribe);
                setEditorOpen(true);
              }}>
                <FilePlus2 size={13} />假參登錄／更正核對
              </Button>
            )}
          </div>
        </div>

        {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}

        {pendingDocs.length > 0 && (
          <div className="space-y-2 rounded-xl bg-amber-50 p-3 ring-1 ring-amber-300" data-testid="ritual-pending-candidates">
            <div className="text-sm font-black text-amber-950">待假參核對之公告或更正（確認前維持原已確認資料；更新不改動已核准假單）</div>
            {pendingDocs.map((n) => {
              const cand = n.pendingCandidate ?? n;
              return (
                <div key={n.applicableYear} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2.5 text-xs ring-1 ring-amber-200">
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 font-bold text-stone-900">
                      <Badge tone={cand.isAmendment ? 'amber' : 'blue'}>{cand.applicableYear} 年度・{cand.isAmendment ? '更正／重行公告' : '新年度公告'}</Badge>
                      <span>{cand.title}</span>
                    </div>
                    <div className="mt-0.5 text-stone-600">
                      公告更新時間：{cand.sourceUpdatedAt.slice(0, 19).replace('T', ' ')}
                      {cand.docNumber && `｜字號：${cand.docNumber}`}
                    </div>
                  </div>
                  {canManage && (
                    <Button className="!px-3 !py-1.5 !text-xs" disabled={busy} onClick={() => handleConfirmPending(n)}>
                      <CheckCheck size={14} />{cand.ceremonies.length > 0 ? `確認套用 ${cand.applicableYear} 公告` : '開啟核對明細'}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div>
            <span className="mb-1 block text-xs font-bold text-stone-700">檢視適用公告年度</span>
            <Segmented<number>
              ariaLabel="祭儀公告年度"
              value={viewYear}
              onChange={setViewYear}
              options={selectableYears.map((y) => ({
                value: y,
                label: `${y}${confirmedMap.has(y) ? '' : '（待公告）'}`,
              }))}
            />
          </div>
          <Field label="篩選檢視原住民族別（法定 17 族）">
            <Select aria-label="查詢祭儀族別" value={selectedTribe} onChange={(e) => setSelectedTribe(e.target.value as IndigenousTribe)}>
              {INDIGENOUS_TRIBES.map((t) => <option key={t} value={t}>{t}</option>)}
            </Select>
          </Field>
        </div>

        {lookup.status === 'AWAITING_NOTICE' ? (
          <div className="space-y-2" data-testid={`awaiting-notice-${viewYear}`}>
            <Notice tone="amber" title={`${viewYear} 年度：待公告`}>
              尚未填入 {viewYear}（民國 {viewYear - 1911}）年度歲時祭儀放假日期公告，系統<b>絕不自行將舊年度日期順延</b>。待原民會發布正式公告後，由假參依年度與族別人工填入核對後即開放該年度申請。
            </Notice>
            {lookup.prevYearCrossWindows.length > 0 && (
              <div className="rounded-xl bg-violet-50 p-3 text-xs ring-1 ring-violet-200">
                <div className="font-bold text-violet-950">
                  📌 {viewYear - 1} 公告年度跨入 {viewYear} 年初之「{selectedTribe}」跨年祭儀（可正常申請，額度歸屬 {viewYear - 1} 公告年度）：
                </div>
                <ul className="mt-1.5 space-y-1 text-violet-900">
                  {lookup.prevYearCrossWindows.map((w) => (
                    <li key={w.ceremony.id}>• <b>{w.ceremony.name}</b>：{formatWindowRangeText(w)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-2" data-testid={`confirmed-notice-${viewYear}`}>
            <div className="rounded-xl bg-emerald-50/70 p-2.5 text-xs ring-1 ring-emerald-200">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold text-emerald-950">
                  {lookup.notice!.title}{lookup.notice!.docNumber ? `（${lookup.notice!.docNumber}）` : ''}
                </span>
                <div className="flex gap-1">
                  <Badge tone="green">適用 {lookup.notice!.applicableYear} 年度・v{lookup.notice!.version}</Badge>
                  {lookup.notice!.isAmendment && <Badge tone="amber">更正公告版</Badge>}
                </div>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-3 text-[11px] text-stone-600">
                <span>來源：<a href={lookup.notice!.sourceUrl} target="_blank" rel="noreferrer" className="text-brand-800 underline">{lookup.notice!.sourceName}</a></span>
                <span>公告更新時間：{lookup.notice!.sourceUpdatedAt.slice(0, 19).replace('T', ' ')}</span>
              </div>
              {lookup.notice!.amendmentNote && (
                <div className="mt-1 text-[11px] font-semibold text-amber-900">更正說明：{lookup.notice!.amendmentNote}（先前已核准休假紀錄不受影響）</div>
              )}
            </div>

            {lookup.windows.length === 0 ? (
              <Empty>{viewYear} 年度已登錄公告中暫無「{selectedTribe}」項目。</Empty>
            ) : (
              <ul className="divide-y divide-stone-100 rounded-xl border border-stone-200 bg-white px-3 py-1 text-xs">
                {lookup.windows.map((w) => (
                  <li key={w.ceremony.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <div>
                      <div className="font-bold text-stone-900">{selectedTribe}｜{w.ceremony.name}</div>
                      <div className="text-stone-600">可申請實際日期：{formatWindowRangeText(w)}</div>
                    </div>
                    <div className="flex gap-1">
                      <Badge tone="violet">歸屬 {w.applicableYear} 年度</Badge>
                      {w.isCrossYear && <Badge tone="blue">跨年度祭儀</Badge>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <RitualNoticeEditorSheet
        open={editorOpen} onClose={() => setEditorOpen(false)}
        edYear={edYear} onChangeEdYear={(v) => populateEditorForYear(v, rowTribe)}
        edPubDate={edPubDate} setEdPubDate={setEdPubDate}
        edTitle={edTitle} setEdTitle={setEdTitle} edDocNo={edDocNo} setEdDocNo={setEdDocNo}
        edIsAmend={edIsAmend} setEdIsAmend={setEdIsAmend} edAmendNote={edAmendNote} setEdAmendNote={setEdAmendNote}
        rowTribe={rowTribe} setRowTribe={setRowTribe} rowName={rowName} setRowName={setRowName}
        rowStart={rowStart} setRowStart={setRowStart} rowEnd={rowEnd} setRowEnd={setRowEnd}
        onAddTribeRow={handleAddTribeRow}
        edTable={edTable} setEdTable={setEdTable} msg={msg} busy={busy} onSave={handleSaveManual}
      />
    </Card>
  );
}
