import { useEffect, useMemo, useState } from 'react'; import { compareDepartment } from '../utils/departmentOrder';
import { collection, doc, query, serverTimestamp, setDoc, where, writeBatch, type Firestore } from 'firebase/firestore';
import { onSnapshot } from './syncedSnapshot';
import { db } from '../config/firebase';
import type { AccountRole, YMD } from '../types/models';
import {
  defaultNightOutPolicy, NIGHTOUT_IDENTITY_GROUPS,
  type CommanderNightOutPolicy, type DutyNightOutBan, type DutyNightOutSetterLabel,
  type NightOutBanLevel, type NightOutIdentityGroup,
} from '../utils/nightOutEligibilityEngine';
import { isValidYmd, todayTaipei } from '../utils/taipeiTime';
import { rangeLabel } from '../utils/dutyRange';
import { emitActivityNotice, fmtMd } from './activityNoticeService';
import { C } from './collections';

const VALID_LEVELS = new Set<NightOutBanLevel>(['NONE', 'BAN_STAY_ONLY', 'BAN_ALL']);
const VALID_SETTER_LABELS = new Set<DutyNightOutSetterLabel>(['連長', '假參', '值星官', '值星班長']);

export const dutyNightOutBanId = (date: YMD, personId: string): string => `${date}_${personId}`;

export function resolveDutyNightOutSetterLabel(
  accountRole: AccountRole,
  activeDuty: 'duty_officer' | 'duty_nco' | null,
): DutyNightOutSetterLabel | null {
  if (accountRole === 'commander') return '連長';
  if (activeDuty === 'duty_officer') return '值星官';
  if (activeDuty === 'duty_nco') return '值星班長';
  if (accountRole === 'hr') return '假參';
  return null;
}

function normalizePolicy(raw: Record<string, unknown> | undefined, fallbackDate: string): CommanderNightOutPolicy {
  const base = defaultNightOutPolicy(fallbackDate);
  if (!raw) return base;
  const unitBanLevel = VALID_LEVELS.has(raw.unitBanLevel as NightOutBanLevel) ? (raw.unitBanLevel as NightOutBanLevel) : 'NONE';
  const rawGroups = (raw.groupBanLevels ?? {}) as Record<string, unknown>;
  const groupBanLevels = { ...base.groupBanLevels };
  for (const g of NIGHTOUT_IDENTITY_GROUPS) {
    const v = rawGroups[g];
    if (VALID_LEVELS.has(v as NightOutBanLevel)) groupBanLevels[g] = v as NightOutBanLevel;
  }
  return {
    unitBanLevel,
    groupBanLevels,
    startDate: typeof raw.startDate === 'string' && isValidYmd(raw.startDate) ? raw.startDate : fallbackDate,
    endDate: typeof raw.endDate === 'string' && isValidYmd(raw.endDate) ? raw.endDate : fallbackDate,
    reason: typeof raw.reason === 'string' ? raw.reason : '',
  };
}

function parseDutyBanDoc(id: string, raw: Record<string, unknown>): DutyNightOutBan | null {
  if (typeof raw.date !== 'string' || typeof raw.personId !== 'string') return null;
  const label = VALID_SETTER_LABELS.has(raw.setByRoleLabel as DutyNightOutSetterLabel)
    ? (raw.setByRoleLabel as DutyNightOutSetterLabel)
    : '值星官';
  const pa = raw.pendingAction === 'BAN' || raw.pendingAction === 'RELEASE' ? raw.pendingAction : null;
  const pl = VALID_SETTER_LABELS.has(raw.pendingByLabel as DutyNightOutSetterLabel)
    ? (raw.pendingByLabel as DutyNightOutSetterLabel) : '';
  return {
    banId: id,
    date: raw.date,
    personId: raw.personId,
    personDisplayName: typeof raw.personDisplayName === 'string' ? raw.personDisplayName : raw.personId,
    department: typeof raw.department === 'string' ? raw.department : '',
    active: raw.active === true,
    dutyReason: typeof raw.dutyReason === 'string' ? raw.dutyReason : '',
    setByRoleLabel: label,
    ...(typeof raw.setByName === 'string' && raw.setByName ? { setByName: raw.setByName } : {}),
    pendingAction: pa,
    pendingReason: typeof raw.pendingReason === 'string' ? raw.pendingReason : '',
    pendingByLabel: pl,
    pendingByName: typeof raw.pendingByName === 'string' ? raw.pendingByName : '',
    pendingByUid: typeof raw.pendingByUid === 'string' ? raw.pendingByUid : null,
  };
}

