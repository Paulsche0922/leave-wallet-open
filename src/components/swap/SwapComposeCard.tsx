import { useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ArrowLeftRight, ArrowRight } from 'lucide-react';
import { db } from '../../config/firebase';
import { createSwapRequest } from '../../services/swapService';
import type { Personnel, PublicCalendarEntry, PublicRosterEntry, Punishment } from '../../types/models';
import { buildAndValidateSwapDraft, slotFromPublicCalendar, type ScheduleLikeSlot } from '../../utils/swapEngine';
import { buildCoverDraft, COVER_TARGET_ID, coverBusyEntry, swapWeekendWarnings } from '../../utils/swapCoverEngine';
import { todayTaipei } from '../../utils/taipeiTime';
import PersonTileGrid from '../people/PersonTileGrid';
import { Card, Empty, TextArea } from '../ui';
import LeaveWizard, { type LeaveWizardStep } from '../calendar/LeaveWizard';
import { TradeSides } from './TradeCard';
import { formatPatchPreview } from './swapFormat';

type Mode = 'COVER' | 'SWAP';

const md = (d: string | null) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '');
export const slotText = (s: ScheduleLikeSlot) => (s.mode === 'STAYBEHIND'
  ? `留守 ${s.staybehindDates.map(md).join('、') || `${md(s.weekStart)} 那週`}`
  : `休假 ${s.scheduledDays} 日（${md(s.leaveStartDate)}～${md(s.leaveEndDate)}）`);

function Tile({ on, onClick, icon, title, desc, testId, disabled }: {
  on: boolean; onClick: () => void; icon: ReactNode; title: string; desc: string; testId: string; disabled?: boolean;
}) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} onClick={onClick} data-testid={testId}
      className={`flex min-h-[76px] flex-col justify-between rounded-2xl p-3 text-left ring-2 transition disabled:opacity-40 ${on ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-900 ring-stone-200 active:bg-stone-100'}`}>
      {icon}
      <span>
        <span className="block text-sm font-black leading-tight">{title}</span>
        <span className={`block text-[11px] font-semibold ${on ? 'text-brand-100' : 'text-stone-500'}`}>{desc}</span>
      </span>
    </button>
  );
}

/**
 * 發起換班／代班（彈窗式步驟引導）：① 我的梯次與換法 ② 選同袍（點了自動下一步）③ 對方梯次（互換才有）④ 事由＋交易內容 → 送出。
 * 送出＝我已確認；對方確認後任一方送連長核定。
 */
