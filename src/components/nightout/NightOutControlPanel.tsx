import { useState, type ReactNode } from 'react';
import { Moon, ShieldAlert, ShieldBan, UserCheck } from 'lucide-react';
import type { AccountRole, PublicRosterEntry, YMD } from '../../types/models';
import type { BanProposerLabel } from '../../services/nightOutBanProposalService';
import type { DutyNightOutBan, DutyNightOutSetterLabel } from '../../utils/nightOutEligibilityEngine';
import DutyNightOutBanSection from '../duty/DutyNightOutBanSection';
import { Card, Notice } from '../ui';
import NightOutBanProposalCard from './NightOutBanProposalCard';
import NightOutBanReviewCard from './NightOutBanReviewCard';
import NightOutDirectiveCard from './NightOutDirectiveCard';
import NightOutDirectiveReviewCard from './NightOutDirectiveReviewCard';

type Mode = 'duty' | 'directive' | 'ban';

const MODES: { id: Mode; icon: ReactNode; title: string; sub: string }[] = [
  { id: 'duty', icon: <ShieldAlert size={22} />, title: '今晚勤務禁止', sub: '衛哨、值班不能外散宿' },
  { id: 'directive', icon: <UserCheck size={22} />, title: '只能外散', sub: '不能外宿（可選多天）' },
  { id: 'ban', icon: <ShieldBan size={22} />, title: '多日禁止（處分）', sub: '7～360 日，連長核准' },
];

export interface NightOutControlPanelProps {
  date: YMD;
  actor: { uid: string; role: AccountRole };
  myPersonId: string;
  /** 可設定當日勤務禁止／只能外散的身分（連長、假參、當期值星）；null = 不顯示管制面板 */
  setterLabel: DutyNightOutSetterLabel | null;
  setterName: string;
  /** 多日禁止（處分）提出人身分：假參、當期值星；連長為 null（連長直接在處分頁下達） */
  banLabel: BanProposerLabel | null;
  bans: readonly DutyNightOutBan[];
  inCampCandidates: readonly { person: PublicRosterEntry; stayReason: string | null }[];
  /** 頁首的今晚名單呈報／核定狀態 */
  top?: ReactNode;
}

/**
 * 外散宿管制（單一面板，值星看板與外散外宿頁共用）：
 * ① 選管制方式（今晚勤務禁止／只能外散／多日禁止處分）→ ② 選事由與日期 → ③ 依排組點人 → ④ 呈連長核定（連長直接生效）。
 */
export default function NightOutControlPanel({
  date, actor, myPersonId, setterLabel, setterName, banLabel, bans, inCampCandidates, top,
}: NightOutControlPanelProps) {
  const [mode, setMode] = useState<Mode>('duty');
  if (!setterLabel) return null;
  const isCmd = setterLabel === '連長';

  return (
    <Card
      title={<span className="flex items-center gap-1.5"><Moon size={18} className="text-brand-700" />外散宿管制</span>}
      right={<span className="text-xs font-bold text-stone-500">{isCmd ? '連長操作直接生效' : '送出後呈連長核定'}</span>}
    >
      <div className="space-y-3" data-testid="nightout-control-panel">
        {top}
        <div className="text-sm font-black text-stone-800">① 選管制方式</div>
        <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="外散宿管制方式">
          {MODES.map((m) => {
            const on = mode === m.id;
            return (
              <button key={m.id} type="button" role="tab" aria-selected={on} data-testid={`nightout-mode-${m.id}`}
                onClick={() => setMode(m.id)}
                className={`flex min-h-[88px] flex-col items-center justify-center gap-1 rounded-2xl px-1.5 py-2 text-center ring-2 transition ${
                  on ? 'bg-brand-700 text-white ring-brand-800' : 'bg-white text-stone-800 ring-stone-200'}`}>
                {m.icon}
                <span className="text-sm font-black leading-tight">{m.title}</span>
                <span className={`text-[11px] font-semibold leading-tight ${on ? 'text-white/85' : 'text-stone-500'}`}>{m.sub}</span>
              </button>
            );
          })}
        </div>

        {mode === 'duty' && (
          <DutyNightOutBanSection focusDate={date} bans={bans} inCampCandidates={inCampCandidates}
            canManage setterLabel={setterLabel} setterName={setterName} actorUid={actor.uid} />
        )}
        {mode === 'directive' && (
          <NightOutDirectiveCard today={date} actor={actor} setterLabel={setterLabel} myPersonId={myPersonId} bare />
        )}
        {mode === 'ban' && (banLabel
          ? <NightOutBanProposalCard today={date} me={{ uid: actor.uid, personId: myPersonId, label: banLabel }} bare />
          : isCmd
            ? <Notice tone="blue" title="連長直接下達多日禁止">請到「連長設定 → 三級處分 → 禁止外散宿」直接下達（7／30／90／180／360 日）；假參與值星送來的申請會出現在下方「外散宿待核定」。</Notice>
            : <Notice tone="stone">只有假參與當期值星可以提出多日禁止申請。</Notice>)}
      </div>
    </Card>
  );
}

/** 連長（可核定）／假參（唯讀）：只能外散與多日禁止的待核定申請，合併成一區；沒有待辦時整區隱藏 */
export function NightOutPendingPanel({ today, actorUid, isCmd }: { today: YMD; actorUid: string; isCmd: boolean }) {
  return (
    <section className="nightout-pending space-y-2" data-testid="nightout-pending-panel">
      <h3 className="px-1 text-sm font-black text-amber-900">⏳ 外散宿待核定{isCmd ? '' : '（唯讀，等連長核定）'}</h3>
      <NightOutDirectiveReviewCard today={today} actorUid={actorUid} readOnly={!isCmd} />
      <NightOutBanReviewCard today={today} actorUid={actorUid} readOnly={!isCmd} hideWhenEmpty />
    </section>
  );
}
