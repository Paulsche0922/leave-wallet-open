import { useCallback, useEffect, useMemo, useState } from 'react';
import { collection, query, where } from 'firebase/firestore';
import { onSnapshot } from '../services/syncedSnapshot';
import { db } from '../config/firebase';
import { C } from '../services/collections';
import type { Personnel, SixTierRole, WeeklyScheduleEntry } from '../types/models';
import type { LeaveRequest, SwapRequest } from '../types/phase3Models';
import { can } from '../utils/rbacGuard';
import { needsLeaveTypeReport } from '../utils/autoLeaveFallbackEngine';
import { useAllSchedules, usePersonnelList } from './useLedger';
import { useAllLeaveRequests, useAllSwapRequests, usePersonLeaveRequests, usePersonSwapRequests } from './usePhase3Data';
import { useAllSeniorityRequests, usePersonSeniorityData } from './useCalendarAndCalculator';
import { buildUpdateFeed, type UpdateItem } from '../utils/updateFeedEngine';
import { NEWS_DAYS } from '../utils/newsList';
import { groupPending } from '../utils/dutyRange';
import {
  filterUnreadActivity, markActivitySeen as persistActivitySeen, readActivitySeen,
  useAllActivityNotices, usePersonActivityNotices,
} from '../services/activityNoticeService';
import { useNightOutBanProposals } from '../services/nightOutBanProposalService';
import { useEarlyReleases } from '../services/earlyReleaseService';
import { useAbsenceRequests } from '../services/absencePeriodService';
import { needsNightOutDayReview, useUpcomingNightOutDayApprovals } from '../services/nightOutDayApprovalService';
import { useUpcomingPendingDirectives } from '../services/nightOutDirectiveService';
import { useDateDutyNightOutBans, useUpcomingPendingDutyBans } from '../services/nightOutPolicyService';
import { todayTaipei } from '../utils/taipeiTime';
import { useAdvanceOffsets } from '../services/advanceOffsetService';
import { isSwapNotice, swapChangedMs, swapSeenKey } from '../components/duty/DutySwapNoticeCard';

export type BadgeRoute = 'news' | 'calendar' | 'review' | 'people' | 'duty';
export interface TileBadge { count: number; hint: string }

const seenKey = (uid: string) => `lw_seen_updates_${uid}`;
// 第一次使用：只提醒最近 7 天的消息，避免舊資料一次湧出
const readSeen = (uid: string) => Number(localStorage.getItem(seenKey(uid))) || Date.now() - 7 * 86400000;

const OWN_STATUSES = ['AWAITING_REPORT', 'PENDING_HR', 'REJECTED_BY_HR', 'PENDING_COMMANDER', 'APPROVED'];

function useOwnSchedules(personId: string, enabled: boolean): WeeklyScheduleEntry[] {
  const [data, setData] = useState<WeeklyScheduleEntry[]>([]);
  useEffect(() => {
    if (!enabled) { setData([]); return; }
    const q = query(collection(db, C.weeklySchedules), where('personId', '==', personId), where('status', 'in', OWN_STATUSES));
    return onSnapshot(q, (s) => setData(s.docs.map((d) => ({ id: d.id, ...d.data() }) as WeeklyScheduleEntry)), () => setData([]));
  }, [personId, enabled]);
  return data;
}

/**
 * 首頁大方塊右上角紅色數字提醒：
 * - 通知公告：我的休假被核定、剔退、調整、連長永久刪除、人員異動等「別人動過」的新消息（看過即清除）
 * - 行事曆：我要處理的事（待回報假別、被剔退要重送、同袍邀我換班）
 * - 簽核：輪到我審的單（初審／複審／外散宿管制呈報與禁止申請）
 * - 人事：待核定身分
 * - 連隊異動通知橫幅（連長／假參／值星／幹部）：人員異動、刪除請假、變更請假、核准請假
 */