export default function SwapComposeCard({ me, uid, punishments, published, roster, run, busy, onClose }: {
  me: Personnel;
  uid: string;
  punishments: readonly Punishment[];
  published: readonly PublicCalendarEntry[];
  roster: readonly PublicRosterEntry[];
  run: (fn: () => Promise<string>) => void;
  busy: boolean;
  onClose: () => void;
}) {
  const [myEntryId, setMyEntryId] = useState('');
  const [modePick, setModePick] = useState<Mode>('COVER');
  const [peerId, setPeerId] = useState('');
  const [peerEntryId, setPeerEntryId] = useState('');
  const [reason, setReason] = useState('');
  const [adv, setAdv] = useState('');

  const mySlots = useMemo(() => published.filter((c) => c.personId === me.personId).map(slotFromPublicCalendar), [published, me.personId]);
  const mine = mySlots.find((s) => s.id === myEntryId) ?? mySlots[0] ?? null;
  const mode: Mode = mine?.mode === 'STAYBEHIND' ? modePick : 'SWAP';
  const peers = useMemo(() => roster.filter((p) => p.employmentStatus === 'ACTIVE' && p.personId !== me.personId), [roster, me.personId]);
  const peer = peers.find((p) => p.personId === peerId) ?? null;
  const peerSlots = useMemo(() => published.filter((c) => c.personId === peerId).map(slotFromPublicCalendar), [published, peerId]);
  const theirs = peerSlots.find((s) => s.id === peerEntryId) ?? null;

  const countByPerson = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of published) m.set(c.personId, (m.get(c.personId) ?? 0) + 1);
    return m;
  }, [published]);
  const tiles = useMemo(() => peers.map((p) => {
    const [rank, ...rest] = p.personDisplayName.split(' ');
    const base = { id: p.personId, dept: p.department, rank: rest.length ? rank : '', name: rest.length ? rest.join(' ') : rank };
    if (mode === 'COVER') {
      const hit = mine ? coverBusyEntry(p.personId, mine.staybehindDates, published) : null;
      return { ...base, tag: hit ? (hit.mode === 'STAYBEHIND' ? '也在留守' : '已排休') : '可代班', disabled: !!hit };
    }
    const n = countByPerson.get(p.personId) ?? 0;
    return { ...base, tag: n ? `${n} 梯可換` : '無排表', disabled: n === 0 };
  }), [peers, mode, mine, published, countByPerson]);

  const draft = useMemo(() => {
    if (!mine || !peer) return null;
    if (mode === 'COVER') {
      return buildCoverDraft({ requesterSlot: mine, target: peer, requesterPerson: me, requesterPunishments: punishments, publishedEntries: published, reason, today: todayTaipei() });
    }
    if (!theirs) return null;
    const d = buildAndValidateSwapDraft({
      requesterSlot: mine, targetSlot: theirs, requesterPerson: me, targetPerson: null, requesterPunishments: punishments,
      targetPunishments: [], otherPublishedEntries: published, publicRoster: roster, reason,
    });
    return { ...d, manningWarning: swapWeekendWarnings(d, mine, theirs, published) };
  }, [mine, peer, theirs, mode, me, punishments, published, roster, reason]);

  const resetPeer = () => { setPeerId(''); setPeerEntryId(''); };
  const send = () => run(async () => {
    if (!draft || !mine || !peer) return '';
    await createSwapRequest(db, {
      requesterPersonId: me.personId, requesterDisplayName: mine.personDisplayName, requesterDepartment: mine.department,
      requesterScheduleId: mine.id, requesterBeforeSummary: draft.requesterBeforeSummary, requesterAfterPatch: draft.requesterAfterPatch,
      targetPersonId: peer.personId, targetDisplayName: peer.personDisplayName, targetDepartment: peer.department,
      targetScheduleId: mode === 'COVER' ? COVER_TARGET_ID : theirs!.id,
      targetBeforeSummary: draft.targetBeforeSummary, targetAfterPatch: draft.targetAfterPatch,
      reason: reason.trim(), manningWarning: draft.manningWarning,
    }, uid);
    return `已送出給 ${peer.personDisplayName}（你已確認）。等他按「確認」後，你們任一方都能按「送連長核定」`;
  });

  const closeBtn = (
    <button type="button" onClick={onClose} aria-label="關閉" className="tap grid h-10 w-10 place-items-center rounded-full bg-stone-100 text-stone-600"><X size={18} /></button>
  );
  if (mySlots.length === 0) {
    return <Card title="發起換班" right={closeBtn}><Empty>你目前沒有已核定的排休或留守可以換。</Empty></Card>;
  }

  const blockers: string[] = [];
  if (!peer) blockers.push('選一位同袍');
  else if (mode === 'SWAP' && !theirs) blockers.push('選對方要對調的梯次');
  if (reason.trim().length < 2) blockers.push('寫事由（至少 2 字）');
  if (draft && draft.errors.length) blockers.push(...draft.errors);
  const swapSteps = mode === 'SWAP';
  const lastIdx = swapSteps ? 3 : 2;
  const blockerStep = (t: string) => (t === '選一位同袍' ? 1 : t === '選對方要對調的梯次' ? 2 : lastIdx);

  const steps: LeaveWizardStep[] = [
    { key: 'mine', label: '我的梯次', title: '選我要換的梯次、怎麼換', content: (
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2" data-testid="swap-my-slots">
          {mySlots.map((s) => (
            <Tile key={s.id} on={mine?.id === s.id} testId={`swap-my-slot-${s.id}`} onClick={() => { setMyEntryId(s.id); resetPeer(); }}
              icon={<span className="text-[11px] font-bold opacity-70">{md(s.weekStart)} 那週</span>} title={slotText(s)}
              desc={s.mode === 'STAYBEHIND' ? '可請人代班或互換' : '可跟同袍互換'} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Tile on={mode === 'COVER'} disabled={mine?.mode !== 'STAYBEHIND'} testId="swap-mode-cover" onClick={() => { setModePick('COVER'); resetPeer(); }}
            icon={<ArrowRight size={22} />} title="請人代我留守" desc="單向：對方替我留守，我放假" />
          <Tile on={mode === 'SWAP'} testId="swap-mode-swap" onClick={() => { setModePick('SWAP'); resetPeer(); }}
            icon={<ArrowLeftRight size={22} />} title="跟同袍互換" desc="雙向：兩人的梯次對調" />
        </div>
      </div>
    ) },
    { key: 'peer', label: '選同袍', title: mode === 'COVER' ? '點一位那幾天沒排休也沒留守的同袍' : '點一位要互換的同袍', content: (
      <PersonTileGrid single testId="swap-peer-grid" testIdPrefix="swap-peer-" ariaPrefix="選擇換班同袍" checkedIds={new Set(peerId ? [peerId] : [])}
        onToggle={(id) => { setPeerId(id); setPeerEntryId(''); setAdv(`${id}:${Date.now()}`); }} tiles={tiles} />
    ) },
    ...(swapSteps ? [{ key: 'theirs', label: '對方梯次', title: `選 ${peer?.personDisplayName ?? '對方'} 要對調的梯次`, content: (
      peerSlots.length === 0 ? <Empty>先回上一步選同袍</Empty> : (
        <div className="grid grid-cols-2 gap-2" data-testid="swap-peer-slots">
          {peerSlots.map((s) => (
            <Tile key={s.id} on={theirs?.id === s.id} testId={`swap-peer-slot-${s.id}`} onClick={() => { setPeerEntryId(s.id); setAdv(`${s.id}:${Date.now()}`); }}
              icon={<span className="text-[11px] font-bold opacity-70">{md(s.weekStart)} 那週</span>} title={slotText(s)} desc="點選對調" />
          ))}
        </div>
      )
    ) }] : []),
    { key: 'confirm', label: '確認送出', title: '寫事由、看交易內容', content: (
      <div className="space-y-3">
        <TextArea aria-label="換班換假事由" rows={2} value={reason} onChange={(e) => setReason(e.target.value)}
          placeholder={mode === 'COVER' ? '例：家中有事，請同袍代我本週留守' : '例：家中有事，與同袍對調本週留守與休假'} />
        {draft && peer && mine ? (
          <div className="space-y-1.5" data-testid="swap-preview-box">
            <div className="text-xs font-bold text-stone-600">連長核定後會變成（放收假時間依各自居住地計算）：</div>
            <TradeSides cover={mode === 'COVER'}
              a={{ name: `${mine.personDisplayName}（我）`, before: draft.requesterBeforeSummary, after: formatPatchPreview(draft.requesterAfterPatch) }}
              b={{ name: peer.personDisplayName, before: mode === 'COVER' ? '那幾天沒排' : draft.targetBeforeSummary, after: formatPatchPreview(draft.targetAfterPatch) }} />
            {draft.manningWarning && <div className="text-xs font-bold text-amber-800" data-testid="swap-warning">{draft.manningWarning}</div>}
          </div>
        ) : <Empty>先選好同袍{swapSteps ? '和對方梯次' : ''}</Empty>}
      </div>
    ) },
  ];

  return (
    <Card title={mode === 'COVER' ? '發起代班' : '發起互換'} right={closeBtn}>
      <LeaveWizard steps={steps} resetKey="swap" testId="swap-wizard" blockers={blockers} blockerStep={blockerStep}
        busy={busy} canSubmit={blockers.length === 0 && !!draft?.ok} onSubmit={send} advanceSignal={adv}
        submitLabel={mode === 'COVER' ? '送出代班邀請（我已確認）' : '送出互換邀請（我已確認）'} />
    </Card>
  );
}
