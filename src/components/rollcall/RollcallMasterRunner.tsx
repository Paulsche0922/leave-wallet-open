import { useEffect, useMemo, useRef } from 'react';
import { USE_EMULATOR } from '../../config/firebase';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { usePersonnelList } from '../../hooks/useLedger';
import { useRollcallLinks } from '../../services/rollcallLinkService';
import { openRollcallDb } from '../../services/rollcallRosterSource';
import { syncRosterFromWallet } from '../../services/rollcallRosterWriter';
import type { AccountRole } from '../../types/models';
import { masterTargets } from '../../utils/rollcallMaster';

/** 讀得到人員主檔（才有性別）的角色，與 firestore.rules isStaff 一致 */
export const isRollcallStaff = (role: AccountRole) => ['commander', 'manager', 'sub_manager', 'hr'].includes(role);

/**
 * 值星、假參、連長開著 App 時背景執行：點名簿名冊以休假存摺為主。
 * 只處理已核定、已對上的人；補的是本人改完當下沒連上點名簿、剛對上、連長改資料、離退或回鍋的情況。
 * 值星讀不到人員主檔，只核對姓名、級職、班組與在職；性別由 staff 開 App 時核對。
 */
export default function RollcallMasterRunner({ staff }: { staff: boolean }) {
  const roster = usePublicRoster(!USE_EMULATOR);
  const people = usePersonnelList(staff && !USE_EMULATOR);
  const links = useRollcallLinks(!USE_EMULATOR);
  const ready = links.loaded && !roster.loading && !(staff && people.loading);
  const targets = useMemo(() => {
    if (!ready) return [];
    return masterTargets(roster.data, links.map, new Map(people.data.map((p) => [p.personId, (p.approvedProfile ?? p.submittedProfile).gender])));
  }, [ready, roster.data, people.data, links.map]);
  const sig = useMemo(() => JSON.stringify(targets.map((t) => [t.rollcallPersonId, t.archived, t.identity.rank, t.identity.name, t.identity.department, t.identity.gender]).sort()), [targets]);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (USE_EMULATOR || !targets.length || sig === last.current) return;
    const t = setTimeout(() => {
      last.current = sig;
      openRollcallDb().then((rc) => syncRosterFromWallet(rc, targets)).then(
        (r) => { if (r.problems.length) console.warn('點名簿名冊未更新', r.problems); },
        () => { last.current = null; });
    }, 3000);
    return () => clearTimeout(t);
  }, [sig, targets]);
  return null;
}
