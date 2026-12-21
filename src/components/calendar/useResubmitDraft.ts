import { useMemo, useState } from 'react';
import { db } from '../../config/firebase';
import { cancelOwnLeaveRequest } from '../../services/leaveRequestService';
import type { LeaveRequest } from '../../types/phase3Models';
import type { LeaveRequestPrefill } from './CalendarLeaveApplicationPanel';

/** 被剔退的請假單「修改後重送」：帶原內容回表單；新單送出成功後，舊的剔退單自動撤回 */
export function useResubmitDraft(actorUid: string, openForm: (r: LeaveRequest) => void, afterSubmit: (successText: string) => void) {
  const [from, setFrom] = useState<LeaveRequest | null>(null);
  const prefill = useMemo<LeaveRequestPrefill | null>(() => (from ? {
    key: `${from.id}-${from.revision}`, leaveType: from.leaveType, reason: from.reason, deputyId: from.dutyDeputyId,
    hours: from.fractionalHours, startHm: from.startAt.slice(11, 16),
  } : null), [from]);
  return {
    prefill,
    start: (r: LeaveRequest) => { setFrom(r); openForm(r); },
    onSubmitted: async (successText: string) => {
      if (from) {
        const old = from;
        setFrom(null);
        await cancelOwnLeaveRequest(db, old, actorUid).catch(() => undefined);
      }
      afterSubmit(successText);
    },
  };
}
