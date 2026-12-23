import type { Punishment, YMD } from '../types/models';
import {
  isPolicyActiveOnDate, resolveNightOutIdentityGroup, stricterBanLevel,
  type CommanderNightOutPolicy, type DutyNightOutBan,
} from './nightOutEligibilityEngine';
import type { PersonProfile } from '../types/models';
import { addDaysYmd } from './taipeiTime';

export interface Restriction { key: string; title: string; when: string; why: string }

const md = (d: YMD) => `${Number(d.slice(5, 7))}/${Number(d.slice(8))}`;
const span = (today: YMD, start: YMD, end: YMD) => (start > today ? `${md(start)} ～ ${md(end)}` : `到 ${md(end)} 為止`);

/** 本人目前被限制的事（禁足、禁止外散宿），首頁置頂大字提醒用 */
export function myRestrictions(opts: {
  today: YMD;
  punishments: readonly Punishment[];
  dutyBan: DutyNightOutBan | null;
  policy: CommanderNightOutPolicy | null;
  profile: Pick<PersonProfile, 'rankTier' | 'serviceType'>;
}): Restriction[] {
  const { today, dutyBan, policy } = opts;
  const out: Restriction[] = [];
  for (const p of opts.punishments) {
    if (p.status !== 'ACTIVE') continue;
    if (p.type === 'CONFINEMENT') {
      const left = (p.days ?? 0) - p.executedDays;
      if (left <= 0) continue;
      const end = addDaysYmd(p.startDate, left - 1);
      if (end >= today) out.push({ key: p.id, title: '你被禁足（禁假）', when: span(today, p.startDate, end), why: p.reason });
    }
    if (p.type === 'BAN_NIGHTOUT' && p.endDate && p.endDate >= today) {
      out.push({ key: p.id, title: '你被禁止外散宿', when: span(today, p.startDate, p.endDate), why: p.reason });
    }
  }
  if (dutyBan?.active) out.push({ key: 'duty', title: '今晚禁止外散宿', when: `今天 ${md(today)}`, why: dutyBan.dutyReason });
  if (policy && isPolicyActiveOnDate(policy, today)) {
    const level = stricterBanLevel(policy.unitBanLevel, policy.groupBanLevels[resolveNightOutIdentityGroup(opts.profile)]);
    if (level !== 'NONE') {
      out.push({ key: 'policy', title: level === 'BAN_ALL' ? '全連管制：禁止外散宿' : '全連管制：禁止外宿', when: span(today, policy.startDate, policy.endDate), why: policy.reason });
    }
  }
  return out;
}
