import { useEffect, useMemo, useState } from 'react';
import { collection, doc, query, serverTimestamp, setDoc, where } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import type { DutyReturnCheckoff, LeaveRecord, PublicCalendarEntry, PublicRosterEntry, YMD } from '../types/models';
import { addDaysYmd, nowIsoTaipei, todayTaipei } from '../utils/taipeiTime';
import type { PublicAway } from '../utils/awayRoster';
import { buildReturnItems, type ReturnItem } from '../utils/returnReport';
import { C } from './collections';

/** 寫一筆返營紀錄。bySelf＝本人按的；checked=false 只用在「我要外散／外宿」 */
export async function writeReturn(item: ReturnItem, who: { name: string; department: string }, opts: { checked: boolean; bySelf: boolean; uid: string }) {
  await setDoc(doc(db, C.dutyCheckoffs, item.id), {
    date: item.date, personId: item.personId, personDisplayName: who.name, department: who.department,
    returnClock: item.clock, checked: opts.checked, checkedAt: opts.checked ? nowIsoTaipei() : null,
    ...(opts.bySelf ? { bySelf: true } : {}),
    updatedBy: opts.uid, updatedAt: serverTimestamp(),
  });
}

export function useNow(ms = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const t = window.setInterval(tick, ms);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [ms]);
  return now;
}

const nearDays = (today: YMD) => [addDaysYmd(today, -1), today, addDaysYmd(today, 1)];

/** 昨天～明天的返營紀錄；有給 personId 就只讀自己的（一般人只有這個權限） */
export function useReturnCheckoffs(personId: string | null, today: YMD = todayTaipei()): ReadonlyMap<string, DutyReturnCheckoff> {
  const [map, setMap] = useState<ReadonlyMap<string, DutyReturnCheckoff>>(() => new Map());
  useEffect(() => {
    const q = query(collection(db, C.dutyCheckoffs), where('date', 'in', nearDays(today)), ...(personId ? [where('personId', '==', personId)] : []));
    return onSnapshot(q, (s) => setMap(new Map(s.docs.map((d) => [d.id, { ...d.data(), id: d.id } as DutyReturnCheckoff]))), () => setMap(new Map()));
  }, [personId, today]);
  return map;
}

function useMine<T>(path: string, personId: string, key: 'entryId' | 'id'): T[] {
  const [rows, setRows] = useState<T[]>([]);
  useEffect(() => onSnapshot(
    query(collection(db, path), where('personId', '==', personId)),
    (s) => setRows(s.docs.map((d) => ({ ...d.data(), [key]: d.id }) as T)),
    () => setRows([]),
  ), [path, personId, key]);
  return rows;
}

/** 本人要回營的清單（只讀自己的行事曆、外散宿與返營紀錄，省讀取量） */
export function useMyReturns(personId: string) {
  const calendar = useMine<PublicCalendarEntry>(C.publicCalendar, personId, 'entryId');
  const nights = useMine<LeaveRecord>(C.leaveRecords, personId, 'id');
  const away = useMine<PublicAway>(C.publicAway, personId, 'id');
  const checkoffs = useReturnCheckoffs(personId);
  const items = useMemo(() => buildReturnItems(calendar, nights, checkoffs, away), [calendar, nights, checkoffs, away]);
  return { items, checkoffs, calendar };
}

export function useMyRosterEntry(personId: string): PublicRosterEntry | null {
  const [me, setMe] = useState<PublicRosterEntry | null>(null);
  useEffect(() => onSnapshot(doc(db, C.publicRoster, personId),
    (s) => setMe(s.exists() ? ({ ...s.data(), personId: s.id } as PublicRosterEntry) : null), () => setMe(null)), [personId]);
  return me;
}
