import { useState } from 'react';
import TestOrderDelete from './TestOrderDelete';
import { Ban, PenLine, Trash2, Undo2 } from 'lucide-react';
import { db } from '../../config/firebase';
import type { WeeklyScheduleEntry } from '../../types/models';
import type { LeaveRequest } from '../../types/phase3Models';
import { rejectWeeklySchedule, scheduleSyncId } from '../../services/leaveApprovalService';
import { leaveRequestSyncId, rejectLeaveRequest } from '../../services/leaveRequestService';
import {
  returnScheduleToHr, voidLeaveRequest, voidSchedule, type OverrideCtx,
} from '../../services/commanderOverrideService';
import { Button, Field, TextArea } from '../ui';

export type RejectTarget = { kind: 'S'; s: WeeklyScheduleEntry } | { kind: 'R'; r: LeaveRequest };
export type Way = 'USER' | 'VOID' | 'HR';

export const WAYS: Record<Way, { icon: typeof Ban; title: string; desc: string; ok: string; tone: string; placeholder: string }> = {
  USER: {
    icon: PenLine, title: '退回使用者重填假別', tone: 'ring-amber-300 bg-amber-50 text-amber-950',
    desc: '假別填錯：退回本人修改後重送。休假日期不變。',
    ok: '已退回使用者重填，他會看到理由', placeholder: '例：補假餘額不足，請改用慰假',
  },
  VOID: {
    icon: Ban, title: '整張作廢（天數錯誤）', tone: 'ring-red-300 bg-red-50 text-red-950',
    desc: '保留作廢紀錄，並告知事由。已扣的假退回存摺，使用者不能重送，要重排得另開新單。',
    ok: '已整張作廢：扣假已退回，使用者會看到事由', placeholder: '例：天數報錯，本週只核 2 日，請重新申請',
  },
  HR: {
    icon: Undo2, title: '退回假參重排', tone: 'ring-sky-300 bg-sky-50 text-sky-950',
    desc: '假參排錯：整張退回假參的草稿，假參修正後再呈報。退回期間使用者看不到這張單；已核定的會先收回扣假。',
    ok: '已退回假參重排，假參會在「呈報」看到退回原因', placeholder: '例：日期排錯，應為 1/8–1/10',
  },
};

/**
 * 踢退依「誰發起、卡在哪一關」決定退去哪裡，不出現多餘選項：
 * - 使用者自己送的請假單 → 退回使用者（連長另可整張作廢）
 * - 假參排的週表（還沒有使用者回報的假別，或假別是假參代填）→ 只有連長，退回假參重排
 * - 假參排的週表、連長核定日期後使用者回報了假別 → 假參與連長都可退回使用者重填
 */
export function availableWays(t: RejectTarget, isCmd: boolean): Way[] {
  if (t.kind === 'R') return isCmd ? ['USER', 'VOID'] : ['USER'];
  const s = t.s;
  const userReported = s.mode === 'LEAVE' && s.nonRegularDays > 0 && s.allocations.length > 0 && !s.proxyFilledByUid;
  if (userReported) return ['USER'];
  return isCmd ? ['HR'] : [];
}

/** 踢退按鈕文字（沒有可用方式回傳 null，按鈕不顯示） */
export function rejectButtonLabel(t: RejectTarget, isCmd: boolean): string | null {
  const w = availableWays(t, isCmd);
  if (w.length === 0) return null;
  if (w.length > 1) return '踢退（退回使用者／整張作廢）';
  return w[0] === 'HR' ? '退回假參重排' : '退回使用者重填';
}

export default function RejectChooser({ target, isCmd, ctx, onDone, onCancel }: {
  target: RejectTarget;
  isCmd: boolean;
  ctx: OverrideCtx;
  onDone: (text: string) => void;
  onCancel?: () => void;
}) {
  const ways = availableWays(target, isCmd);
  const [way, setWay] = useState<Way>(ways[0]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [deleting, setDeleting] = useState(false);
  const status = target.kind === 'S' ? target.s.status : target.r.status;
  const inactive = status === 'DRAFT' || status === 'CANCELLED' || status === 'REJECTED_BY_HR';
  if (inactive || deleting) return isCmd
    ? <TestOrderDelete target={target} onDone={onDone} onCancel={inactive ? onCancel : () => setDeleting(false)} />
    : null;

  const submit = async () => {
    setBusy(true); setErr(null);
    try {
      if (target.kind === 'S') {
        const s = target.s;
        if (way === 'VOID') await voidSchedule(db, ctx, s, reason);
        else if (way === 'HR') await returnScheduleToHr(db, ctx, s, reason);
        else await rejectWeeklySchedule(db, {
          entry: s, reason, actorUid: ctx.actorUid, person: ctx.person,
          existingRecords: ctx.existingRecords, existingSync: ctx.syncFor(scheduleSyncId(s.id)),
        });
      } else {
        const r = target.r;
        if (way === 'VOID') await voidLeaveRequest(db, ctx, r, reason);
        else await rejectLeaveRequest(db, {
          req: r, reason, actorUid: ctx.actorUid, person: ctx.person,
          existingRecords: ctx.existingRecords, existingSync: ctx.syncFor(leaveRequestSyncId(r.id)),
        });
      }
      onDone(WAYS[way].ok);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5" data-testid="reject-chooser">
      <div className="grid grid-cols-1 gap-1.5" role="radiogroup" aria-label="踢退方式">
        {ways.map((w) => {
          const m = WAYS[w];
          const Icon = m.icon;
          const on = w === way;
          return (
            <button key={w} type="button" role="radio" aria-checked={on} data-testid={`reject-way-${w}`}
              onClick={() => setWay(w)}
              className={`flex min-h-[56px] items-start gap-2 rounded-xl p-2.5 text-left ring-2 ${on ? m.tone : 'bg-white text-stone-800 ring-stone-200'}`}>
              <Icon size={20} className="mt-0.5 shrink-0" />
              <span>
                <span className="block text-sm font-black">{m.title}</span>
                <span className="block text-xs leading-snug opacity-80">{m.desc}</span>
              </span>
            </button>
          );
        })}
      </div>
      {isCmd && <button type="button" disabled={busy} onClick={() => setDeleting(true)}
        className="flex min-h-12 w-full items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-left text-sm font-bold text-red-800">
        <Trash2 size={18} />永久刪除測試單（不可復原）
      </button>}
      <Field label={way === 'HR' ? '退回原因（假參會看到）' : '事由（使用者會看到，必填）'}>
        <TextArea aria-label="踢退事由" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={WAYS[way].placeholder} />
      </Field>
      {err && <div className="text-xs font-bold text-red-700">{err}</div>}
      <div className={`grid gap-2 ${onCancel ? 'grid-cols-2' : 'grid-cols-1'}`}>
        {onCancel && <Button variant="secondary" onClick={onCancel}>取消</Button>}
        <Button variant="danger" data-testid="confirm-reject" disabled={busy || reason.trim().length < 2} onClick={submit}>
          確定{WAYS[way].title.replace(/（.*）/, '')}
        </Button>
      </div>
    </div>
  );
}
