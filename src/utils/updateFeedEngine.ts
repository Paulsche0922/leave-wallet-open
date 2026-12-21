import type { WeeklyScheduleEntry } from '../types/models';
import type { LeaveRequest, SwapRequest } from '../types/phase3Models';
import { LEAVE_TYPES } from '../constants/leaveTypes';

export type UpdateTone = 'green' | 'red' | 'amber' | 'blue';
export interface UpdateItem { id: string; tone: UpdateTone; title: string; detail: string; atMs: number }

type Stamped = { updatedAt?: unknown; updatedBy?: string };
const ms = (x: Stamped): number => {
  const t = x.updatedAt as { toMillis?: () => number } | null | undefined;
  return t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
};
const md = (d: string | null | undefined) => (d ? d.slice(5).replace('-', '/') : '');
const range = (a?: string | null, b?: string | null) => (a && b && a !== b ? `${md(a)}～${md(b)}` : md(a ?? b));

function scheduleItem(s: WeeklyScheduleEntry): Omit<UpdateItem, 'id' | 'atMs'> | null {
  const when = s.mode === 'LEAVE' ? range(s.leaveStartDate, s.leaveEndDate) : (s.staybehindDates ?? []).map(md).join('、');
  const tag = s.batchLabel ? `（${s.batchLabel}）` : '';
  const cut = Object.keys(s.staybehindCancelledDates ?? {}).sort();
  switch (s.status) {
    case 'APPROVED':
      if (s.mode === 'STAYBEHIND') return { tone: 'blue', title: `留守已核定 ${when}`, detail: s.staybehindReason || '在營留守' };
      if (cut.length) return { tone: 'red', title: `休假被連長調整為留守 ${cut.map(md).join('、')}`, detail: `原休假 ${when}${tag}；這幾天扣的假已退回存摺` };
      return { tone: 'green', title: `休假已核定 ${when}${tag}`, detail: '憑證卡已發送，可查看放收假鐘點' };
    case 'REJECTED_BY_HR':
      if (s.voidedByCommander) return { tone: 'red', title: `${s.mode === 'LEAVE' ? '休假' : '留守'}被連長作廢 ${when}${tag}`, detail: `原因：${s.rejectionReason || '（未填）'}；扣的假已退回存摺` };
      return { tone: 'red', title: `被剔退 ${when}${tag}`, detail: `理由：${s.rejectionReason || '（未填）'}；請到行事曆修改後重送` };
    case 'PENDING_COMMANDER':
      return { tone: 'amber', title: `初審通過 ${when}${tag}`, detail: '已送連長複審' };
    case 'AWAITING_REPORT':
      return { tone: 'amber', title: `假參已幫你排休 ${when}${tag}`, detail: '請到行事曆回報假別' };
    default:
      return null;
  }
}

function requestItem(r: LeaveRequest): Omit<UpdateItem, 'id' | 'atMs'> | null {
  const what = `${LEAVE_TYPES[r.leaveType]?.label ?? '請假'} ${range(r.startDate, r.endDate)}`;
  switch (r.status) {
    case 'APPROVED': return { tone: 'green', title: `${what} 已核准`, detail: '已記入存摺' };
    case 'REJECTED_BY_HR': return { tone: 'red', title: `${what} 被剔退`, detail: `理由：${r.rejectionReason || '（未填）'}` };
    case 'CANCELLED': return { tone: 'red', title: `${what} 已取消／作廢`, detail: r.rejectionReason ? `原因：${r.rejectionReason}；扣的假已退回存摺` : '此申請已被取消' };
    case 'PENDING_COMMANDER': return { tone: 'amber', title: `${what} 初審通過`, detail: '已送連長複審' };
    case 'AWAITING_BATTALION': return { tone: 'amber', title: `${what} 呈營長批示中`, detail: '連續離營 7 日以上，需營長批示' };
    default: return null;
  }
}

function swapItem(w: SwapRequest, personId: string): Omit<UpdateItem, 'id' | 'atMs'> | null {
  const other = w.requesterPersonId === personId ? w.targetDisplayName : w.requesterDisplayName;
  switch (w.status) {
    case 'AWAITING_COUNTERPARTY': return w.targetPersonId === personId ? { tone: 'amber', title: `${other} 邀你換班`, detail: '請到行事曆的換班頁同意或拒絕' } : null;
    case 'DECLINED_BY_COUNTERPARTY': return { tone: 'red', title: `換班被 ${other} 拒絕`, detail: '' };
    case 'APPROVED': return { tone: 'green', title: `與 ${other} 換班已核准`, detail: '排表已更新' };
    case 'REJECTED_BY_HR': return { tone: 'red', title: `與 ${other} 換班被剔退`, detail: `理由：${w.rejectionReason || '（未填）'}` };
    default: return null;
  }
}

/** 我的休假相關「別人動過」的新消息（核定、剔退、調整、換班回覆），依時間新到舊 */
export function buildUpdateFeed(o: {
  uid: string; personId: string; schedules: readonly WeeklyScheduleEntry[]; requests: readonly LeaveRequest[];
  swaps: readonly SwapRequest[]; sinceMs: number;
  /** 本人的不在營紀錄（假參／連長設定留停、受訓等） */
  absence?: { updatedAt?: unknown; updatedBy?: string; lastChangeNote?: string } | null;
  /** 連隊異動通知（本人只納入 DELETE 與 PERSONNEL，避免與上方休假／假單／換班項目重複） */
  activityNotices?: readonly { id: string; category: string; title: string; detail: string; updatedAt?: unknown; updatedBy?: string }[];
}): UpdateItem[] {
  const out: UpdateItem[] = [];
  const fresh = (x: Stamped) => ms(x) > o.sinceMs && x.updatedBy !== o.uid;
  for (const s of o.schedules) {
    const it = fresh(s as Stamped) ? scheduleItem(s) : null;
    if (it) out.push({ id: `s-${s.id}`, atMs: ms(s as Stamped), ...it });
  }
  for (const r of o.requests) {
    const it = fresh(r as Stamped) ? requestItem(r) : null;
    if (it) out.push({ id: `r-${r.id}`, atMs: ms(r as Stamped), ...it });
  }
  for (const w of o.swaps) {
    const it = fresh(w as Stamped) ? swapItem(w, o.personId) : null;
    if (it) out.push({ id: `w-${w.id}`, atMs: ms(w as Stamped), ...it });
  }
  const ab = o.absence;
  if (ab?.lastChangeNote && fresh(ab)) {
    out.push({ id: 'absence', atMs: ms(ab), tone: 'amber', title: '你的留停／受訓等不在營期間有更新', detail: `${ab.lastChangeNote}（會影響慰勞假天數）` });
  }
  for (const an of o.activityNotices ?? []) {
    if ((an.category === 'DELETE' || an.category === 'PERSONNEL' || an.title.includes('外散')) && fresh(an)) {
      out.push({
        id: `a-${an.id}`, atMs: ms(an),
        tone: an.category === 'DELETE' ? 'red' : an.category === 'APPROVE' ? 'green' : 'amber',
        title: an.title, detail: an.detail,
      });
    }
  }
  return out.sort((a, b) => b.atMs - a.atMs);
}
