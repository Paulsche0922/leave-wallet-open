import { useEffect, useMemo, useState } from 'react'; import { compareDepartment } from '../utils/departmentOrder';
import { collection, doc, query, serverTimestamp, setDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import type { YMD } from '../types/models';
import { addDaysYmd, isValidYmd } from '../utils/taipeiTime';
import { emitActivityNotice, fmtMd } from './activityNoticeService';
import { C } from './collections';

/** 連長核定某日某人「只能外散」（即便具外宿資格也改外散）；假參提出或解除均須連長核定才生效 */
export interface NightOutDirective {
  id: string;
  date: YMD;
  personId: string;
  personDisplayName: string;
  department: string;
  mode: 'PASS_ONLY';
  active: boolean;
  reason: string;
  setByRoleLabel: '連長' | '假參';
  pendingAction?: 'PASS_ONLY' | 'CLEAR' | null;
  pendingReason?: string;
  pendingByName?: string;
  pendingByUid?: string | null;
}

export const nightOutDirectiveId = (date: YMD, personId: string) => `${date}_${personId}`;

function parse(id: string, d: Record<string, unknown>, includePending = false): NightOutDirective | null {
  if (typeof d.date !== 'string' || typeof d.personId !== 'string') return null;
  const pa = d.pendingAction === 'PASS_ONLY' || d.pendingAction === 'CLEAR' ? d.pendingAction : null;
  if (!includePending && d.active !== true) return null;
  if (includePending && d.active !== true && !pa) return null;
  return {
    id, date: d.date, personId: d.personId, personDisplayName: String(d.personDisplayName ?? ''),
    department: String(d.department ?? ''), mode: 'PASS_ONLY', active: d.active === true, reason: String(d.reason ?? ''),
    setByRoleLabel: d.setByRoleLabel === '假參' ? '假參' : '連長',
    pendingAction: pa,
    pendingReason: typeof d.pendingReason === 'string' ? d.pendingReason : '',
    pendingByName: typeof d.pendingByName === 'string' ? d.pendingByName : '',
    pendingByUid: typeof d.pendingByUid === 'string' ? d.pendingByUid : null,
  };
}

/** 本人：只讀自己那一天的已生效指定（最小權限） */
export function usePersonNightOutDirective(date: YMD, personId: string | null, enabled: boolean) {
  const [directive, setDirective] = useState<NightOutDirective | null>(null);
  const [loading, setLoading] = useState(Boolean(enabled && personId));
  useEffect(() => {
    if (!enabled || !personId || !isValidYmd(date)) { setDirective(null); setLoading(false); return; }
    setLoading(true);
    return onSnapshot(doc(db, C.nightOutDirectives, nightOutDirectiveId(date, personId)),
      (snap) => { setDirective(snap.exists() ? parse(snap.id, snap.data()) : null); setLoading(false); },
      () => { setDirective(null); setLoading(false); });
  }, [date, personId, enabled]);
  return { directive, loading };
}

/** 幹部／值星：某日全連指定外散名單 */
export function useDateNightOutDirectives(date: YMD, enabled: boolean) {
  const [list, setList] = useState<NightOutDirective[]>([]);
  const [loading, setLoading] = useState(enabled);
  useEffect(() => {
    if (!enabled || !isValidYmd(date)) { setList([]); setLoading(false); return; }
    setLoading(true);
    return onSnapshot(query(collection(db, C.nightOutDirectives), where('date', '==', date)), (snap) => {
      const out = snap.docs.map((d) => parse(d.id, d.data())).filter((x): x is NightOutDirective => x !== null);
      out.sort((a, b) => compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
      setList(out); setLoading(false);
    }, () => { setList([]); setLoading(false); });
  }, [date, enabled]);
  const byPersonId = useMemo(() => new Map(list.map((x) => [x.personId, x])), [list]);
  return { list, byPersonId, loading };
}

/** 訂閱今日起待連長核定的「只能外散／解除」申請 */
export function useUpcomingPendingDirectives(fromDate: YMD, enabled: boolean): NightOutDirective[] {
  const [list, setList] = useState<NightOutDirective[]>([]);
  useEffect(() => {
    if (!enabled || !isValidYmd(fromDate)) { setList([]); return; }
    return onSnapshot(query(collection(db, C.nightOutDirectives), where('date', '>=', fromDate)), (snap) => {
      setList(snap.docs.map((d) => parse(d.id, d.data(), true))
        .filter((x): x is NightOutDirective => x !== null && (x.pendingAction === 'PASS_ONLY' || x.pendingAction === 'CLEAR'))
        .sort((a, b) => a.date.localeCompare(b.date) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant')));
    }, () => setList([]));
  }, [fromDate, enabled]);
  return list;
}

const cleanReason = (s: string) => {
  const r = s.trim();
  if (/09\d{8}/.test(r)) throw new Error('事由請勿輸入手機號碼');
  if (r.length > 120) throw new Error('事由最多 120 字');
  return r;
};

/** 連長直接設定或取消指定外散（並通知使用者、假參、值星） */
export async function saveNightOutDirectives(
  firestore: Firestore,
  opts: {
    date: YMD; active: boolean; reason: string; setByRoleLabel: '連長' | '假參'; actorUid: string;
    people: readonly { personId: string; personDisplayName: string; department: string }[];
  },
): Promise<number> {
  if (opts.setByRoleLabel !== '連長') throw new Error('直接設定或取消指定外散僅限連長；假參請呈報連長核定');
  if (!isValidYmd(opts.date)) throw new Error('日期格式錯誤');
  const reason = cleanReason(opts.reason);
  for (let i = 0; i < opts.people.length; i += 400) {
    const b = writeBatch(firestore);
    for (const p of opts.people.slice(i, i + 400)) {
      b.set(doc(firestore, C.nightOutDirectives, nightOutDirectiveId(opts.date, p.personId)), {
        date: opts.date, personId: p.personId, personDisplayName: p.personDisplayName.slice(0, 40),
        department: (p.department || '連部').slice(0, 20), mode: 'PASS_ONLY', active: opts.active, reason,
        setByRoleLabel: '連長', pendingAction: null, pendingReason: '', pendingByName: '', pendingByUid: null,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  const md = fmtMd(opts.date);
  for (const p of opts.people) {
    await emitActivityNotice(firestore, {
      personId: p.personId, personDisplayName: p.personDisplayName, category: 'APPROVE',
      title: opts.active ? `連長已指定只能外散（${md}）` : `連長已取消指定只能外散（${md}）`,
      detail: opts.active ? (reason ? `事由：${reason}` : '不可外宿，依外散時間收假') : '恢復依原資格實施外散宿',
      actorUid: opts.actorUid,
    });
  }
  return opts.people.length;
}

/** 假參／當期值星：申請「只能外散」或「解除指定外散」（不動 active，須連長核定才生效） */
export async function requestNightOutDirectives(
  firestore: Firestore,
  opts: {
    date: YMD; action: 'PASS_ONLY' | 'CLEAR'; reason: string; proposerName: string; actorUid: string; proposerLabel?: string;
    people: readonly { personId: string; personDisplayName: string; department: string }[];
    existingByPerson: ReadonlyMap<string, NightOutDirective>;
  },
): Promise<number> {
  if (!isValidYmd(opts.date)) throw new Error('日期格式錯誤');
  const reason = cleanReason(opts.reason);
  for (let i = 0; i < opts.people.length; i += 400) {
    const b = writeBatch(firestore);
    for (const p of opts.people.slice(i, i + 400)) {
      const ex = opts.existingByPerson.get(p.personId);
      b.set(doc(firestore, C.nightOutDirectives, nightOutDirectiveId(opts.date, p.personId)), {
        date: opts.date, personId: p.personId, personDisplayName: p.personDisplayName.slice(0, 40),
        department: (p.department || ex?.department || '連部').slice(0, 20), mode: 'PASS_ONLY',
        active: ex?.active === true, reason: ex?.reason ?? '', setByRoleLabel: ex?.setByRoleLabel ?? '假參',
        pendingAction: opts.action, pendingReason: reason, pendingByName: opts.proposerName, pendingByUid: opts.actorUid,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  const md = fmtMd(opts.date);
  for (const p of opts.people) {
    await emitActivityNotice(firestore, {
      personId: p.personId, personDisplayName: p.personDisplayName, category: 'CHANGE',
      title: opts.action === 'PASS_ONLY' ? `${opts.proposerLabel ?? '假參'}申請指定只能外散（${md}，待連長核定）` : `${opts.proposerLabel ?? '假參'}申請解除指定外散（${md}，待連長核定）`,
      detail: `${opts.proposerName} 呈報${reason ? `｜${reason}` : ''}；連長核定後生效`,
      actorUid: opts.actorUid,
    });
  }
  return opts.people.length;
}

/** 連長核定或退回「只能外散」申請，並通知使用者、假參、值星 */
export async function decideNightOutDirectives(
  firestore: Firestore,
  opts: { items: readonly NightOutDirective[]; approve: boolean; actorUid: string },
): Promise<void> {
  const targets = opts.items.filter((x) => x.pendingAction === 'PASS_ONLY' || x.pendingAction === 'CLEAR');
  if (targets.length === 0) return;
  for (let i = 0; i < targets.length; i += 400) {
    const b = writeBatch(firestore);
    for (const it of targets.slice(i, i + 400)) {
      const nextActive = opts.approve ? it.pendingAction === 'PASS_ONLY' : it.active;
      b.set(doc(firestore, C.nightOutDirectives, it.id), {
        date: it.date, personId: it.personId, personDisplayName: it.personDisplayName,
        department: it.department || '連部', mode: 'PASS_ONLY', active: nextActive,
        reason: opts.approve ? (it.pendingAction === 'PASS_ONLY' ? (it.pendingReason || it.reason) : '') : it.reason,
        setByRoleLabel: opts.approve ? '連長' : it.setByRoleLabel,
        pendingAction: null, pendingReason: '', pendingByName: '', pendingByUid: null,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  for (const it of targets) {
    const md = fmtMd(it.date);
    const isPass = it.pendingAction === 'PASS_ONLY';
    await emitActivityNotice(firestore, {
      personId: it.personId, personDisplayName: it.personDisplayName,
      category: opts.approve ? 'APPROVE' : 'CHANGE',
      title: opts.approve
        ? (isPass ? `外散宿指定只能外散已由連長核定（${md}）` : `外散宿指定只能外散已由連長核定解除（${md}）`)
        : `外散宿「${isPass ? '只能外散' : '解除指定'}」申請已由連長退回（${md}）`,
      detail: `原由 假參 ${it.pendingByName ?? ''} 呈報`,
      actorUid: opts.actorUid,
    });
  }
}

export async function withdrawNightOutDirectiveRequest(firestore: Firestore, it: NightOutDirective, actorUid: string): Promise<void> {
  await setDoc(doc(firestore, C.nightOutDirectives, it.id), {
    date: it.date, personId: it.personId, personDisplayName: it.personDisplayName,
    department: it.department || '連部', mode: 'PASS_ONLY', active: it.active, reason: it.reason,
    setByRoleLabel: it.setByRoleLabel, pendingAction: null, pendingReason: '', pendingByName: '', pendingByUid: null,
    updatedBy: actorUid, updatedAt: serverTimestamp(),
  });
}

/** 幹部：某週（週一～週日）全連指定外散（含待連長核定），週曆每格顯示人數用 */
export function useWeekNightOutDirectives(weekMon: YMD, enabled: boolean, includePending = false) {
  const [list, setList] = useState<NightOutDirective[]>([]);
  useEffect(() => {
    if (!enabled || !isValidYmd(weekMon)) { setList([]); return; }
    const end = addDaysYmd(weekMon, 6);
    return onSnapshot(query(collection(db, C.nightOutDirectives), where('date', '>=', weekMon), where('date', '<=', end)),
      (snap) => setList(snap.docs.map((d) => parse(d.id, d.data(), includePending)).filter((x): x is NightOutDirective => x !== null)),
      () => setList([]));
  }, [weekMon, enabled, includePending]);
  return list;
}
