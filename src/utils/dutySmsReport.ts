import type { LeaveRecord, LeaveRequest, PublicRosterEntry, RankTier, YMD } from '../types/models';
import type { DutyNightOutBan } from './nightOutEligibilityEngine';
import type { MergedDutySlot } from './dutyReportEngine';
import { isOfficialOn } from './outing';
import { RANKS } from '../constants/leaveTypes';

/**
 * 值星一鍵複製條列式回報簡訊：
 * - 抬頭預設取 VITE_DEFAULT_UNIT_NAME（連長設定可改，給其他單位用）
 * - 應到／實到／休假依「抓取時間」即時判定：名單只列抓取當下真的不在營的人，人數＝名字數
 *   （零碎假、半日假還沒離營或已收假都不列；跨日休假保留原起假日期與總日數）
 * - 排序：時 → 0.5日 → 日，時間由少到多；同組依階級由高到低（官→士→兵）
 * - 官／士／兵人數為 0 者省略（0官2士6兵 → 2士6兵）
 * - 休假的簡訊事由只用連長核定時填的「簡訊事由」，假單原事由（含病因）不外流；
 *   洽公例外：值星要掌握去向，沒填簡訊事由就帶洽公事由
 * - 外散／外宿／禁止外散宿、當日○○休／○○收（附姓名、已過的時間不列）只在有人時顯示，不出現「無」
 */
export const DEFAULT_UNIT_NAME: string = import.meta.env?.VITE_DEFAULT_UNIT_NAME || '本連';
const KEYCAPS = ['1️⃣', '2️⃣', '3️⃣', '4️⃣', '5️⃣', '6️⃣', '7️⃣', '8️⃣', '9️⃣', '🔟'];
const seqNum = (idx: number) => (idx < KEYCAPS.length ? KEYCAPS[idx] : `${idx + 1}.`);
const toRoc = (ymd: string) => {
  const [y, m, d] = ymd.slice(0, 10).split('-');
  return `${Number(y) - 1911}/${m}/${d}`;
};
const fmtNum = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10));
const hhmm = (iso: string) => iso.slice(11, 16).replace(':', '');
const TIER_ORDER: Record<RankTier, number> = { OFFICER: 0, NCO: 1, ENLISTED: 2 };
const RANK_ALIAS: Record<string, string> = { 上等兵: '上兵', 一等兵: '一兵', 二等兵: '二兵' };

interface Named { personDisplayName: string; rankTier: RankTier }

function rankIndex(name: string): number {
  const raw = name.trim().split(/\s+/)[0] ?? '';
  const i = (RANKS as readonly string[]).indexOf(RANK_ALIAS[raw] ?? raw);
  return i < 0 ? RANKS.length : i;
}

/** 依階級由高到低（官→士→兵，同級依階級，再依姓名） */
export function byRank<T extends Named>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => TIER_ORDER[a.rankTier] - TIER_ORDER[b.rankTier]
    || rankIndex(a.personDisplayName) - rankIndex(b.personDisplayName)
    || a.personDisplayName.localeCompare(b.personDisplayName, 'zh-Hant'));
}

/** 「N員（1官2士6兵）」，為 0 的官／士／兵省略 */
export function tierCounts(items: readonly { rankTier: RankTier }[]): string {
  const c = { OFFICER: 0, NCO: 0, ENLISTED: 0 };
  for (const x of items) c[x.rankTier] += 1;
  const parts = [c.OFFICER && `${c.OFFICER}官`, c.NCO && `${c.NCO}士`, c.ENLISTED && `${c.ENLISTED}兵`].filter(Boolean);
  return `${items.length}員${parts.length ? `（${parts.join('')}）` : ''}`;
}

interface LeaveGroup { official: boolean; tierOrder: 0 | 1 | 2; duration: number; startSort: string; heading: string; people: (Named & { note: string })[] }
interface ClockGroup { clock: string; people: Map<string, Named> }

