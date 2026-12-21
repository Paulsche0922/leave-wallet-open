import type { LeaveRequest } from '../types/models';

export function isReviewFragment(r: LeaveRequest) {
  return r.fractionalHours > 0 && r.days === 0 && !r.requiresBattalionApproval && !r.punishmentOffset
    && (r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER');
}

export function fragmentKey(r: LeaveRequest) {
  return JSON.stringify([r.personId, r.year, r.status, r.leaveType, r.startAt.slice(11,16), r.endAt.slice(11,16),
    r.fractionalHours, r.reason, r.dutyDeputyId, r.ritualNoticeYear, r.ritualName, r.ritualRelation, r.ritualTribe]);
}

export function fragmentProjects(requests: readonly LeaveRequest[]) {
  const people = new Map<string, Map<string, LeaveRequest[]>>();
  for (const r of requests) {
    if (!isReviewFragment(r)) continue;
    const groups = people.get(r.personId) ?? new Map<string, LeaveRequest[]>();
    people.set(r.personId, groups);
    const key = fragmentKey(r);
    const rows = groups.get(key) ?? [];
    rows.push(r);
    groups.set(key, rows);
  }
  return Array.from(people, ([personId, groups]) => ({
    personId, groups: Array.from(groups.values(), rows => rows.sort((a,b) => a.startAt.localeCompare(b.startAt))),
  }));
}
