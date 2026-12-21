import type { LeaveType, YMD } from '../types/models';
import { addDaysYmd, isValidYmd } from './taipeiTime';

/**
 * 婚、喪、產、產檢、陪產「依事件」假別（SPEC §5.2、§5.6 依事件期限）：
 * 申請時必填事件日期（結婚日、親屬亡故日、分娩日／預產期），喪假另選親屬關係；
 * 依規定期限檢查請假日期，並在申請頁顯示引導與「最晚請到哪天」。
 */
export const EVENT_LEAVE_TYPES: readonly LeaveType[] = ['MARRIAGE', 'BEREAVEMENT', 'MATERNITY', 'PRENATAL', 'PATERNITY'];
export const isEventLeave = (t: LeaveType) => EVENT_LEAVE_TYPES.includes(t);

export type BereavementRelation = 'PARENT_SPOUSE' | 'STEP_INLAW_CHILD' | 'GRAND_SIBLING';
export const BEREAVEMENT_RELATIONS: { key: BereavementRelation; label: string; days: number }[] = [
  { key: 'PARENT_SPOUSE', label: '父母、配偶', days: 15 },
  { key: 'STEP_INLAW_CHILD', label: '繼父母、配偶的父母、子女', days: 10 },
  { key: 'GRAND_SIBLING', label: '曾祖父母、祖父母、配偶的祖父母、配偶的繼父母、兄弟姊妹', days: 5 },
];
export const relationOf = (k: string | null | undefined) => BEREAVEMENT_RELATIONS.find((r) => r.key === k) ?? null;

export interface EventLeaveGuide { dateLabel: string; dateHint: string; rules: string[] }
export const EVENT_LEAVE_GUIDE: Record<string, EventLeaveGuide> = {
  MARRIAGE: {
    dateLabel: '結婚日',
    dateHint: '填結婚登記日（或依人事單位認定的結婚日）',
    rules: [
      '婚假 14 日，可分次請（可按小時計，累計 8 小時算 1 天）',
      '志願役：結婚日前 10 天起 3 個月內請完；特殊事由經核准可延到 1 年',
      '義務役常備兵、補充兵：原則上結婚登記日起 1 個月內請完',
      '放假的紀念日、節日、例假日不扣',
    ],
  },
  BEREAVEMENT: {
    dateLabel: '親屬亡故日',
    dateHint: '填過世那一天，並選是你的什麼親屬',
    rules: ['依親屬關係給 15／10／5 日', '從亡故日起 100 天內請完，可以分次請'],
  },
  MATERNITY: {
    dateLabel: '分娩日（還沒生就填預產期）',
    dateHint: '生產後請改成實際分娩日',
    rules: ['產假原則一次請完', '符合條件可在分娩前提前請，最多 21 天', '放假的紀念日、節日、例假日不扣'],
  },
  PRENATAL: {
    dateLabel: '預產期',
    dateHint: '填醫院給的預產期',
    rules: ['產檢假 8 日，懷孕期間可分次請（可按小時計，累計 8 小時算 1 天）', '要在預產期之前請', '116 年（2027）起沒請完的可併入產假', '放假的紀念日、節日、例假日不扣'],
  },
  PATERNITY: {
    dateLabel: '配偶分娩日（還沒生就填預產期）',
    dateHint: '陪產檢填預產期；陪產填實際分娩日',
    rules: [
      '可分次請（可按小時計，累計 8 小時算 1 天）',
      '陪產檢：配偶懷孕期間陪同產檢',
      '陪產：要在分娩當日及前後合計 15 日內請完（國軍規定，含例假日；公務人員是 30 日，不適用）',
      '放假的紀念日、節日、例假日不扣',
    ],
  },
};

const addMonths = (d: YMD, n: number): YMD => {
  const [y, m, day] = d.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, day));
  return t.toISOString().slice(0, 10);
};

/** 最晚請到哪天（顯示用）；沒有明確期限回傳 null */
export function eventDeadline(t: LeaveType, eventDate: YMD | null | undefined, serviceType?: string | null): YMD | null {
  if (!eventDate || !isValidYmd(eventDate)) return null;
  if (t === 'MARRIAGE') return addDaysYmd(addMonths(eventDate, serviceType === 'CONSCRIPT' ? 1 : 3), -1);
  if (t === 'PATERNITY') return addDaysYmd(eventDate, 14);
  if (t === 'BEREAVEMENT') return addDaysYmd(eventDate, 99);
  if (t === 'PRENATAL') return eventDate;
  return null;
}

export interface EventLeaveCheckInput {
  leaveType: LeaveType; startDate: YMD; endDate: YMD; days: number;
  eventDate?: YMD | null; eventRelation?: string | null;
  /** 役別：義務役婚假原則 1 個月內請完 */
  serviceType?: string | null;
}

/** 依事件假別檢查：必填事件日期、喪假親屬關係、請假日期是否在期限內 */
export function checkEventLeave(i: EventLeaveCheckInput): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isEventLeave(i.leaveType)) return { errors, warnings };
  const g = EVENT_LEAVE_GUIDE[i.leaveType];
  const label = { MARRIAGE: '婚假', BEREAVEMENT: '喪假', MATERNITY: '產假', PRENATAL: '產檢假', PATERNITY: '陪產檢及陪產假' }[i.leaveType as string] ?? '';
  if (!i.eventDate || !isValidYmd(i.eventDate)) {
    errors.push(`${label}要先填「${g.dateLabel}」`);
    return { errors, warnings };
  }
  const ev = i.eventDate;
  if (i.leaveType === 'MARRIAGE') {
    if (i.startDate < addDaysYmd(ev, -10)) errors.push(`婚假最早只能從結婚日前 10 天（${addDaysYmd(ev, -10)}）開始請`);
    const m3 = addDaysYmd(addMonths(ev, 3), -1);
    const y1 = addDaysYmd(addMonths(ev, 12), -1);
    if (i.endDate > y1) errors.push(`婚假最晚要在結婚後 1 年內（${y1} 前）請完`);
    else if (i.serviceType === 'CONSCRIPT') {
      const m1 = addDaysYmd(addMonths(ev, 1), -1);
      if (i.endDate > m1) warnings.push(`義務役婚假原則上要在結婚登記日起 1 個月內（${m1} 前）請完，超過需專案核准`);
    } else if (i.endDate > m3) warnings.push(`婚假超過結婚後 3 個月（${m3}），需專案核准`);
  }
  if (i.leaveType === 'BEREAVEMENT') {
    const rel = relationOf(i.eventRelation);
    if (!rel) errors.push('喪假要選「是你的什麼親屬」');
    else if (i.days > rel.days) errors.push(`${rel.label}的喪假是 ${rel.days} 日，本次請 ${i.days} 日超過了`);
    if (i.startDate < ev) errors.push('喪假要從親屬亡故日當天或之後開始請');
    const dl = addDaysYmd(ev, 99);
    if (i.endDate > dl) errors.push(`喪假要在亡故日起 100 天內（${dl} 前）請完`);
  }
  if (i.leaveType === 'PRENATAL' && i.startDate > ev) errors.push(`產檢假要在預產期（${ev}）之前請`);
  if (i.leaveType === 'MATERNITY' && i.startDate < addDaysYmd(ev, -21)) errors.push(`產假最多只能在分娩前 21 天（${addDaysYmd(ev, -21)}）開始請`);
  if (i.leaveType === 'PATERNITY' && i.endDate > addDaysYmd(ev, 14)) errors.push(`陪產假要在分娩當日及前後合計 15 日內請完（最晚 ${addDaysYmd(ev, 14)}）`);
  return { errors, warnings };
}
