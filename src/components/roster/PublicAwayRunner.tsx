import { useEffect, useMemo, useRef, useState } from 'react';
import { db } from '../../config/firebase';
import { usePublicAway } from '../../hooks/useCalendarAndCalculator';
import { useAllHistory, useAllSchedules } from '../../hooks/useLedger';
import { useAllLeaveRequests } from '../../hooks/usePhase3Data';
import { syncPublicAway } from '../../services/publicAwayService';
import { markRan, ranRecently } from '../../utils/recentRun';
import type { LeaveRequest, WeeklyScheduleEntry } from '../../types/models';
import { buildAwayEntries, diffPublicAway, toPublicAway } from '../../utils/awayRoster';

/** 連長、管理者、假參開著 App 時背景執行：核定、取消、改期後，把全體看的休假／洽公名冊更新成一樣 */
export default function PublicAwayRunner({ uid }: { uid: string }) {
  const schedules = useAllSchedules(true, false);
  const requests = useAllLeaveRequests(true);
  const [run, setRun] = useState<string | null>(null);
  const loading = schedules.loading || requests.loading || Boolean(schedules.error || requests.error);
  // 假單、週表跟上次比對時一樣（6 小時內）就不用再讀全部歷史紀錄
  const sig = useMemo(() => loading ? '' : JSON.stringify([schedules.data, requests.data]), [loading, schedules.data, requests.data]);
  useEffect(() => { if (sig && !ranRecently('publicAway', sig, 6)) setRun(sig); }, [sig]);
  return run === null || loading ? null : <Sync uid={uid} sig={sig} schedules={schedules.data} requests={requests.data} />;
}

function Sync({ uid, sig: inputSig, schedules, requests }: { uid: string; sig: string; schedules: readonly WeeklyScheduleEntry[]; requests: readonly LeaveRequest[] }) {
  const history = useAllHistory(true);
  const pub = usePublicAway(true);
  const ready = [history, pub].every((s) => !s.loading && !s.error);
  const want = useMemo(() => buildAwayEntries(schedules, requests, history.data), [schedules, requests, history.data]);
  // 同一份差異只送一次：被規則擋下時名冊會還原，不記住就會一直重送（寫入當下畫面會先變成一致，這時也不能清掉記號）
  const sent = useRef('');
  useEffect(() => {
    if (!ready) return;
    const { upsert, remove } = diffPublicAway(want, pub.data);
    if (upsert.length + remove.length === 0) { markRan('publicAway', inputSig); return; }
    const sig = JSON.stringify([upsert.map((e) => [e.id, toPublicAway(e)]), remove]);
    if (sig === sent.current) return;
    const t = setTimeout(() => { sent.current = sig; void syncPublicAway(db, uid, want, pub.data); }, 1500);
    return () => clearTimeout(t);
  }, [ready, want, pub.data, uid, inputSig]);
  return null;
}