const byDeptName = (a: DutyNightOutBan, b: DutyNightOutBan) =>
  a.date.localeCompare(b.date) || compareDepartment(a.department, b.department) || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant');

/** 即時訂閱連長外散／外宿禁止管制設定（lw_system/nightout_policy） */
export function useNightOutPolicy(enabled: boolean): { policy: CommanderNightOutPolicy; loading: boolean } {
  const today = todayTaipei();
  const [policy, setPolicy] = useState<CommanderNightOutPolicy>(() => defaultNightOutPolicy(today));
  const [loading, setLoading] = useState<boolean>(enabled);
  useEffect(() => {
    if (!enabled) { setLoading(false); return; }
    setLoading(true);
    return onSnapshot(doc(db, C.system, 'nightout_policy'), (snap) => {
      setPolicy(normalizePolicy(snap.exists() ? (snap.data() as Record<string, unknown>) : undefined, today));
      setLoading(false);
    }, () => { setPolicy(defaultNightOutPolicy(today)); setLoading(false); });
  }, [enabled, today]);
  return { policy, loading };
}

/** 一般使用者／本人即時訂閱自己當日是否被設定「勤務禁止外散／外宿」（僅讀本人單一文件） */
export function usePersonDutyNightOutBan(date: YMD, personId: string | null, enabled: boolean): { ban: DutyNightOutBan | null; loading: boolean } {
  const [ban, setBan] = useState<DutyNightOutBan | null>(null);
  const [loading, setLoading] = useState<boolean>(Boolean(enabled && personId));
  useEffect(() => {
    if (!enabled || !personId || !isValidYmd(date)) { setBan(null); setLoading(false); return; }
    setLoading(true);
    return onSnapshot(doc(db, C.dutyNightOutBans, dutyNightOutBanId(date, personId)), (snap) => {
      const parsed = snap.exists() ? parseDutyBanDoc(snap.id, snap.data() as Record<string, unknown>) : null;
      setBan(parsed && parsed.active ? parsed : null);
      setLoading(false);
    }, () => { setBan(null); setLoading(false); });
  }, [date, personId, enabled]);
  return { ban, loading };
}

/** 幹部／值星訂閱當日勤務禁止（bans = 目前生效中；pendingRequests = 待連長核定之禁止／解除申請；allByPersonId = 含舊狀態供呈報比對） */
export function useDateDutyNightOutBans(date: YMD, enabled: boolean): {
  bans: DutyNightOutBan[];
  pendingRequests: DutyNightOutBan[];
  byPersonId: ReadonlyMap<string, DutyNightOutBan>;
  allByPersonId: ReadonlyMap<string, DutyNightOutBan>;
  loading: boolean;
} {
  const [rows, setRows] = useState<DutyNightOutBan[]>([]);
  const [loading, setLoading] = useState<boolean>(Boolean(enabled && isValidYmd(date)));
  useEffect(() => {
    if (!enabled || !isValidYmd(date)) { setRows([]); setLoading(false); return; }
    setLoading(true);
    return onSnapshot(query(collection(db, C.dutyNightOutBans), where('date', '==', date)), (snap) => {
      const list = snap.docs.map((d) => parseDutyBanDoc(d.id, d.data() as Record<string, unknown>)).filter((x): x is DutyNightOutBan => x !== null);
      list.sort(byDeptName);
      setRows(list); setLoading(false);
    }, () => { setRows([]); setLoading(false); });
  }, [date, enabled]);
  const bans = useMemo(() => rows.filter((r) => r.active), [rows]);
  const pendingRequests = useMemo(() => rows.filter((r) => r.pendingAction === 'BAN' || r.pendingAction === 'RELEASE'), [rows]);
  const byPersonId = useMemo(() => new Map(bans.map((b) => [b.personId, b])), [bans]);
  const allByPersonId = useMemo(() => new Map(rows.map((b) => [b.personId, b])), [rows]);
  return { bans, pendingRequests, byPersonId, allByPersonId, loading };
}