/** 依時段判斷：時（零碎）／0.5 日／日 */
function classify(s: MergedDutySlot, req: LeaveRequest | undefined): { kind: 0 | 1 | 2; amount: number } {
  if (req && req.days === 0 && req.fractionalHours > 0) return { kind: 0, amount: req.fractionalHours };
  if (req && Math.abs(req.days - 0.5) < 1e-6) return { kind: 1, amount: 0.5 };
  if (Math.abs(s.scheduledDays - 0.5) < 1e-6) return { kind: 1, amount: 0.5 };
  if (s.startAt && s.endAt && s.startAt.slice(0, 10) === s.endAt.slice(0, 10)) {
    const hrs = Math.round(((Date.parse(s.endAt) - Date.parse(s.startAt)) / 3_600_000) * 10) / 10;
    if (hrs > 0 && hrs < 4) return { kind: 0, amount: hrs };
    if (hrs >= 4 && hrs <= 5) return { kind: 1, amount: 0.5 };
  }
  return { kind: 2, amount: req && req.days > 0 ? req.days : s.scheduledDays };
}

export function formatDutySmsReport(opts: {
  unitName?: string;
  focusDate: YMD;
  /** 抓取時間（台灣時間 ISO）；判定以「檢視日期＋抓取時刻」為準 */
  capturedAtIso: string;
  activeRoster: readonly PublicRosterEntry[];
  mergedSlots: readonly MergedDutySlot[];
  nightPasses: readonly LeaveRecord[];
  nightStays: readonly LeaveRecord[];
  dutyNightOutBans: readonly DutyNightOutBan[];
  /** 連長填的簡訊事由（LR_假單ID → 事由） */
  smsNotes?: ReadonlyMap<string, string>;
  /** 幹部可讀之假單（只用來判斷零碎時數／半日，不讀事由） */
  leaveRequests?: readonly LeaveRequest[];
}): string {
  const unit = (opts.unitName ?? '').trim() || DEFAULT_UNIT_NAME;
  const focus = opts.focusDate;
  const clock = opts.capturedAtIso.slice(11, 16) || '00:00';
  const capMs = Date.parse(`${focus}T${clock}:00+08:00`);

  const active = opts.activeRoster.filter((r) => r.employmentStatus === 'ACTIVE');
  const rosterByPid = new Map(active.map((r) => [r.personId, r]));
  const reqByCalId = new Map((opts.leaveRequests ?? []).filter((r) => r.status === 'APPROVED').map((r) => [`LR_${r.id}`, r]));

  const onLeave = new Map<string, Named>();
  const onOfficial = new Map<string, Named>();
  const onHourly = new Map<string, Named>();
  const groups = new Map<string, LeaveGroup>();
  const departs = new Map<string, ClockGroup>();
  const returns = new Map<string, ClockGroup>();
  const addClock = (m: Map<string, ClockGroup>, iso: string, p: Named & { personId: string }) => {
    const c = hhmm(iso);
    const g = m.get(c) ?? { clock: c, people: new Map() };
    g.people.set(p.personId, p);
    m.set(c, g);
  };

  for (const s of opts.mergedSlots) {
    const person = rosterByPid.get(s.personId);
    if (s.mode !== 'LEAVE' || !person) continue;
    const named = { personId: s.personId, personDisplayName: person.personDisplayName, rankTier: person.rankTier };
    const startDate = s.leaveStartDate ?? s.startAt?.slice(0, 10) ?? '';
    const endDate = s.leaveEndDate ?? s.endAt?.slice(0, 10) ?? startDate;
    if (!startDate || !endDate) continue;
    const hasTimes = Boolean(s.startAt && s.endAt);
    const startMs = hasTimes ? Date.parse(s.startAt!) : 0;
    const endMs = hasTimes ? Date.parse(s.endAt!) : 0;

    // 當日○○休／○○收：只列抓取時間之後還沒發生的
    if (hasTimes && s.startAt!.slice(0, 10) === focus && startMs > capMs) addClock(departs, s.startAt!, named);
    if (hasTimes && s.endAt!.slice(0, 10) === focus && endMs > capMs) addClock(returns, s.endAt!, named);

    const nowAway = hasTimes ? startMs <= capMs && capMs < endMs : startDate <= focus && focus <= endDate;
    if (!nowAway) continue;
    const official = isOfficialOn(s, focus) || reqByCalId.get(s.id)?.leaveType === 'OFFICIAL';
    const { kind, amount } = classify(s, reqByCalId.get(s.id));
    (official ? onOfficial : kind === 0 ? onHourly : onLeave).set(s.personId, named);
    const span = kind === 2 || !hasTimes
      ? `${toRoc(startDate)}-${toRoc(endDate)}`
      : `${toRoc(s.startAt!)} ${hhmm(s.startAt!)}-${toRoc(s.endAt!)} ${hhmm(s.endAt!)}`;
    const heading = `${fmtNum(amount)}${kind === 0 ? '時' : '日'}${official ? '洽公' : '休假'}（${span}）`;
    const key = `${official}|${kind}|${amount}|${span}`;
    const g = groups.get(key) ?? { official, tierOrder: kind, duration: amount, startSort: s.startAt ?? startDate, heading, people: [] };
    const note = opts.smsNotes?.get(s.id);
    if (!g.people.some((x) => x.personDisplayName === named.personDisplayName)) {
      g.people.push({ ...named, note: note ? `（臨時請假：${note}）` : official && s.officialReason ? `（${s.officialReason}）` : '' });
    }
    groups.set(key, g);
  }

  const leaveNow = active.filter((p) => onLeave.has(p.personId));
  const officialNow = active.filter((p) => onOfficial.has(p.personId) && !onLeave.has(p.personId));
  const hourlyNow = active.filter((p) => onHourly.has(p.personId) && !onLeave.has(p.personId) && !onOfficial.has(p.personId));
  const inCamp = active.filter((p) => !onLeave.has(p.personId) && !onOfficial.has(p.personId) && !onHourly.has(p.personId));
  const lines: string[] = [
    `${unit}（${toRoc(focus)}）`,
    '',
    `應到：${tierCounts(active)}`,
    `實到：${tierCounts(inCamp)}`,
    `休假：${tierCounts(leaveNow)}`,
    ...(hourlyNow.length ? [`時休假：${tierCounts(hourlyNow)}`] : []),
    ...(officialNow.length ? [`洽公：${tierCounts(officialNow)}`] : []),
  ];
  const block = (title: string, people: readonly Named[]) => {
    lines.push('');
    lines.push(title);
    for (const p of byRank(people)) lines.push(p.personDisplayName + ((p as { note?: string }).note ?? ''));
  };

  const sorted = [...groups.values()].sort((a, b) => a.tierOrder - b.tierOrder || a.duration - b.duration
    || a.startSort.localeCompare(b.startSort) || a.heading.localeCompare(b.heading));
  sorted.forEach((g, i) => block(`${seqNum(i)} ${g.heading}`, g.people));

  const toPeople = (rs: readonly LeaveRecord[]) => {
    const m = new Map<string, Named>();
    for (const r of rs) { const p = rosterByPid.get(r.personId); if (p) m.set(p.personId, p); }
    return [...m.values()];
  };
  const pass = toPeople(opts.nightPasses);
  const stay = toPeople(opts.nightStays);
  if (pass.length) block(`外散：${tierCounts(pass)}`, pass);
  if (stay.length) block(`外宿：${tierCounts(stay)}`, stay);

  const bans = opts.dutyNightOutBans.filter((b) => b.active && b.date === focus && rosterByPid.has(b.personId));
  if (bans.length) {
    lines.push('');
    lines.push('禁止外散宿：');
    const byReason = new Map<string, Named[]>();
    for (const b of bans) {
      const list = byReason.get(b.dutyReason) ?? [];
      if (!list.some((x) => x === rosterByPid.get(b.personId))) list.push(rosterByPid.get(b.personId)!);
      byReason.set(b.dutyReason, list);
    }
    [...byReason.entries()].sort(([a], [b]) => a.localeCompare(b, 'zh-Hant')).forEach(([reason, ps], i) => {
      if (i > 0) lines.push('');
      lines.push(`${reason}：${tierCounts(ps)}`);
      for (const p of byRank(ps)) lines.push(p.personDisplayName);
    });
  }

  const clockBlocks = (m: Map<string, ClockGroup>, verb: string) => {
    for (const g of [...m.values()].sort((a, b) => a.clock.localeCompare(b.clock))) {
      const ps = [...g.people.values()];
      block(`當日${g.clock}${verb}：${tierCounts(ps)}`, ps);
    }
  };
  clockBlocks(departs, '休');
  clockBlocks(returns, '收');

  lines.push('');
  lines.push(`抓取時間：${toRoc(focus)} ${clock}`);
  return lines.join('\n');
}
