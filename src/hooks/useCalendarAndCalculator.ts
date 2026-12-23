import { useEffect, useState } from 'react';
import { collection, doc, query, where } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { db } from '../config/firebase';
import { C } from '../services/collections';
import type {
  LeaveRecord, ManningRulesConfig, PersonSeniorityRecord, PublicCalendarEntry,
  PublicRosterEntry, SeniorityCorrectionRequest, UnitTask,
} from '../types/models';
import type { PublicAway } from '../utils/awayRoster';
import { useCollectionData } from './useLedger';
import { seniorityRequestId } from '../services/seniorityRequestService';

export const DEFAULT_MANNING_RULES: ManningRulesConfig = {
  minTotalRatioPercent: 33,
  minOfficer: 1,
  minNco: 2,
  minEnlisted: 2,
};

/** 訂閱單一人員已核定之不在職／先前服役紀錄與本人最新年資修正申請 */
export function usePersonSeniorityData(personId: string | null): {
  loading: boolean;
  record: PersonSeniorityRecord | null;
  request: SeniorityCorrectionRequest | null;
} {
  const [state, setState] = useState<{
    forId: string | null;
    record: PersonSeniorityRecord | null;
    request: SeniorityCorrectionRequest | null;
    doneCount: number;
  }>({ forId: null, record: null, request: null, doneCount: personId ? 0 : 2 });

  useEffect(() => {
    if (!personId) {
      setState({ forId: null, record: null, request: null, doneCount: 2 });
      return;
    }
    setState({ forId: personId, record: null, request: null, doneCount: 0 });
    let aLoaded = false;
    let rLoaded = false;
    const u1 = onSnapshot(
      doc(db, C.absenceRecords, personId),
      (snap) => {
        const rec = snap.exists() ? (snap.data() as PersonSeniorityRecord) : null;
        const inc = aLoaded ? 0 : 1;
        aLoaded = true;
        setState((prev) => prev.forId !== personId ? prev : { ...prev, record: rec, doneCount: prev.doneCount + inc });
      },
      () => {
        const inc = aLoaded ? 0 : 1;
        aLoaded = true;
        setState((prev) => prev.forId !== personId ? prev : { ...prev, record: null, doneCount: prev.doneCount + inc });
      },
    );
    const u2 = onSnapshot(
      doc(db, C.seniorityRequests, seniorityRequestId(personId)),
      (snap) => {
        const req = snap.exists() ? ({ id: snap.id, ...snap.data() } as SeniorityCorrectionRequest) : null;
        const inc = rLoaded ? 0 : 1;
        rLoaded = true;
        setState((prev) => prev.forId !== personId ? prev : { ...prev, request: req, doneCount: prev.doneCount + inc });
      },
      () => {
        const inc = rLoaded ? 0 : 1;
        rLoaded = true;
        setState((prev) => prev.forId !== personId ? prev : { ...prev, request: null, doneCount: prev.doneCount + inc });
      },
    );
    return () => { u1(); u2(); };
  }, [personId]);

  if (!personId) return { loading: false, record: null, request: null };
  if (state.forId !== personId) return { loading: true, record: null, request: null };
  return { loading: state.doneCount < 2, record: state.record, request: state.request };
}

/** 幹部訂閱全連已核定不在職／先前服役年資紀錄（離退結算等全連核算使用） */
export const useAllAbsenceRecords = (enabled: boolean) =>
  useCollectionData<PersonSeniorityRecord>(
    C.absenceRecords,
    enabled,
    (id, d) => ({ personId: id, ...d }) as unknown as PersonSeniorityRecord,
  );

/** 幹部訂閱全連年資資料修正申請單（假參初審／連長複審用） */
export const useAllSeniorityRequests = (enabled: boolean) =>
  useCollectionData<SeniorityCorrectionRequest>(
    C.seniorityRequests,
    enabled,
    (id, d) => ({ id, ...d }) as unknown as SeniorityCorrectionRequest,
  );

/** 全連公開名冊摘要（全體已開通帳號可讀，不含任何機敏個資） */
export const usePublicRoster = (enabled: boolean) =>
  useCollectionData<PublicRosterEntry>(
    C.publicRoster,
    enabled,
    (id, d) => ({ personId: id, ...d }) as unknown as PublicRosterEntry,
  );

/** 全連共用放假行事曆公開投影（僅含連長已核定公告之休假鐘點與在營留守，絕無他人假別與處罰事由） */
export const usePublicCalendar = (enabled: boolean) =>
  useCollectionData<PublicCalendarEntry>(
    C.publicCalendar,
    enabled,
    (id, d) => ({ entryId: id, ...d }) as unknown as PublicCalendarEntry,
  );

/** 全體看的休假／洽公名冊：只有誰、哪幾天、幾天，不含假別與事由 */
export const usePublicAway = (enabled: boolean) =>
  useCollectionData<PublicAway>(C.publicAway, enabled, (id, d) => ({ id, ...d }) as unknown as PublicAway);

/** 全連公開任務行事曆項目 */
export const useUnitTasks = (enabled: boolean) =>
  useCollectionData<UnitTask>(
    C.unitTasks,
    enabled,
    (id, d) => ({ id, ...d }) as unknown as UnitTask,
  );

/** 連隊每日官／士／兵留守底線設定 */
export function useManningRules(enabled: boolean): ManningRulesConfig {
  const [cfg, setCfg] = useState<ManningRulesConfig>(DEFAULT_MANNING_RULES);
  useEffect(() => {
    if (!enabled) return;
    return onSnapshot(
      doc(db, C.system, 'manning_rules'),
      (snap) => {
        if (!snap.exists()) { setCfg(DEFAULT_MANNING_RULES); return; }
        const d = snap.data();
        setCfg({
          minTotalRatioPercent: typeof d.minTotalRatioPercent === 'number' ? d.minTotalRatioPercent : DEFAULT_MANNING_RULES.minTotalRatioPercent,
          minOfficer: typeof d.minOfficer === 'number' ? d.minOfficer : DEFAULT_MANNING_RULES.minOfficer,
          minNco: typeof d.minNco === 'number' ? d.minNco : DEFAULT_MANNING_RULES.minNco,
          minEnlisted: typeof d.minEnlisted === 'number' ? d.minEnlisted : DEFAULT_MANNING_RULES.minEnlisted,
        });
      },
      () => setCfg(DEFAULT_MANNING_RULES),
    );
  }, [enabled]);
  return cfg;
}

/** 值星官／值星班長與幹部專用：訂閱已核准外散／外宿紀錄（Rules 僅開放 NIGHT_PASS/NIGHT_STAY 給值星讀取） */
export function useNightOutRecords(enabled: boolean): LeaveRecord[] {
  const [rows, setRows] = useState<LeaveRecord[]>([]);
  useEffect(() => {
    if (!enabled) { setRows([]); return; }
    const q = query(collection(db, C.leaveRecords), where('leaveType', 'in', ['NIGHT_PASS', 'NIGHT_STAY']));
    return onSnapshot(
      q,
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, ...d.data() }) as LeaveRecord)),
      () => setRows([]),
    );
  }, [enabled]);
  return rows;
}
