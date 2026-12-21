import { useMemo, useState } from 'react'; import { compareDepartment } from '../../utils/departmentOrder';
import { Search, ShieldBan } from 'lucide-react';
import { db } from '../../config/firebase';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import {
  BAN_PROPOSAL_DAYS, proposeNightOutBans, useNightOutBanProposals, withdrawNightOutBan,
  type BanProposerLabel, type NightOutBanProposal,
} from '../../services/nightOutBanProposalService';
import type { YMD } from '../../types/models';
import { addDaysYmd } from '../../utils/taipeiTime';
import PersonTileGrid from '../people/PersonTileGrid';
import { Badge, Button, Card, Empty, Field, Input, Notice, Segmented } from '../ui';

const STATUS: Record<NightOutBanProposal['status'], { label: string; tone: 'amber' | 'green' | 'red' | 'stone' }> = {
  PENDING: { label: '等連長核准', tone: 'amber' },
  APPROVED: { label: '連長已核准', tone: 'green' },
  REJECTED: { label: '連長退回', tone: 'red' },
  WITHDRAWN: { label: '已撤回', tone: 'stone' },
};
const daysLabel = (d: number) => (d === 1 ? '僅 1 日' : `${d} 日`);
const splitName = (s: string) => { const [a, ...b] = s.split(' '); return b.length ? { rank: a, name: b.join(' ') } : { rank: '', name: s }; };

/**
 * 假參、當期值星官／值星班長：提出「禁止外散宿」→ 送連長核准才生效。
 * 送出時一併記下提出人（身分＋姓名，以公開名冊為準），連長核准頁與處分事由都看得到，用來追責任。
 */
export default function NightOutBanProposalCard({ today, me, bare = false }: {
  today: YMD; bare?: boolean;
  me: { uid: string; personId: string; label: BanProposerLabel };
}) {
  const roster = usePublicRoster(true);
  const mine = useNightOutBanProposals({ kind: 'mine', uid: me.uid });
  const myName = roster.data.find((r) => r.personId === me.personId)?.personDisplayName ?? '';
  const [days, setDays] = useState<number>(7);
  const [start, setStart] = useState<YMD>(today);
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);

  const pendingIds = new Set(mine.list.filter((p) => p.status === 'PENDING').map((p) => p.personId));
  const active = useMemo(() => roster.data
    .filter((r) => r.employmentStatus === 'ACTIVE' && r.personId !== me.personId)
    .sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')),
  [roster.data, me.personId]);
  const shown = active.filter((r) => !q.trim() || r.personDisplayName.includes(q.trim()));

  const toggle = (pid: string) => setPicked((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const run = async (fn: () => Promise<string>, clear = false) => {
    setBusy(true); setMsg(null);
    try { setMsg({ tone: 'green', text: await fn() }); if (clear) { setPicked(new Set()); setReason(''); } }
    catch (e) { setMsg({ tone: 'red', text: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const submit = () => run(async () => {
    if (!myName) throw new Error('公開名冊找不到你的姓名，請先請假參確認名冊後再提出');
    const people = active.filter((r) => picked.has(r.personId))
      .map((r) => ({ personId: r.personId, personDisplayName: r.personDisplayName, department: r.department }));
    const n = await proposeNightOutBans(db, { people, days, startDate: start, reason, proposer: { uid: me.uid, personId: me.personId, name: myName, label: me.label } });
    return `已送出 ${n} 人禁止外散宿（${daysLabel(days)}），等連長核准後才生效`;
  }, true);

  return (
    <Card className={bare ? '!p-0 !shadow-none !ring-0' : ''} title={bare ? undefined : <span className="flex items-center gap-1.5"><ShieldBan size={18} />提出禁止外散宿（送連長核准）</span>}
      right={bare ? undefined : <Badge tone="blue">{me.label} {myName || '—'}</Badge>}>
      <p className="mb-2 text-xs text-stone-600">
        選人、選天數、寫事由後送出，<b>連長核准後才生效</b>。申請單會記下<b>你的身分與姓名</b>，連長與本人都看得到是誰提出的。
      </p>
      <div className="grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="禁止天數">
        {BAN_PROPOSAL_DAYS.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={days === d} onClick={() => setDays(d)} data-testid={`ban-propose-days-${d}`}
            className={`min-h-[48px] rounded-xl text-sm font-black ring-2 ${days === d ? 'bg-red-700 text-white ring-red-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
            {daysLabel(d)}
          </button>
        ))}
      </div>
      <div className="mt-2">
        <Segmented<YMD> ariaLabel="開始日" value={start} onChange={setStart}
          options={[{ value: today, label: `今天起 ${today.slice(5)}` }, { value: addDaysYmd(today, 1), label: `明天起 ${addDaysYmd(today, 1).slice(5)}` }]} />
      </div>

      <label className="relative mt-3 block">
        <Search size={15} className="pointer-events-none absolute left-3 top-3.5 text-stone-400" />
        <Input aria-label="禁止外散宿搜尋" className="pl-8" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋姓名" />
      </label>
      <div className="mt-2 text-xs font-bold text-stone-600">已選 {picked.size} 人（標「已送」＝你已送出、等連長核准）</div>
      <div className="mt-1.5">
        {roster.loading ? <Empty>讀取名冊中…</Empty> : shown.length === 0 ? <Empty>沒有可選的人</Empty> : (
          <PersonTileGrid testId="ban-propose-picklist" testIdPrefix="ban-propose-person-" ariaPrefix="提出禁止外散宿" checkedIds={picked} onToggle={toggle}
            tiles={shown.map((r) => ({ id: r.personId, dept: r.department, ...splitName(r.personDisplayName),
              tag: pendingIds.has(r.personId) ? '已送' : undefined, disabled: pendingIds.has(r.personId) }))} />
        )}
      </div>
      <div className="mt-2">
        <Field label="事由（必填，連長與本人看得到）">
          <Input aria-label="禁止外散宿事由" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="例：內務複檢未過，留營整改" />
        </Field>
      </div>
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Button variant="danger" className="mt-2 w-full" data-testid="propose-ban" disabled={busy || picked.size === 0 || reason.trim().length < 2} onClick={submit}>
        送出 {picked.size} 人禁止外散宿（{daysLabel(days)}）給連長核准
      </Button>

      {mine.list.length > 0 && (
        <div className="mt-4 space-y-1.5" data-testid="my-ban-proposals">
          <div className="text-sm font-black text-stone-800">我提出的</div>
          {mine.list.slice(0, 30).map((p) => (
            <div key={p.id} className="flex items-start justify-between gap-2 rounded-xl bg-stone-50 p-2.5 text-xs ring-1 ring-stone-200">
              <div className="min-w-0">
                <div className="font-black text-stone-900">{p.personDisplayName}・{daysLabel(p.days)}（{p.startDate.slice(5).replace('-', '/')} 起）</div>
                <div className="text-stone-600">事由：{p.reason}</div>
                {p.status === 'REJECTED' && p.decisionNote && <div className="font-bold text-red-700">退回原因：{p.decisionNote}</div>}
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1">
                <Badge tone={STATUS[p.status].tone}>{STATUS[p.status].label}</Badge>
                {p.status === 'PENDING' && (
                  <button type="button" disabled={busy} className="min-h-[32px] rounded-lg bg-white px-2 font-bold text-stone-700 ring-1 ring-stone-300"
                    onClick={() => run(async () => { await withdrawNightOutBan(db, p); return `已撤回 ${p.personDisplayName} 的申請`; })}>撤回</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