export function useHomeBadges(opts: { uid: string; personId: string; roles: readonly SixTierRole[]; role: string; delegating: boolean }) {
  const { uid, personId, roles } = opts;
  const staff = can(roles, 'INITIAL_REVIEW');
  const isDuty = roles.includes('duty_officer') || roles.includes('duty_nco');
  const watchActivity = staff || isDuty;
  const canFinal = opts.role === 'commander' || (opts.role === 'manager' && opts.delegating);
  const today = todayTaipei();
  const pendingOffsets = useAdvanceOffsets(canFinal).filter((o) => o.status === 'PENDING').length;
  const pendingEarly = useEarlyReleases(canFinal).filter((r) => r.status === 'PENDING' && r.date >= today).length;
  const pendingAbsence = useAbsenceRequests(opts.role === 'commander').filter((r) => r.status === 'PENDING').length;
  const allSchedules = useAllSchedules(staff, false);
  const ownOnly = useOwnSchedules(personId, !staff);
  const myReqs = usePersonLeaveRequests(personId).data;
  const mySwaps = usePersonSwapRequests(personId);
  const myActivity = usePersonActivityNotices(personId, NEWS_DAYS);
  const allActivity = useAllActivityNotices(watchActivity);
  const allReqs = useAllLeaveRequests(staff).data;
  const swapWatcher = opts.role === 'hr' || isDuty;
  const allSwaps = useAllSwapRequests(staff || swapWatcher).data;
  const [swapSeen, setSwapSeen] = useState(() => Number(localStorage.getItem(swapSeenKey(uid))) || 0);
  const [activitySeen, setActivitySeen] = useState(() => readActivitySeen(uid));
  useEffect(() => {
    const f = () => setSwapSeen(Number(localStorage.getItem(swapSeenKey(uid))) || 0);
    const fa = () => setActivitySeen(readActivitySeen(uid));
    window.addEventListener('lw-swaps-seen', f);
    window.addEventListener('lw-activity-seen', fa);
    return () => { window.removeEventListener('lw-swaps-seen', f); window.removeEventListener('lw-activity-seen', fa); };
  }, [uid]);
  const seniority = useAllSeniorityRequests(staff).data;
  const people = usePersonnelList(can(roles, 'APPROVE_PROFILE')).data;
  const [seen, setSeen] = useState(() => readSeen(uid));
  const absence = usePersonSeniorityData(personId).record;

  // 外散宿待審核／通知：連長與假參看「每日名單＋勤務管制申請＋指定只能外散＋禁止外散宿提案」，管理者看每日名單
  const watchNightOut = opts.role === 'commander' || opts.role === 'manager' || opts.role === 'hr';
  const upcomingDayApprovals = useUpcomingNightOutDayApprovals(today, watchNightOut).list;
  const upcomingPendingBans = useUpcomingPendingDutyBans(today, opts.role === 'commander' || opts.role === 'hr');
  const upcomingPendingDirs = useUpcomingPendingDirectives(today, opts.role === 'commander' || opts.role === 'hr');
  const todayDutyBans = useDateDutyNightOutBans(today, watchNightOut).bans;
  const pendingBanProposals = useNightOutBanProposals(opts.role === 'commander' || opts.role === 'hr' ? { kind: 'pending' } : null).list;
  const nightOutDayTodo = useMemo(() => {
    if (!watchNightOut) return 0;
    const dates = new Set(upcomingDayApprovals.filter((a) => needsNightOutDayReview(a) || (opts.role === 'hr' && a.status === 'RETURNED')).map((a) => a.date));
    const todayAp = upcomingDayApprovals.find((a) => a.date === today);
    if (todayDutyBans.length > 0 && todayAp?.status !== 'APPROVED') dates.add(today);
    return dates.size;
  }, [watchNightOut, upcomingDayApprovals, todayDutyBans.length, today, opts.role]);
  const extraReqTodo = opts.role === 'commander' || opts.role === 'hr'
    ? pendingBanProposals.length + groupPending(upcomingPendingBans).length + upcomingPendingDirs.length
    : 0;
  const nightOutTodo = nightOutDayTodo + extraReqTodo;

  const activityUnread = useMemo(
    () => (watchActivity ? filterUnreadActivity(allActivity, uid, activitySeen) : []),
    [watchActivity, allActivity, uid, activitySeen],
  );

  const mySchedules = useMemo(
    () => (staff ? allSchedules.data.filter((s) => s.personId === personId) : ownOnly),
    [staff, allSchedules.data, ownOnly, personId],
  );
  const feed: UpdateItem[] = useMemo(
    () => buildUpdateFeed({ uid, personId, schedules: mySchedules, requests: myReqs, swaps: mySwaps, sinceMs: Math.max(seen, Date.now() - 3 * 86400000), absence, activityNotices: myActivity }),
    [uid, personId, mySchedules, myReqs, mySwaps, seen, absence, myActivity],
  );

  // 通知公告頁：同樣的來源往回看 2 週（看過的也留著）
  const history = useMemo(
    () => buildUpdateFeed({ uid, personId, schedules: mySchedules, requests: myReqs, swaps: mySwaps, sinceMs: Date.now() - NEWS_DAYS * 86400000, absence, activityNotices: myActivity }),
    [uid, personId, mySchedules, myReqs, mySwaps, absence, myActivity],
  );

  const badges = useMemo(() => {
    const out: Partial<Record<BadgeRoute, TileBadge>> = {};
    if (feed.length) out.news = { count: feed.length, hint: '有新消息，點開查看' };
    const todo = mySchedules.filter((s) => s.mode === 'LEAVE' && (needsLeaveTypeReport(s) || (s.status === 'REJECTED_BY_HR' && !s.voidedByCommander))).length
      + mySwaps.filter((w: SwapRequest) => w.status === 'AWAITING_COUNTERPARTY' && (
        (w.targetPersonId === personId && !w.counterpartyConfirmedByUid) || (w.requesterPersonId === personId && w.requesterConfirmed === false)
        || (w.requesterConfirmed !== false && !!w.counterpartyConfirmedByUid))).length;
    if (todo) out.calendar = { count: todo, hint: '有待你處理的假單' };
    if (staff) {
      const st = (x: { status: string }) => x.status === 'PENDING_HR' || (canFinal && x.status === 'PENDING_COMMANDER');
      const otherCount = allSchedules.data.filter(st).length + allReqs.filter((r: LeaveRequest) => st(r) || (opts.role === 'commander' && r.status === 'AWAITING_BATTALION')).length
        + allSwaps.filter(st).length + seniority.filter(st).length + pendingOffsets + pendingEarly + pendingAbsence;
      const n = otherCount + nightOutTodo;
      if (n) {
        const hint = nightOutTodo > 0 && otherCount === 0 ? '外散宿待確認' : nightOutTodo > 0 ? '待審核／含外散宿' : '待審核';
        out.review = { count: n, hint };
      }
    }
    const pendingProfiles = people.filter((p: Personnel) => p.employmentStatus === 'ACTIVE' && p.approvalStatus !== 'APPROVED').length;
    if (swapWatcher) {
      const t = todayTaipei();
      const n = allSwaps.filter((w: SwapRequest) => isSwapNotice(w, t) && swapChangedMs(w) > swapSeen).length;
      if (n) out.duty = { count: n, hint: '有新的換班／代班' };
    }
    if (pendingProfiles) out.people = { count: pendingProfiles, hint: '待核定身分' };
    return out;
  }, [feed, mySchedules, mySwaps, personId, staff, canFinal, pendingOffsets, pendingEarly, pendingAbsence, allSchedules.data, allReqs, allSwaps, seniority, people, opts.role, nightOutTodo, swapWatcher, swapSeen]);

  const markSeen = useCallback(() => {
    const now = Date.now();
    localStorage.setItem(seenKey(uid), String(now));
    setSeen(now);
  }, [uid]);

  const markActivityRead = useCallback(() => {
    persistActivitySeen(uid);
    setActivitySeen(Date.now());
  }, [uid]);

  const pendingReports = useMemo(() => mySchedules.filter(needsLeaveTypeReport), [mySchedules]);
  return {
    badges, feed, history, markSeen, pendingReports,
    activityNotices: allActivity, activityUnreadCount: activityUnread.length, markActivityRead,
  };
}
