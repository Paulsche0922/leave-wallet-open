import { useMemo, useState } from 'react';
import { Bed, BookOpen, Baby, GraduationCap, Search, Trash2, UserRoundX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllAbsenceRecords } from '../../hooks/useCalendarAndCalculator';
import { personName, usePersonnelList } from '../../hooks/useLedger';
import { affectedComfortYears, applyAbsenceChange, comfortEffect, describePeriod, saveAbsencePeriods, submitAbsenceRequest, useAbsenceRequests, validatePeriod } from '../../services/absencePeriodService';
import type { AbsenceKind, AbsencePeriod, PersonSeniorityRecord } from '../../types/comfortAndCalendarModels';
import { ABSENCE_KIND_LABELS } from '../../utils/comfortLeaveEngine';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import AbsenceRequestBanner from '../hub/AbsenceRequestBanner';
import PersonTileGrid from '../people/PersonTileGrid';
import { Button, Card, Empty, Field, Input, Notice, Sheet } from '../ui';

const KINDS: { kind: AbsenceKind; icon: ReactNode; short: string }[] = [
  { kind: 'TRAINING', icon: <GraduationCap size={22} />, short: '受訓' },
  { kind: 'PARENTAL_LEAVE', icon: <Baby size={22} />, short: '育嬰留停' },
  { kind: 'STUDY_LEAVE', icon: <BookOpen size={22} />, short: '進修留職' },
  { kind: 'HOSPITAL', icon: <Bed size={22} />, short: '住院休養' },
  { kind: 'SUSPENSION_BREAK', icon: <UserRoundX size={22} />, short: '退伍中斷' },
];

/**
 * 「不在營期間」（留停、受訓、住院…）：會扣掉前一年在營天數、影響下一年度慰勞假。
 * 連長存了就生效；假參新增、刪除都是呈核，連長核定才生效。生效後本人首頁會收到新消息。
 */
export default function AbsencePeriodsPage({ session }: PageProps) {
  const uid = session.account!.uid;
  const people = usePersonnelList(true);
  const isCmd = session.account!.role === 'commander';
  const records = useAllAbsenceRecords(true);
  const requests = useAbsenceRequests(true);
  const [q, setQ] = useState('');
  const [pid, setPid] = useState<string | null>(null);
  const [kind, setKind] = useState<AbsenceKind>('TRAINING');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [del, setDel] = useState<AbsencePeriod | null>(null);

  const active = useMemo(() => people.data.filter((p) => p.employmentStatus === 'ACTIVE'), [people.data]);
  const recOf = (id: string) => (records.data.find((r) => r.personId === id) ?? null) as PersonSeniorityRecord | null;
  const person = active.find((p) => p.personId === pid) ?? null;
  const rec = pid ? recOf(pid) : null;
  const periods = [...(rec?.absencePeriods ?? [])].sort((a, b) => a.startDate.localeCompare(b.startDate));

  const save = async (period: AbsencePeriod, action: 'ADD' | 'DELETE') => {
    if (!person) return;
    setBusy(true); setMsg(null);
    try {
      const verb = action === 'ADD' ? '新增' : '刪除';
      const change = { action, period };
      const effect = comfortEffect(person, rec, change);
      if (isCmd) {
        await saveAbsencePeriods(db, {
          personId: person.personId, record: rec, absencePeriods: applyAbsenceChange(periods, change), actorUid: uid,
          note: `連長${verb}：${describePeriod(period)}；${effect}`,
        });
        setMsg({ tone: 'green', text: `已${verb}${personName(person)}的${describePeriod(period)}（${effect}），已通知本人` });
      } else {
        await submitAbsenceRequest(db, uid, { ...change, personId: person.personId, personDisplayName: personName(person), effect });
        setMsg({ tone: 'green', text: `已呈核${verb}${personName(person)}的${describePeriod(period)}，連長核定後才生效` });
      }
      if (action === 'ADD') { setStart(''); setEnd(''); setNote(''); }
    } catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const waiting = (p: AbsencePeriod) => requests.some((r) => r.status === 'PENDING' && r.personId === pid && r.period.id === p.id);
  const add = () => {
    const p: AbsencePeriod = { id: `AP_${Date.now()}`, kind, startDate: start, endDate: end, returnDate: null, note: note.trim() };
    const err = validatePeriod(p);
    if (err) return setMsg({ tone: 'red', text: err });
    void save(p, 'ADD');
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
          受訓、育嬰留停、進修、住院、退伍中斷等期間，會扣掉當年在營天數，影響<b>下一年度</b>的慰勞假。{isCmd ? '存了就生效，本人首頁會跳新消息。' : '新增、刪除都要連長核定才生效。'}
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

      <AbsenceRequestBanner role={session.account!.role} uid={uid} />

      {person && (
        <>
          <Card title={`${personName(person)} 的不在營期間（${periods.length} 段）`}>
            {periods.length === 0 ? <Empty>目前沒有設定</Empty> : (
              <ul className="divide-y divide-stone-100 text-sm" data-testid="absence-list">
                {periods.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <span><b>{describePeriod(p)}</b><span className="block text-xs text-stone-500">影響 {affectedComfortYears(p).join('、')} 年慰勞假</span></span>
                    <Button variant="secondary" className="!px-2.5 !py-1 !text-xs" disabled={busy || waiting(p)} aria-label={`刪除${describePeriod(p)}`}
                      onClick={() => setDel(p)}>{waiting(p) ? '等連長核定' : <><Trash2 size={14} />{isCmd ? '刪除' : '呈核刪除'}</>}</Button>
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
                預估：{comfortEffect(person, rec, { action: 'ADD', period: { id: 'x', kind, startDate: start, endDate: end, note: '' } })}
              </div>
            )}
            {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
            <Button className="mt-3 w-full" data-testid="absence-save" disabled={busy || !start || !end} onClick={add}>
              {isCmd ? `儲存並通知 ${personName(person)}` : '呈核給連長'}
            </Button>
          </Card>
          <Sheet open={del !== null} title={isCmd ? '刪除不在營期間' : '呈核刪除不在營期間'} onClose={() => setDel(null)}>
            {del && (
              <div className="space-y-3">
                <p className="text-base font-bold text-stone-900">{personName(person)}：{describePeriod(del)}</p>
                <p className="text-sm font-bold text-violet-900">{comfortEffect(person, rec, { action: 'DELETE', period: del })}</p>
                {!isCmd && <p className="text-sm text-stone-700">連長核定前，資料和慰勞假都不會變。</p>}
                <Button variant="danger" className="w-full py-3 text-base" disabled={busy} data-testid="absence-delete-confirm"
                  onClick={() => { setDel(null); void save(del, 'DELETE'); }}>{isCmd ? '確定刪除' : '呈核給連長'}</Button>
              </div>
            )}
          </Sheet>
        </>
      )}
    </div>
  );
}
