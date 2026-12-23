import { useEffect, useMemo, useRef } from 'react';
import { db } from '../../config/firebase';
import { usePersonnelList } from '../../hooks/useLedger';
import { backfillRollcallSync } from '../../services/rollcallBackfillService';
import { markRan, ranRecently } from '../../utils/recentRun';
import { nowIsoTaipei } from '../../utils/taipeiTime';
import { useEarlyReleases } from '../../services/earlyReleaseService';

/**
 * 連長（或代理複審之管理者）開著 App 時背景執行：
 * 值星／假參剛把人對上點名簿後，把這些人已核定、尚未結束的休假自動補帶到點名簿（rollcall_leave_sync）。
 * 只在「點名簿對應」有變動時才跑；只寫有差異的，不改已送出的點名。
 */
export default function RollcallSyncBackfillRunner() {
  const people = usePersonnelList(true);
  const releases = useEarlyReleases();
  // 點名簿對應變動、或連長核定／取消全連提早放假時重跑（提早放假會把當天放假時間改早）
  const sig = useMemo(
    () => people.data.filter((p) => p.employmentStatus === 'ACTIVE' && p.rollcallPersonId)
      .map((p) => `${p.personId}:${p.rollcallPersonId}`).sort().join('|')
      + '#' + releases.filter((r) => r.status === 'APPROVED').map((r) => `${r.date}@${r.departTime}`).join(','),
    [people.data, releases],
  );
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (people.loading || !sig || sig === last.current || ranRecently('backfill', sig, 6)) return;
    const t = setTimeout(() => {
      last.current = sig;
      backfillRollcallSync(db, people.data, nowIsoTaipei()).then(() => markRan('backfill', sig)).catch(() => { last.current = null; });
    }, 3000);
    return () => clearTimeout(t);
  }, [sig, people.loading, people.data]);
  return null;
}
