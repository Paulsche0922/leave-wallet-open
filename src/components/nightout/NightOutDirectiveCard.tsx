import { useMemo, useState } from 'react'; import { compareDepartment } from '../../utils/departmentOrder';
import { Search, UserCheck } from 'lucide-react';
import { db } from '../../config/firebase';
import { personName, usePersonnelList } from '../../hooks/useLedger';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import {
  requestNightOutDirectives, saveNightOutDirectives, useWeekNightOutDirectives, withdrawNightOutDirectiveRequest,
} from '../../services/nightOutDirectiveService';
import type { AccountRole, YMD } from '../../types/models';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { dowLabel, startOfWeekMonday } from '../../utils/taipeiTime';
import WeekDayPicker from './WeekDayPicker';
import PersonTileGrid from '../people/PersonTileGrid';
import { Button, Card, Empty, Field, Input, Notice } from '../ui';

/**
 * 指定「只能外散」（連長直接生效並通知本人／假參／值星；假參送出或解除均須呈報連長核定才生效）
 */
export default function NightOutDirectiveCard({ today, actor, setterLabel, myPersonId, bare = false }: {
  today: YMD; actor: { uid: string; role: AccountRole }; setterLabel: string; myPersonId?: string; bare?: boolean;
}) {
  const isCmd = setterLabel === '連長';
  const [weekMon, setWeekMon] = useState<YMD>(startOfWeekMonday(today));
  const [dates, setDates] = useState<Set<YMD>>(new Set([today]));
  const staffView = ['commander', 'manager', 'sub_manager', 'hr'].includes(actor.role);
  const people = usePersonnelList(staffView);
  const roster = usePublicRoster(true);
  const weekAll = useWeekNightOutDirectives(weekMon, true, true);
  const weekList = weekAll.filter((x) => x.active);
  const sortedDates = [...dates].sort();
  const countOf = (d: YMD) => weekList.filter((x) => x.date === d).length;
  const toggleDate = (d: YMD) => setDates((s) => { const n = new Set(s); if (n.has(d)) n.delete(d); else n.add(d); return n; });
  const current = sortedDates.map((d) => ({
    d,
    list: weekList.filter((x) => x.date === d),
    pending: weekAll.filter((x) => x.date === d && !x.active && x.pendingAction === 'PASS_ONLY'),
  })).filter((g) => g.list.length > 0 || g.pending.length > 0);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  // 幹部讀完整名冊（可標「可外宿」）；值星只讀公開名冊
  const active = useMemo(() => (staffView ? people.data
    .filter((p) => p.employmentStatus === 'ACTIVE')
    .map((p) => {
      const eff = resolveEffectiveProfile(p); const pr = p.approvedProfile ?? p.submittedProfile;
      return { id: p.personId, dept: eff.department, rank: pr.rank, name: pr.name, full: personName(p), stay: eff.isApproved && eff.nightOutTier === 'STAY_ELIGIBLE' };
    })
    : roster.data.filter((r) => r.employmentStatus === 'ACTIVE').map((r) => {
      const [rank, ...n] = r.personDisplayName.split(' ');
      return { id: r.personId, dept: r.department, rank: n.length ? rank : '', name: n.length ? n.join(' ') : r.personDisplayName, full: r.personDisplayName, stay: false };
    }))
    .sort((a, b) => compareDepartment(a.dept, b.dept) || a.full.localeCompare(b.full, 'zh-Hant')),
  [staffView, people.data, roster.data]);
  const myName = roster.data.find((r) => r.personId === myPersonId)?.personDisplayName
    ?? (() => { const mine = people.data.find((p) => p.accountUid === actor.uid); return mine ? personName(mine) : setterLabel; })();
  const shown = active.filter((x) => !q.trim() || x.full.includes(q.trim()));

  const run = async (fn: () => Promise<string>, clear = false) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); if (clear) { setPicked(new Set()); setReason(''); } }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const toRow = (pid: string) => {
    const x = active.find((a) => a.id === pid);
    return { personId: pid, personDisplayName: x ? x.full : pid, department: x?.dept ?? '連部' };
  };
  const md = (d: YMD) => d.slice(5).replace('-', '/');
  const saveDirective = (ds: readonly YMD[], ids: string[], on: boolean) => run(async () => {
    if (ds.length === 0) throw new Error('請先在週曆點選日期');
    for (const d of ds) {
      if (isCmd) {
        await saveNightOutDirectives(db, { date: d, active: on, reason: on ? reason : '', setByRoleLabel: '連長', actorUid: actor.uid, people: ids.map(toRow) });
      } else {
        const existingByPerson = new Map(weekAll.filter((x) => x.date === d).map((x) => [x.personId, x]));
        await requestNightOutDirectives(db, {
          date: d, action: on ? 'PASS_ONLY' : 'CLEAR', reason: on ? reason : '', proposerName: myName, proposerLabel: setterLabel, actorUid: actor.uid,
          people: ids.map(toRow), existingByPerson,
        });
      }
    }
    if (isCmd) {
      return on ? `已指定 ${ids.length} 人在 ${ds.map(md).join('、')} 只能外散（已通知本人、假參、值星）` : `已取消 ${ids.length} 人 ${ds.map(md).join('、')} 的指定外散（已通知本人、假參、值星）`;
    }
    return on ? `已呈報 ${ids.length} 人（${ds.map(md).join('、')}）只能外散，待連長核定後生效` : `已呈報取消 ${ids.length} 人（${ds.map(md).join('、')}）指定外散，待連長核定後生效`;
  }, on);
  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const chipCls = 'min-h-[36px] rounded-lg bg-white px-2 text-xs font-bold ring-1';

  return (
    <Card className={bare ? '!p-0 !shadow-none !ring-0' : ''} title={bare ? undefined : <span className="flex items-center gap-1.5"><UserCheck size={18} />指定只能外散（{isCmd ? '連長核定' : '呈報連長核定'}）</span>}>
      <p className="mb-2 text-xs text-stone-600">
        {isCmd
          ? '先在週曆點日期，再點人名；連長直接生效並通知本人、假參、值星。'
          : '先在週曆點日期，再點人名；設定與取消都須連長核定才會生效。'}
      </p>
      <WeekDayPicker today={today} weekMon={weekMon} onWeekChange={setWeekMon} selected={dates} onToggle={toggleDate}
        noteOf={(d) => (countOf(d) ? `已指定${countOf(d)}` : undefined)} />
      <div className="mt-1.5 text-xs font-bold text-stone-600">已選日期：{sortedDates.length ? sortedDates.map((d) => `${md(d)}（${dowLabel(d)}）`).join('、') : '尚未選'}（可多選）</div>
      {current.length > 0 && (
        <div className="mt-3 space-y-2 rounded-xl bg-amber-50 p-2.5 ring-1 ring-amber-200" data-testid="directive-current">
          {current.map(({ d, list, pending }) => (
            <div key={d} className="space-y-1.5">
              {list.length > 0 && (
                <>
                  <div className="flex items-center justify-between text-sm font-black text-amber-950">
                    {md(d)}（{dowLabel(d)}）已指定外散 {list.length} 人
                    <Button variant="secondary" className="!px-2.5 !py-1 !text-xs" disabled={busy} onClick={() => saveDirective([d], list.map((x) => x.personId), false)}>
                      {isCmd ? '全部取消' : '全部申請取消'}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {list.map((x) => (
                      <button key={x.id} type="button" disabled={busy || x.pendingAction === 'CLEAR'} onClick={() => saveDirective([d], [x.personId], false)}
                        className={`${chipCls} ring-amber-300 disabled:opacity-60`}>
                        {x.department}・{x.personDisplayName}{x.pendingAction === 'CLEAR' ? '（⏳取消待核）' : isCmd ? ' ✕' : '（申請取消）'}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {pending.length > 0 && (
                <div className="flex flex-wrap gap-1.5 text-[11px] font-bold text-amber-900">
                  {pending.map((x) => (
                    <span key={x.id} className="inline-flex items-center gap-1 rounded-lg bg-white px-2 py-1 ring-1 ring-amber-400">
                      ⏳ {x.personDisplayName} 待連長核定
                      {x.pendingByUid === actor.uid && (
                        <button type="button" className="text-red-700 underline" onClick={() => run(async () => { await withdrawNightOutDirectiveRequest(db, x, actor.uid); return '已撤回申請'; })}>撤回</button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <label className="relative mt-3 block">
        <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
        <Input aria-label="指定外散搜尋" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名" />
      </label>
      <div className="mt-2 text-xs font-bold text-stone-600">已選 {picked.size} 人（點格子選取；格子標「可外宿」＝有外宿資格）</div>
      <div className="mt-1.5">
        {shown.length === 0 ? <Empty>沒有可選的人</Empty> : (
          <PersonTileGrid testId="directive-picklist" testIdPrefix="directive-person-" ariaPrefix="指定外散" checkedIds={picked} onToggle={toggle}
            tiles={shown.map((x) => ({ id: x.id, dept: x.dept, rank: x.rank, name: x.name, tag: x.stay ? '可外宿' : undefined }))} />
        )}
      </div>
      <div className="mt-2">
        <Field label="事由（選填，本人看得到）">
          <Input aria-label="指定外散事由" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：明早 06:00 集合出發" />
        </Field>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button className="mt-2 w-full" disabled={busy || picked.size === 0 || dates.size === 0} onClick={() => saveDirective(sortedDates, [...picked], true)}>
        {isCmd ? `指定 ${picked.size} 人只能外散（${sortedDates.length} 天）` : `呈報 ${picked.size} 人只能外散給連長（${sortedDates.length} 天）`}
      </Button>
    </Card>
  );
}
