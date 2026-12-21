import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { usePersonLedger, usePersonnelList, personName } from '../../hooks/useLedger';
import { checkHistoryConflict, resolveHistoryDays, toEntry, validateHistoryInput } from '../../utils/historyLedgerEngine';
import { deleteHistory, importHistory } from '../../services/ledgerService';
import { describeEntry, submitHistoryProposals } from '../../services/historyProposalService';
import { DAY_LEAVE_TYPE_KEYS, LEAVE_TYPES } from '../../constants/leaveTypes';
import { currentYearTaipei, daysBetween, isValidYmd, resolveYearInput } from '../../utils/taipeiTime';
import type { HistoryKind, LeaveType } from '../../types/models';
import { Badge, Button, Card, Empty, Field, Input, Notice, Segmented, Select } from '../ui';

/** 休假手動補登：休假只計日數，不填寫次數；無日期存年度日數合計，有起訖日存日期明細（跨月／跨年自動按實際日期拆分） */
export default function HistoryBackfillPage({ session }: PageProps) {
  const list = usePersonnelList(true);
  const curYear = currentYearTaipei();
  const [personId, setPersonId] = useState('');
  const [year, setYear] = useState(() => String(currentYearTaipei()));
  const [leaveType, setLeaveType] = useState<LeaveType>('COMFORT');
  const [kind, setKind] = useState<HistoryKind>('SUMMARY');
  const [days, setDays] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const ledger = usePersonLedger(personId || null);
  const isCmd = session.account!.role === 'commander';
  const canDelete = ['commander', 'hr', 'manager'].includes(session.account!.role);
  const who = list.data.find((p) => p.personId === personId);
  const nameOf = () => (who ? personName(who) : personId);
  const yearRes = resolveYearInput(year);
  const y = Number.isInteger(yearRes.year) ? yearRes.year : curYear;
  const quickYears = [...new Set([2026, curYear - 1, curYear])].sort((a, b) => a - b);
  const entries = ledger.history
    .filter((h) => h.year === y || (h.kind === 'DETAIL' && h.endDate?.startsWith(`${y}-`)))
    .sort((a, b) => a.leaveType.localeCompare(b.leaveType));

  const autoSpanDays = kind === 'DETAIL' && isValidYmd(start) && isValidYmd(end) && daysBetween(start, end) >= 0
    ? daysBetween(start, end) + 1
    : null;

  const submit = async () => {
    setMsg(null);
    const resolved = resolveYearInput(year);
    if (resolved.error) return setMsg({ tone: 'red', text: resolved.error });
    const rawDays = days.trim() === '' ? null : Number(days);
    const input = {
      personId,
      year: kind === 'DETAIL' && isValidYmd(start) ? Number(start.slice(0, 4)) : resolved.year,
      leaveType,
      kind,
      days: rawDays,
      startDate: kind === 'DETAIL' ? start || null : null,
      endDate: kind === 'DETAIL' ? end || null : null,
      note: note.trim(),
    };
    const finalDays = resolveHistoryDays(input);
    const errs = validateHistoryInput(input, currentYearTaipei());
    if (errs.length) return setMsg({ tone: 'red', text: errs.join('；') });
    const entry = toEntry(input, 'MANUAL');
    const c = checkHistoryConflict(entry, ledger.history);
    if (!c.ok) return setMsg({ tone: 'red', text: c.reason! });
    if (!isCmd && note.trim().length < 2) return setMsg({ tone: 'red', text: '請在備註填寫補登依據（例如：前單位假卡、紙本假單），讓連長核定時參考' });
    const r = isCmd ? await importHistory(db, [entry], session.account!.uid)
      : await submitHistoryProposals(db, { sets: [{ ...entry, prevDays: null }], note: note.trim(), nameOf }, session.account!.uid);
    if (r.failureCount) return setMsg({ tone: 'red', text: `寫入失敗：${r.failures[0].error}` });
    setMsg({
      tone: 'green',
      text: `${isCmd ? '已補登' : '已送連長核定（核定後才算進存摺）'} ${input.year} 年 ${LEAVE_TYPES[leaveType].label} ${finalDays} 日${kind === 'SUMMARY' ? '（年度合計）' : `（${start}～${end}）`}`,
    });
    setDays(''); setStart(''); setEnd(''); setNote('');
  };

  return (
    <>
      <Card title="休假日數補登（支援 2026 歷史與各年度紀錄）">
        <Notice tone="blue">休假只計日數、不填寫次數（例：請 3 天即記 3 日）。具起訖日期的跨週、跨月、跨年明細會自動按實際休假日期切分到各週、各月、各年；補登不改動點名簿歷史。</Notice>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="人員">
            <Select value={personId} onChange={(e) => setPersonId(e.target.value)}>
              <option value="">請選擇</option>
              {[...list.data].sort((a, b) => personName(a).localeCompare(personName(b), 'zh-Hant')).map((p) => <option key={p.personId} value={p.personId}>{personName(p)}</option>)}
            </Select>
          </Field>
          <div>
            <Field label="年度" hint={`留白未指定時自動使用台灣當年（${curYear}）`}>
              <Input inputMode="numeric" value={year} onChange={(e) => setYear(e.target.value)} placeholder={`${curYear}（未填用當年）`} />
            </Field>
            <div className="mt-1.5 flex flex-wrap gap-1">
              {quickYears.map((qy) => (
                <button key={qy} type="button" onClick={() => setYear(String(qy))}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold ring-1 ${y === qy ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white text-stone-700 ring-stone-300'}`}>
                  {qy}{qy === 2026 && qy !== curYear ? '（歷史）' : qy === curYear ? '（當年）' : ''}
                </button>
              ))}
            </div>
          </div>
          <Field label="假別">
            <Select value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
              {DAY_LEAVE_TYPE_KEYS.map((k) => <option key={k} value={k}>{LEAVE_TYPES[k].label}</option>)}
            </Select>
          </Field>
          <div>
            <span className="mb-1 block text-sm font-medium text-stone-700">登錄方式</span>
            <Segmented ariaLabel="資料型態" value={kind} onChange={setKind}
              options={[{ value: 'SUMMARY', label: '年度日數合計' }, { value: 'DETAIL', label: '有日期（明細）' }]} />
          </div>
          {kind === 'DETAIL' && (
            <>
              <Field label="起日"><Input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="迄日"><Input type="date" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </>
          )}
          <Field
            label={kind === 'SUMMARY' ? '已休日數（必填，0.5 倍數）' : '休假日數（選填，留白依起訖天數自動計算）'}
            hint={kind === 'DETAIL' && autoSpanDays !== null ? `起訖共 ${autoSpanDays} 日；含半日假可自行填寫如 ${autoSpanDays - 0.5}` : '請 3 天即填 3，半天為 0.5'}
          >
            <Input inputMode="decimal" value={days} onChange={(e) => setDays(e.target.value)} placeholder={autoSpanDays !== null ? `${autoSpanDays}` : '例：3'} />
          </Field>
          <Field label="備註（選填）"><Input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
        {msg && <div className="mt-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
        <Button className="mt-3 w-full" disabled={!personId} onClick={submit}>{isCmd ? '補登（直接生效）' : '送連長核定'}</Button>
      </Card>

      {personId && (
        <Card title={`${y} 年已補登紀錄`}>
          {entries.length === 0 ? <Empty>尚無紀錄</Empty> : (
            <ul className="divide-y divide-stone-100">
              {entries.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <div>
                    <span className="font-semibold">{LEAVE_TYPES[h.leaveType].label}</span>{' '}
                    <Badge tone={h.kind === 'SUMMARY' ? 'stone' : 'blue'}>
                      {h.kind === 'SUMMARY' ? `年度合計 ${h.days} 日` : `${h.startDate}～${h.endDate}（${h.days} 日）`}
                    </Badge>{' '}
                    {h.note && <span className="text-stone-500">・{h.note}</span>}
                  </div>
                  {canDelete && <Button variant="ghost" aria-label="刪除" onClick={() => (isCmd ? deleteHistory(db, h.id) : submitHistoryProposals(db, { sets: [], deletes: [{ id: h.id, personId: h.personId, text: describeEntry(h) }], note: '刪除補登紀錄', nameOf }, session.account!.uid)
                    .then(() => setMsg({ tone: 'green', text: '已送連長核定刪除' }))).catch((e) => setMsg({ tone: 'red', text: e.message }))}><Trash2 size={16} /></Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
    </>
  );
}
