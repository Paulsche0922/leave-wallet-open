import { useEffect, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { onSnapshot } from '../../services/syncedSnapshot';
import { OctagonAlert } from 'lucide-react';
import { db } from '../../config/firebase';
import { useNetworkTaipeiClock } from '../../hooks/useNetworkTaipeiClock';
import { useNightOutPolicy, usePersonDutyNightOutBan } from '../../services/nightOutPolicyService';
import type { Personnel, Punishment } from '../../types/models';
import { C } from '../../services/collections';
import { resolveEffectiveProfile } from '../../utils/effectiveProfileResolver';
import { myRestrictions } from '../../utils/myRestrictions';

/** 本人被禁足／禁止外散宿時，置頂大字紅色提醒；沒有限制就不佔版面 */
export default function MyRestrictionAlert({ person }: { person: Personnel }) {
  const { today } = useNetworkTaipeiClock();
  const { policy } = useNightOutPolicy(true);
  const { ban } = usePersonDutyNightOutBan(today, person.personId, true);
  const [punishments, setPunishments] = useState<Punishment[]>([]);
  useEffect(() => onSnapshot(
    query(collection(db, C.punishments), where('personId', '==', person.personId)),
    (s) => setPunishments(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Punishment)),
    () => setPunishments([]),
  ), [person.personId]);

  const list = myRestrictions({ today, punishments, dutyBan: ban, policy, profile: resolveEffectiveProfile(person) });
  if (list.length === 0) return null;
  return (
    <div role="alert" data-testid="my-restriction-alert" className="space-y-3 rounded-2xl bg-red-700 p-4 text-white shadow-lg ring-4 ring-red-300">
      {list.map((r) => (
        <div key={r.key} className="flex items-start gap-3">
          <OctagonAlert size={34} className="mt-0.5 shrink-0" />
          <div className="min-w-0">
            <div className="text-2xl font-black leading-tight">{r.title}</div>
            <div className="text-lg font-black text-yellow-200">{r.when}</div>
            {r.why && <div className="break-words text-base font-semibold text-red-50">原因：{r.why}</div>}
          </div>
        </div>
      ))}
    </div>
  );
}