/** 訂閱今日起所有待連長核定之勤務禁止／解除申請（單欄位查詢，免複合索引） */
export function useUpcomingPendingDutyBans(fromDate: YMD, enabled: boolean): DutyNightOutBan[] {
  const [list, setList] = useState<DutyNightOutBan[]>([]);
  useEffect(() => {
    if (!enabled || !isValidYmd(fromDate)) { setList([]); return; }
    return onSnapshot(query(collection(db, C.dutyNightOutBans), where('date', '>=', fromDate)), (snap) => {
      const out = snap.docs.map((d) => parseDutyBanDoc(d.id, d.data() as Record<string, unknown>))
        .filter((x): x is DutyNightOutBan => x !== null && (x.pendingAction === 'BAN' || x.pendingAction === 'RELEASE'))
        .sort(byDeptName);
      setList(out);
    }, () => setList([]));
  }, [fromDate, enabled]);
  return list;
}

const cleanDutyReason = (s: string, required: boolean) => {
  const r = s.trim();
  if (required && r.length < 2) throw new Error('請填寫當日勤務原因（至少 2 字，例如：夜哨衛兵、戰備待命班）');
  if (r.length > 120) throw new Error('勤務原因最多 120 字');
  if (/09\d{8}/.test(r)) throw new Error('勤務原因請勿輸入手機號碼');
  return r;
};

/** 要設定的人；帶 dates 就是一段期間（不帶＝只有 opts.date 那天） */
type BanPerson = { personId: string; personDisplayName: string; department: string; dates?: readonly YMD[] };
const perDay = (people: readonly BanPerson[], date: YMD) => people.flatMap((p) => (p.dates ?? [date]).map((d) => ({ p, d })));

/** 訂閱某天（含）以後的全部勤務禁止紀錄：期間設定與整段解除用 */
export function useDutyBansFrom(fromDate: YMD, enabled: boolean): DutyNightOutBan[] {
  const [list, setList] = useState<DutyNightOutBan[]>([]);
  useEffect(() => {
    if (!enabled || !isValidYmd(fromDate)) { setList([]); return; }
    return onSnapshot(query(collection(db, C.dutyNightOutBans), where('date', '>=', fromDate)), (snap) => {
      setList(snap.docs.map((d) => parseDutyBanDoc(d.id, d.data() as Record<string, unknown>)).filter((x): x is DutyNightOutBan => x !== null));
    }, () => setList([]));
  }, [fromDate, enabled]);
  return list;
}

