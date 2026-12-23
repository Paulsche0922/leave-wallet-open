import { useEffect, useMemo, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { db } from '../config/firebase';
import { C } from '../services/collections';
import type { LeaveRequest } from '../types/models';
import { buildAwayEntries } from '../utils/awayRoster';
import { useAllSchedules } from './useLedger';
import { useAllLeaveRequests } from './usePhase3Data';

/** 值星（非幹部）能讀的假單只有已核定的洽公；查詢條件要跟安全規則一致才不會整批被擋 */
function useDutyOfficialRequests(enabled: boolean): LeaveRequest[] {
  const [rows, setRows] = useState<LeaveRequest[]>([]);
  useEffect(() => {
    if (!enabled) { setRows([]); return; }
    const q = query(collection(db, C.leaveRequests), where('status', '==', 'APPROVED'), where('leaveType', '==', 'OFFICIAL'));
    return onSnapshot(q, (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)), () => setRows([]));
  }, [enabled]);
  return rows;
}

/** 洽公事由（鍵：LR_假單／WS_排表），給幹部與當期值星 */
export function useOfficialReasons(isStaff: boolean, onDuty: boolean): ReadonlyMap<string, string> {
  const schedules = useAllSchedules(isStaff || onDuty, isStaff);
  const staffRequests = useAllLeaveRequests(isStaff);
  const dutyRequests = useDutyOfficialRequests(!isStaff && onDuty);
  return useMemo(
    () => new Map(buildAwayEntries(schedules.data, isStaff ? staffRequests.data : dutyRequests, [])
      .filter((e) => e.officialDates.length > 0 && e.reason).map((e) => [e.id, e.reason])),
    [schedules.data, staffRequests.data, dutyRequests, isStaff],
  );
}
