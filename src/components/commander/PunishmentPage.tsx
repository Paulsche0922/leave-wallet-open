import { useState } from 'react';
import { Gavel } from 'lucide-react';
import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { useAllPunishments, usePersonnelList, personName } from '../../hooks/useLedger';
import { issuePunishment, liftPunishment } from '../../services/punishmentService';
import { PUNISHMENT_LABELS, PUNISHMENT_QUICK_DAYS } from '../../constants/leaveTypes';
import { todayTaipei } from '../../utils/taipeiTime';
import type { Punishment, PunishmentType } from '../../types/models';
import { Button, Card, Field, Input, Notice, Segmented, Sheet, TextArea } from '../ui';
import PersonTileGrid from '../people/PersonTileGrid';
import PunishmentList from '../wallet/PunishmentList';

/** 連長三級處分面板：僅連長可下達／解除（Rules 強制），其他幹部只能檢視 */
export default function PunishmentPage({ session }: PageProps) {
  const isCmd = session.account!.role === 'commander';
  const actor = { uid: session.account!.uid, role: session.account!.role };
  const list = usePersonnelList(true);
  const all = useAllPunishments(true);
  const [personId, setPersonId] = useState('');
  const [type, setType] = useState<PunishmentType>('CONFINEMENT');
  const [days, setDays] = useState(7);
  const [count, setCount] = useState(1);
  const [startDate, setStartDate] = useState(todayTaipei());
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState<{ tone: 'green' | 'red'; text: string } | null>(null);
  const [lifting, setLifting] = useState<Punishment | null>(null);
  const [liftReason, setLiftReason] = useState('');
  const nameOf = (pid: string) => personName(list.data.find((p) => p.personId === pid));
  const active = list.data.filter((p) => p.employmentStatus === 'ACTIVE');
  const activeOf = (pid: string) => all.data.filter((x) => x.personId === pid && x.status === 'ACTIVE');

  const issue = async () => {
    setMsg(null);
    try {
      await issuePunishment(db, actor, { personId, type, startDate, days: type === 'CANCEL_EARLY_LEAVE' ? null : days, count: type === 'CANCEL_EARLY_LEAVE' ? count : null, reason });
      setMsg({ tone: 'green', text: `已對 ${nameOf(personId)} 下達 ${PUNISHMENT_LABELS[type].label}` });
      setReason('');
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    }
  };
  const lift = async () => {
    if (!lifting) return;
    try {
      await liftPunishment(db, actor, lifting, liftReason);
      setMsg({ tone: 'green', text: '已解除處分' });
      setLifting(null); setLiftReason('');
    } catch (e) {
      setMsg({ tone: 'red', text: (e as Error).message });
    }
  };

  return (
    <>
      {!isCmd && <Notice tone="stone">三級處分只有連長能下達或解除；您目前為檢視權限。</Notice>}
      {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
      <Card title={<span className="flex items-center gap-1.5"><Gavel size={18} />全連處分管制（點姓名設定）</span>}>
        <p className="mb-2 text-xs text-stone-600">格子下方 🔴禁足／🟠取消提早假／🟡禁止外散宿 ＝ 目前管制中。{isCmd ? '點姓名可下達或解除處分。' : '點姓名可看該員處分。'}</p>
        <PersonTileGrid single testId="punish-grid" testIdPrefix="punish-person-" ariaPrefix="處分設定" checkedIds={new Set<string>()}
          onToggle={(id) => { setPersonId(id); setMsg(null); }}
          tiles={active.map((p) => {
            const pr = p.approvedProfile ?? p.submittedProfile;
            const on = activeOf(p.personId);
            const tag = on.length === 0 ? undefined : on.length === 1 ? `${PUNISHMENT_LABELS[on[0].type].icon}${PUNISHMENT_LABELS[on[0].type].label.replace('禁止外散宿', '禁外散')}` : on.map((x) => PUNISHMENT_LABELS[x.type].icon).join('');
            return { id: p.personId, dept: pr.department, rank: pr.rank, name: pr.name, tag };
          })} />
      </Card>
      <PunishmentList
        punishments={all.data.map((p) => ({ ...p, reason: `${nameOf(p.personId)}｜${p.reason}` }))}
        actions={isCmd ? (p) => p.status === 'ACTIVE' && <Button variant="secondary" className="mt-2" onClick={() => setLifting(all.data.find((x) => x.id === p.id)!)}>解除</Button> : undefined}
      />
      <Sheet open={personId !== '' && lifting === null} title={personId ? `處分設定：${nameOf(personId)}` : ''} onClose={() => setPersonId('')}>
        <div className="space-y-3" data-testid="punish-sheet">
          <div>
            <div className="mb-1.5 text-sm font-black">目前管制中</div>
            {activeOf(personId).length === 0 ? <p className="rounded-xl bg-emerald-50 p-3 text-sm font-bold text-emerald-800 ring-1 ring-emerald-200">✓ 沒有處分</p> : (
              <ul className="space-y-1.5">
                {activeOf(personId).map((x) => (
                  <li key={x.id} className="flex items-center justify-between gap-2 rounded-xl bg-red-50 p-2.5 text-sm ring-1 ring-red-200">
                    <span><b>{PUNISHMENT_LABELS[x.type].icon} {PUNISHMENT_LABELS[x.type].label}</b>
                      <span className="block text-xs text-stone-600">{x.type === 'CANCEL_EARLY_LEAVE' ? `剩 ${x.remainingCount ?? 0} 次` : `${x.startDate}～${x.endDate ?? ''}（${x.days ?? ''} 日）`}｜{x.reason}</span></span>
                    {isCmd && <Button variant="secondary" onClick={() => setLifting(x)}>解除</Button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          {isCmd && (
            <div className="space-y-3 border-t border-stone-200 pt-3">
              <div className="text-sm font-black">下達新處分</div>
            <Segmented ariaLabel="處分類別" value={type} onChange={setType}
              options={(Object.keys(PUNISHMENT_LABELS) as PunishmentType[]).map((t) => ({ value: t, label: `${PUNISHMENT_LABELS[t].icon} ${PUNISHMENT_LABELS[t].label}` }))} />
            {type === 'CANCEL_EARLY_LEAVE' ? (
              <Field label="次數" hint="整日假改首日 08:00 放假（週五晚、週六早點名在營）"><Input type="number" min={1} max={52} value={count} onChange={(e) => setCount(Number(e.target.value))} /></Field>
            ) : (
              <Field label="天數" hint={type === 'CONFINEMENT' ? '強制留守不補假，不可用任何假別抵銷' : '區間內凍結免費外散宿'}>
                <div className="flex flex-wrap gap-1.5">
                  {PUNISHMENT_QUICK_DAYS.map((d) => (
                    <button key={d} type="button" onClick={() => setDays(d)} className={`tap rounded-xl px-3 text-sm font-bold ring-1 ${days === d ? 'bg-brand-700 text-white ring-brand-700' : 'bg-white ring-stone-300'}`}>{d} 日</button>
                  ))}
                  <Input aria-label="自訂天數" type="number" min={1} max={360} className="w-24" value={days} onChange={(e) => setDays(Number(e.target.value))} />
                </div>
              </Field>
            )}
            <Field label="起始日"><Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} /></Field>
            <Field label="事由（必填）"><TextArea rows={2} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button variant="danger" className="w-full" disabled={!personId || !reason.trim()} onClick={issue}>對 {nameOf(personId)} 下達處分</Button>
            </div>
          )}
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
        </div>
      </Sheet>
      <Sheet open={lifting !== null} title="解除處分" onClose={() => setLifting(null)}>
        <Field label="解除事由（必填）"><TextArea rows={3} value={liftReason} onChange={(e) => setLiftReason(e.target.value)} /></Field>
        <Button className="mt-3 w-full" onClick={lift}>確認解除</Button>
      </Sheet>
    </>
  );
}