/** 連長直接設定或解除當日勤務禁止（即時生效，並通知使用者、假參、值星） */
export async function saveDutyNightOutBans(
  firestore: Firestore,
  opts: {
    date: YMD; active: boolean; dutyReason: string;
    setterLabel: DutyNightOutSetterLabel | null; setterName: string; actorUid: string;
    people: readonly BanPerson[];
  },
): Promise<number> {
  if (opts.setterLabel !== '連長') throw new Error('直接設定或解除外散宿管制僅限連長；值星與假參請送出申請由連長核定');
  if (!isValidYmd(opts.date)) throw new Error('日期格式錯誤');
  const reason = cleanDutyReason(opts.dutyReason, opts.active);
  const rows = perDay(opts.people, opts.date);
  for (let i = 0; i < rows.length; i += 400) {
    const b = writeBatch(firestore);
    for (const { p, d } of rows.slice(i, i + 400)) {
      b.set(doc(firestore, C.dutyNightOutBans, dutyNightOutBanId(d, p.personId)), {
        date: d, personId: p.personId, personDisplayName: p.personDisplayName,
        department: p.department || '連部', active: opts.active, dutyReason: reason,
        setByRoleLabel: '連長', setByName: opts.setterName,
        pendingAction: null, pendingReason: '', pendingByLabel: '', pendingByName: '', pendingByUid: null,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  for (const p of opts.people) {
    const md = p.dates ? rangeLabel(p.dates) : fmtMd(opts.date);
    await emitActivityNotice(firestore, {
      personId: p.personId, personDisplayName: p.personDisplayName, category: 'APPROVE',
      title: opts.active ? `外散宿管制已由連長設定（${md}）` : `外散宿管制已由連長解除（${md}）`,
      detail: opts.active ? `勤務：${reason}｜留營執勤不可外散宿` : '已解除當日勤務禁止，依資格實施',
      actorUid: opts.actorUid,
    });
  }
  return opts.people.length;
}

/** 值星官／值星班長／假參：申請禁止或解除當日勤務管制（不改動 active，須經連長核定才生效） */
export async function requestDutyNightOutBans(
  firestore: Firestore,
  opts: {
    date: YMD; action: 'BAN' | 'RELEASE'; reason: string;
    setterLabel: DutyNightOutSetterLabel | null; setterName: string; actorUid: string;
    people: readonly BanPerson[];
    existingByPerson: ReadonlyMap<string, DutyNightOutBan>;
  },
): Promise<number> {
  if (!opts.setterLabel || opts.setterLabel === '連長') throw new Error('僅值星官／值星班長／假參使用申請流程');
  if (!isValidYmd(opts.date)) throw new Error('日期格式錯誤');
  const reason = cleanDutyReason(opts.reason, opts.action === 'BAN');
  const rows = perDay(opts.people, opts.date);
  for (let i = 0; i < rows.length; i += 400) {
    const b = writeBatch(firestore);
    for (const { p, d } of rows.slice(i, i + 400)) {
      // 期間申請時 existingByPerson 另以「日期_人員」為鍵帶入各天現況
      const ex = opts.existingByPerson.get(dutyNightOutBanId(d, p.personId)) ?? (d === opts.date ? opts.existingByPerson.get(p.personId) : undefined);
      b.set(doc(firestore, C.dutyNightOutBans, dutyNightOutBanId(d, p.personId)), {
        date: d, personId: p.personId, personDisplayName: p.personDisplayName,
        department: p.department || ex?.department || '連部',
        active: ex?.active === true,
        dutyReason: ex?.active ? ex.dutyReason : (ex?.dutyReason ?? ''),
        setByRoleLabel: ex?.setByRoleLabel ?? opts.setterLabel,
        setByName: ex?.setByName ?? opts.setterName,
        pendingAction: opts.action, pendingReason: reason,
        pendingByLabel: opts.setterLabel, pendingByName: opts.setterName, pendingByUid: opts.actorUid,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  for (const p of opts.people) {
    const md = p.dates ? rangeLabel(p.dates) : fmtMd(opts.date);
    await emitActivityNotice(firestore, {
      personId: p.personId, personDisplayName: p.personDisplayName, category: 'CHANGE',
      title: opts.action === 'BAN' ? `申請禁止外散宿（${md}，待連長核定）` : `申請解除外散宿管制（${md}，待連長核定）`,
      detail: `${opts.setterLabel} ${opts.setterName} 呈報${reason ? `｜${reason}` : ''}；連長核定後生效`,
      actorUid: opts.actorUid,
    });
  }
  return opts.people.length;
}

/** 提出人撤回尚未經連長核定的禁止／解除申請（不更動 active） */
export async function withdrawDutyNightOutRequest(firestore: Firestore, ban: DutyNightOutBan, actorUid: string): Promise<void> {
  await setDoc(doc(firestore, C.dutyNightOutBans, ban.banId), {
    date: ban.date, personId: ban.personId, personDisplayName: ban.personDisplayName,
    department: ban.department || '連部', active: ban.active, dutyReason: ban.dutyReason,
    setByRoleLabel: ban.setByRoleLabel, setByName: ban.setByName ?? '',
    pendingAction: null, pendingReason: '', pendingByLabel: '', pendingByName: '', pendingByUid: null,
    updatedBy: actorUid, updatedAt: serverTimestamp(),
  });
}

/** 連長核定或退回值星／假參提出的禁止／解除申請（核定後才變更 active，並通知使用者、假參、值星） */
export async function decideDutyNightOutRequests(
  firestore: Firestore,
  opts: { items: readonly DutyNightOutBan[]; approve: boolean; actorUid: string; commanderName: string; note?: string },
): Promise<void> {
  const targets = opts.items.filter((x) => x.pendingAction === 'BAN' || x.pendingAction === 'RELEASE');
  if (targets.length === 0) return;
  for (let i = 0; i < targets.length; i += 400) {
    const b = writeBatch(firestore);
    for (const it of targets.slice(i, i + 400)) {
      const nextActive = opts.approve ? it.pendingAction === 'BAN' : it.active;
      const nextReason = opts.approve
        ? (it.pendingAction === 'BAN' ? (it.pendingReason || it.dutyReason) : '')
        : it.dutyReason;
      b.set(doc(firestore, C.dutyNightOutBans, it.banId), {
        date: it.date, personId: it.personId, personDisplayName: it.personDisplayName,
        department: it.department || '連部', active: nextActive, dutyReason: nextReason,
        setByRoleLabel: opts.approve ? '連長' : it.setByRoleLabel,
        setByName: opts.approve ? opts.commanderName : (it.setByName ?? ''),
        pendingAction: null, pendingReason: '', pendingByLabel: '', pendingByName: '', pendingByUid: null,
        updatedBy: opts.actorUid, updatedAt: serverTimestamp(),
      });
    }
    await b.commit();
  }
  const rejectNote = (opts.note ?? '').trim();
  const notices = new Map<string, DutyNightOutBan[]>();
  for (const it of targets) {
    const k = `${it.personId}|${it.pendingAction}|${it.pendingReason || it.dutyReason}`;
    notices.set(k, [...(notices.get(k) ?? []), it]);
  }
  for (const list of notices.values()) {
    const it = list[0];
    const md = list.length > 1 ? rangeLabel(list.map((x) => x.date)) : fmtMd(it.date);
    const isBan = it.pendingAction === 'BAN';
    await emitActivityNotice(firestore, {
      personId: it.personId, personDisplayName: it.personDisplayName,
      category: opts.approve ? 'APPROVE' : 'CHANGE',
      title: opts.approve
        ? (isBan ? `外散宿管制已由連長核定（${md}）` : `外散宿管制已由連長核定解除（${md}）`)
        : `外散宿${isBan ? '禁止' : '解除'}申請已由連長退回（${md}）`,
      detail: opts.approve
        ? (isBan ? `勤務：${it.pendingReason || it.dutyReason}｜原由 ${it.pendingByLabel} ${it.pendingByName} 呈報` : `已解除管制，依資格實施｜原由 ${it.pendingByLabel} ${it.pendingByName} 呈報`)
        : `${rejectNote ? `原因：${rejectNote}｜` : ''}維持原管制狀態`,
      actorUid: opts.actorUid,
    });
  }
}

/** 連長唯一權限：設定或解除全連／各身分別外散宿禁止管制（Firestore Rules 同步驗證 isCommander） */
export async function saveCommanderNightOutPolicy(
  firestore: Firestore,
  actor: { uid: string; role: AccountRole },
  input: CommanderNightOutPolicy,
): Promise<void> {
  if (actor.role !== 'commander') throw new Error('僅連長可設定或解除外散／外宿禁止管制');
  if (!isValidYmd(input.startDate) || !isValidYmd(input.endDate)) throw new Error('請填寫有效的管制起訖日期');
  if (input.endDate < input.startDate) throw new Error('管制迄日不可早於起日');
  const hasAnyBan = input.unitBanLevel !== 'NONE'
    || NIGHTOUT_IDENTITY_GROUPS.some((g: NightOutIdentityGroup) => input.groupBanLevels[g] !== 'NONE');
  const reason = input.reason.trim();
  if (hasAnyBan && reason.length < 2) throw new Error('設定禁止外散／外宿管制時，請填寫管制說明（至少 2 字）');
  await setDoc(doc(firestore, C.system, 'nightout_policy'), {
    unitBanLevel: input.unitBanLevel,
    groupBanLevels: {
      OFFICER: input.groupBanLevels.OFFICER, NCO: input.groupBanLevels.NCO,
      VOLUNTEER_ENLISTED: input.groupBanLevels.VOLUNTEER_ENLISTED, CONSCRIPT: input.groupBanLevels.CONSCRIPT,
    },
    startDate: input.startDate, endDate: input.endDate, reason,
    updatedBy: actor.uid, updatedAt: serverTimestamp(),
  });
}
