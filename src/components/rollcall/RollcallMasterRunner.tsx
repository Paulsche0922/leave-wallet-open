import { useEffect, useMemo, useRef } from 'react';
import { db, USE_EMULATOR } from '../../config/firebase';
import { usePublicRoster } from '../../hooks/useCalendarAndCalculator';
import { usePersonnelList } from '../../hooks/useLedger';
import { dutyConfirmRollcallLinks, useRollcallLinks } from '../../services/rollcallLinkService';
import { loadRollcallRoster, openRollcallDb } from '../../services/rollcallRosterSource';
import { addToRollcall, syncRosterFromWallet } from '../../services/rollcallRosterWriter';
import type { AccountRole } from '../../types/models';
import { masterTargets } from '../../utils/rollcallMaster';
import { autoJoinCandidates, planAutoJoin } from '../../utils/rollcallAutoJoin';

/** 讀得到人員主檔（才有性別）的角色，與 firestore.rules isStaff 一致 */
export const isRollcallStaff = (role: AccountRole) => ['commander', 'manager', 'sub_manager', 'hr'].includes(role);

/**
 * 值星、假參、連長開著 App 時背景執行：點名簿名冊以休假存摺為主。
 * 只處理已核定、已對上的人；補的是本人改完當下沒連上點名簿、剛對上、連長改資料、離退或回鍋的情況。
 * autoJoinUid 有值（連長、管理者、假參）時，已核定但還沒對上的新人自動對上；點名簿沒有的自動新增。
 * 值星讀不到人員主檔，只核對姓名、級職、班組與在職；性別由 staff 開 App 時核對。
 */
export default function RollcallMasterRunner({ staff, autoJoinUid }: { staff: boolean; autoJoinUid: string | null }) {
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
  // 新人自動進點名簿：只處理從沒對過的人；手動解除對應的、點名簿有相近姓名的，留給人確認
  const joiners = useMemo(() => (ready && autoJoinUid ? autoJoinCandidates(people.data, links.map) : []), [ready, autoJoinUid, people.data, links.map]);
  const joinSig = joiners.map((p) => `${p.personId}:${p.approvedProfile!.rank}${p.approvedProfile!.name}`).sort().join('|');
  const lastJoin = useRef('');
  useEffect(() => {
    if (USE_EMULATOR || !autoJoinUid || !joinSig || joinSig === lastJoin.current) return;
    const t = setTimeout(async () => {
      lastJoin.current = joinSig;
      try {
        const plan = planAutoJoin(people.data, joiners, await loadRollcallRoster());
        const pairs = plan.link.map((x) => ({ ...x, label: x.personId }));
        for (const p of plan.create) {
          // 一個人加不進去（例如班組不認得）不影響其他人
          try { pairs.push({ personId: p.personId, rollcallPersonId: await addToRollcall(p.personId, p.approvedProfile!), label: p.personId }); }
          catch (e) { console.warn('新人未加入點名簿', p.personId, (e as Error).message); }
        }
        const r = await dutyConfirmRollcallLinks(db, pairs, autoJoinUid);
        if (r.failed.length) throw new Error(r.errors.join('、'));
      } catch (e) { console.warn('新人自動加入點名簿未完成', e); }
    }, 3000);
    return () => clearTimeout(t);
  }, [joinSig, joiners, people.data, autoJoinUid]);
  return null;
}
