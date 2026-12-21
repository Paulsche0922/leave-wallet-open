import { useMemo, useState } from 'react';
import { Bed, BookOpen, Baby, GraduationCap, Search, Trash2, UserRoundX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { personName, usePersonnelList } from '../../hooks/useLedger';
import { affectedComfortYears, describePeriod, saveAbsencePeriods, validatePeriod } from '../../services/absencePeriodService';
import type { AbsenceKind, AbsencePeriod, PersonSeniorityRecord } from '../../types/comfortAndCalendarModels';
import { resolvePersonAnnualComfortQuota } from '../../utils/annualComfortQuotaResolver';
import { ABSENCE_KIND_LABELS } from '../../utils/comfortLeaveEngine';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import PersonTileGrid from '../people/PersonTileGrid';
import { Button, Card, Empty, Field, Input, Notice } from '../ui';

const KINDS: { kind: AbsenceKind; icon: ReactNode; short: string }[] = [
  { kind: 'TRAINING', icon: <GraduationCap size={22} />, short: '受訓' },
  { kind: 'PARENTAL_LEAVE', icon: <Baby size={22} />, short: '育嬰留停' },
  { kind: 'STUDY_LEAVE', icon: <BookOpen size={22} />, short: '進修留職' },
  { kind: 'HOSPITAL', icon: <Bed size={22} />, short: '住院休養' },
  { kind: 'SUSPENSION_BREAK', icon: <UserRoundX size={22} />, short: '退伍中斷' },
];

/**
 * 假參／連長設定使用者「不在營期間」（留停、受訓、住院…）：會扣掉前一年在營天數、影響下一年度慰勞假。
 * 先點姓名格子 → 看現有期間 → 選種類大方塊、填起訖 → 儲存；本人首頁會收到新消息。
 */
export default function AbsencePeriodsPage({ session }: PageProps) {
  const uid = session.account!.uid;
  const people = usePersonnelList(true);
  const records = useAllAbsenceRecords(true);
  const [q, setQ] = useState('');
  const [pid, setPid] = useState<string | null>(null);
  const [kind, setKind] = useState<AbsenceKind>('TRAINING');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const active = useMemo(() => people.data.filter((p) => p.employmentStatus === 'ACTIVE'), [people.data]);
  const recOf = (id: string) => (records.data.find((r) => r.personId === id) ?? null) as PersonSeniorityRecord | null;
  const person = active.find((p) => p.personId === pid) ?? null;
  const rec = pid ? recOf(pid) : null;
  const periods = [...(rec?.absencePeriods ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));

  /** 改動前後慰勞假天數比較（只列受影響年度） */
  const impact = (next: AbsencePeriod[], changed: AbsencePeriod) => affectedComfortYears(changed).map((y) => {
    const q0 = resolvePersonAnnualComfortQuota({ year: y, person, seniorityRecord: { priorSegments: rec?.priorSegments ?? [], absencePeriods: rec?.absencePeriods ?? [] } }).quota;
    const q1 = resolvePersonAnnualComfortQuota({ year: y, person, seniorityRecord: { priorSegments: rec?.priorSegments ?? [], absencePeriods: next } }).quota;
    return `${y} 年慰勞假 ${q0 ?? '—'} → ${q1 ?? '—'} 日`;
  }).join('、');

  const save = async (next: AbsencePeriod[], changed: AbsencePeriod, verb: string) => {
    if (!person) return;
    setBusy(true); setMsg(null);
    try {
      const effect = impact(next, changed);
      await saveAbsencePeriods(db, {
        personId: person.personId, record: rec, absencePeriods: next, actorUid: uid,
        note: `${session.account!.role === 'commander' ? '連長' : '假參'}${verb}：${describePeriod(changed)}；${effect}`,
      });
      setMsg({ tone: 'green', text: `已${verb}${personName(person)}的${describePeriod(changed)}（${effect}），已通知本人` });
      if (verb === '新增') { setStart(''); setEnd(''); setNote(''); }
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const add = () => {
    const p: AbsencePeriod = { id: `AP_${Date.now()}`, kind, startDate: start, endDate: end, returnDate: null, note: note.trim() };
    const err = validatePeriod(p);
    if (err) return setMsg({ tone: 'red', text: err });
    void save([...periods, p], p, '新增');
  };

  const tiles = active
    .filter((p) => !q.trim() || personName(p).includes(q.trim()))
    .map((p) => {
      const pr = p.approvedProfile ?? p.submittedProfile;
      const n = recOf(p.personId)?.absencePeriods.length ?? 0;
      return { id: p.personId, dept: resolveEffectiveProfile(p).department, rank: pr.rank, name: pr.name, tag: n ? `${n} 段` : undefined };
    });

  return (
    <div className="space-y-3" data-testid="absence-periods-page">
      <Card title="留停／受訓等不在營期間">
        <p className="text-xs text-stone-600">
          受訓、育嬰留停、進修、住院、退伍中斷等期間，會扣掉當年在營天數，影響<b>下一年度</b>的慰勞假。設定後本人首頁會跳新消息。
        </p>
        {!person ? (
          <>
            <label className="relative mt-3 block">
              <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
              <Input aria-label="搜尋姓名" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名" />
            </label>
            <div className="mt-2">
              {tiles.length === 0 ? <Empty>沒有人員</Empty> : (
                <PersonTileGrid single testId="absence-person-grid" testIdPrefix="absence-person-" ariaPrefix="設定不在營"
                  tiles={tiles} checkedIds={new Set()} onToggle={(id) => { setPid(id); setMsg(null); }} />
              )}
            </div>
          </>
        ) : (
          <div className="mt-2 flex items-center justify-between rounded-xl bg-violet-50 p-2.5 ring-1 ring-violet-200">
            <span className="text-sm font-black">正在設定：{personName(person)}</span>
            <Button variant="secondary" className="!px-3 !py-1 !text-xs" onClick={() => { setPid(null); setMsg(null); }}>換人</Button>
          </div>
        )}
      </Card>

      {person && (
        <>
          <Card title={`${personName(person)} 的不在營期間（${periods.length} 段）`}>
            {periods.length === 0 ? <Empty>目前沒有設定</Empty> : (
              <ul className="divide-y divide-stone-100 text-sm" data-testid="absence-list">
                {periods.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <span><b>{describePeriod(p)}</b><span className="block text-xs text-stone-500">影響 {affectedComfortYears(p).join('、')} 年慰勞假</span></span>
                    <Button variant="secondary" className="!px-2.5 !py-1 !text-xs" disabled={busy} aria-label={`刪除${describePeriod(p)}`}
                      onClick={() => void save(periods.filter((x) => x.id !== p.id), p, '刪除')}><Trash2 size={14} />刪除</Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card title="新增一段">
            <div role="radiogroup" aria-label="不在營種類" className="grid grid-cols-3 gap-2">
              {KINDS.map((k) => (
                <button key={k.kind} type="button" role="radio" aria-checked={kind === k.kind} data-testid={`absence-kind-${k.kind}`}
                  onClick={() => setKind(k.kind)} title={ABSENCE_KIND_LABELS[k.kind]}
                  className={`flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl text-sm font-black ring-2 ${kind === k.kind ? 'bg-violet-700 text-white ring-violet-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                  {k.icon}{k.short}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Field label="起日"><Input type="date" aria-label="不在營起日" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
              <Field label="迄日"><Input type="date" aria-label="不在營迄日" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
            </div>
            <div className="mt-2">
              <Field label="說明（選填，本人看得到）"><Input aria-label="不在營說明" value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：士官高級班" /></Field>
            </div>
            {start && end && !validatePeriod({ startDate: start, endDate: end }) && (
              <div className="mt-2 text-xs font-bold text-violet-900" data-testid="absence-impact">
                預估：{impact([...periods, { id: 'x', kind, startDate: start, endDate: end, note: '' }], { id: 'x', kind, startDate: start, endDate: end, note: '' })}
              </div>
            )}
            {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
            <Button className="mt-3 w-full" data-testid="absence-save" disabled={busy || !start || !end} onClick={add}>
              儲存並通知 {personName(person)}
            </Button>
          </Card>
        </>
      )}
    </div>
  );
}
