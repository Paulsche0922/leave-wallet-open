import {
  BookOpen, Calculator, CalendarRange, CalendarSearch, CheckSquare, ChevronLeft, ChevronRight, ClipboardList, ListChecks, LogOut, Moon, Scale, Settings,
  ShieldCheck, Users,
  Bell,
} from 'lucide-react';
import HonorCelebration, { HonorBoardCard } from './components/hub/HonorCelebration';
import NewsPage from './components/hub/NewsPage';
import { useEffect, type ReactNode } from 'react';
import { useSession } from './hooks/useSession';
import { go, useHashRoute, type Route } from './hooks/useHashRoute';
import { can, type Capability } from './utils/rbacGuard';
import { logoutAndClear } from './services/logoutAndClear';
import { ROLE_LABELS } from './constants/leaveTypes';
import { Button, Notice } from './components/ui';
import LoginPage from './components/auth/LoginPage';
import ActivatePage from './components/auth/ActivatePage';
import WalletPage from './components/wallet/WalletPage';
import TodayNightOutPage from './components/nightout/TodayNightOutPage';
import UnitCalendarPage from './components/calendar/UnitCalendarPage';
import ComfortCalculatorPage from './components/calculator/ComfortCalculatorPage';
import ApprovalWorkbenchPage from './components/hr/ApprovalWorkbenchPage';
import RulesPage from './components/commander/RulesPage';
import DutyPage from './components/duty/DutyPage';
import HrHubPage from './components/hub/HrHubPage';
import CommanderHubPage from './components/hub/CommanderHubPage';
import HomeLauncher from './components/hub/HomeLauncher';
import UpdatesFeed from './components/hub/UpdatesFeed';
import { useHomeBadges } from './hooks/useHomeBadges';
import CarryoverAutoRunner from './components/hr/CarryoverAutoRunner';
import RitualYearReminder from './components/hub/RitualYearReminder';
import OverdueAutoDeductRunner from './components/hr/OverdueAutoDeductRunner';
import RollcallMasterRunner, { isRollcallStaff } from './components/rollcall/RollcallMasterRunner';
import MyProfileCard from './components/hub/MyProfileCard';
import RollcallSyncBackfillRunner from './components/rollcall/RollcallSyncBackfillRunner';
import ReportDeadlineAlert from './components/leave/ReportDeadlineAlert';
import DailyLeaveBoardPage from './components/hr/DailyLeaveBoardPage';
import AwayRosterPage from './components/roster/AwayRosterPage';
import PublicAwayRunner from './components/roster/PublicAwayRunner';
import UpdateBanner from './components/UpdateBanner';
import AbsenceRequestBanner from './components/hub/AbsenceRequestBanner';
import EarlyReleaseCelebration from './components/hub/EarlyReleaseCelebration';
import PushCard, { PushWiring } from './components/hub/PushCard';
import EarlyReleaseBanner from './components/hub/EarlyReleaseBanner';
import DischargeHomeBanner from './components/hub/DischargeHomeBanner';
import MyRestrictionAlert from './components/hub/MyRestrictionAlert';
import ReturnReportPage from './components/returns/ReturnReportPage';
import MyReturnCards from './components/returns/MyReturnCards';
import { setAdvanceOffsetScope } from './services/advanceOffsetService';
import { personName } from './hooks/useLedger';

interface NavItem { route: Route; label: string; desc: string; icon: ReactNode; tone: string; cap: Capability }

/** 首頁大方塊 9 項：所有人（請假申請、存摺、外散外宿、計算機、規則）＋值星（值星看板）＋幹部（簽核、人事、連長設定） */
const NAV: NavItem[] = [
  { route: 'calendar', label: '請假申請', desc: '要請假、回報假別、換班都在這', icon: <CalendarRange size={26} />, tone: 'bg-sky-600 text-white ring-sky-700', cap: 'VIEW_OWN_WALLET' },
  { route: 'wallet', label: '存摺', desc: '只用來看：假還剩多少、休過哪些', icon: <BookOpen size={26} />, tone: 'bg-emerald-50 text-emerald-950 ring-emerald-200', cap: 'VIEW_OWN_WALLET' },
  { route: 'news', label: '通知公告', desc: '最近 2 週的通知', icon: <Bell size={26} />, tone: 'bg-rose-600 text-white ring-rose-700', cap: 'VIEW_OWN_WALLET' },
  { route: 'returns', label: '返營回報', desc: '回到營區按一下', icon: <CheckSquare size={26} />, tone: '', cap: 'VIEW_OWN_WALLET' }, // 首頁用整條大按鈕
  { route: 'nightout', label: '外散外宿', desc: '今晚可不可以出去', icon: <Moon size={26} />, tone: 'bg-indigo-50 text-indigo-950 ring-indigo-200', cap: 'VIEW_OWN_WALLET' },
  { route: 'calculator', label: '計算機', desc: '慰假天數試算', icon: <Calculator size={26} />, tone: 'bg-amber-50 text-amber-950 ring-amber-200', cap: 'VIEW_OWN_WALLET' },
  { route: 'rules', label: '規則', desc: '休假規定查詢', icon: <Scale size={26} />, tone: 'bg-stone-50 text-stone-900 ring-stone-200', cap: 'VIEW_OWN_WALLET' },
  { route: 'duty', label: '值星看板', desc: '今日放收假與在營', icon: <ShieldCheck size={26} />, tone: 'bg-teal-50 text-teal-950 ring-teal-200', cap: 'VIEW_DUTY_BOARD' },
  { route: 'review', label: '簽核', desc: '審核假單與週表', icon: <CheckSquare size={26} />, tone: 'bg-rose-50 text-rose-950 ring-rose-200', cap: 'INITIAL_REVIEW' },
  { route: 'daily', label: '今天全連假況', desc: '誰請假、時間、事由，可篩選', icon: <CalendarSearch size={26} />, tone: '', cap: 'VIEW_ALL_WALLETS' }, // 首頁用整條大按鈕，不放方塊
  { route: 'away', label: '休假、洽公名冊', desc: '本週誰休假、誰洽公、休幾天', icon: <ListChecks size={26} />, tone: '', cap: 'VIEW_OWN_WALLET' }, // 同上，所有人都看得到
  { route: 'people', label: '人事', desc: '名冊、密碼重設、匯入、離退', icon: <Users size={26} />, tone: 'bg-violet-50 text-violet-950 ring-violet-200', cap: 'VIEW_ALL_WALLETS' },
  { route: 'admin', label: '連長設定', desc: '權限、密碼重設、處罰、對應', icon: <Settings size={26} />, tone: 'bg-orange-50 text-orange-950 ring-orange-200', cap: 'MANAGE_ROLES' },
];

/** 舊網址（合併前的選單）自動轉到新位置，書籤與舊連結照樣能用 */
const LEGACY: Partial<Record<Route, [Route, string | null]>> = {
  views: ['wallet', null], roster: ['people', 'roster'], separation: ['people', 'separation'],
  import: ['people', 'import'], history: ['people', 'import'], carryover: ['people', 'carryover'],
  punish: ['admin', 'punish'], mapping: ['admin', 'mapping'],
};

export default function App() {
  const session = useSession();
  const { route, param } = useHashRoute();
  useEffect(() => {
    const to = LEGACY[route];
    if (to) window.location.replace(`#/${to[0]}${to[1] ? `/${to[1]}` : ''}`);
  }, [route]);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [route]);

  // 開通過程中 Auth 狀態會變動（建立帳號 → 綁定），保持同一個開通頁實例避免表單狀態遺失
  // 邀請連結 …/#/activate/開通碼：點開就是首次開通頁，開通碼自動帶入
  if (route === 'activate' && session.status !== 'ready' && session.status !== 'disabled') return <ActivatePage presetCode={param} />;
  // 慰假計算機支援免登入獨立試算（不綁定帳號、不寫入資料庫）
  if (route === 'calculator' && session.status === 'signedOut') return <ComfortCalculatorPage session={null} />;
  if (session.status === 'loading') return <Splash>載入中…</Splash>;
  if (session.status === 'signedOut') return <LoginPage />;
  if (session.status === 'needsActivation' && sessionStorage.getItem('lw_reset_busy')) return <div className="grid min-h-screen place-items-center text-lg font-black text-stone-700">設定新密碼中…</div>;
  if (session.status === 'needsActivation') return <ActivatePage resume />;
  if (session.status === 'disabled') {
    return <Splash><Notice tone="red" title="帳號已停用">請洽連長或假參。</Notice><Button variant="secondary" className="mt-4" onClick={() => logoutAndClear()}>登出</Button></Splash>;
  }
  if (!session.person || !session.account) return <Splash>讀取人員資料中…</Splash>;

  return <SignedIn session={session} route={route} param={param} />;
}

function SignedIn({ session, route, param }: { session: ReturnType<typeof useSession>; route: Route; param: string | null }) {
  // 預假折抵：幹部看全連、其他人只看自己（render 時先設定，子元件訂閱時就用對的範圍）
  setAdvanceOffsetScope(['commander', 'manager', 'sub_manager', 'hr'].includes(session.account!.role), session.account!.personId);
  const notes = useHomeBadges({
    uid: session.account!.uid, personId: session.account!.personId, roles: session.roles,
    role: session.account!.role, delegating: session.config.commanderDelegating,
  });
  const roles = session.roles;
  const items = NAV.filter((n) => can(roles, n.cap));
  // 舊網址 #/requests 與 #/schedule 自動導向整合後之單一月行事曆入口
  const normalizedRoute: Route = (route === 'requests' || route === 'schedule' || route === 'swaps') ? 'calendar' : (LEGACY[route]?.[0] ?? route);
  const legacyIntent = route === 'requests' ? 'leave' : route === 'schedule' ? 'schedule' : null;
  const current = items.find((n) => n.route === route) ?? items.find((n) => n.route === normalizedRoute) ?? null;
  const ctx = { session, param };

  return (
    <div className="mx-auto min-h-screen max-w-3xl pb-10">
      <header className="sticky top-0 z-30 bg-brand-800 text-white shadow">
        <UpdateBanner />
        <div className="flex items-center justify-between px-4 pt-3">
          <div>
            <div className="flex items-center gap-1.5 text-lg font-black"><ClipboardList size={20} />休假存摺</div>
            <div className="text-xs text-brand-100">
              {personName(session.person)}・{roles.map((r) => ROLE_LABELS[r]).join('＋')}
            </div>
          </div>
          <button aria-label="登出" className="tap flex items-center gap-1 rounded-xl px-2 text-sm text-brand-100" onClick={() => logoutAndClear()}>
            <LogOut size={18} />登出
          </button>
        </div>
        {current ? (
          <div className="flex items-center gap-2 px-3 py-2.5">
            <button type="button" onClick={() => go('home')} aria-label="回首頁"
              className="tap relative flex items-center gap-0.5 rounded-full bg-brand-700 pl-2 pr-3.5 text-sm font-bold text-brand-50">
              <ChevronLeft size={18} />首頁
              {Object.keys(notes.badges).some((k) => k !== current.route) && <span className="absolute -right-0.5 -top-0.5 h-3 w-3 rounded-full bg-red-500 ring-2 ring-brand-800" aria-label="首頁有新提醒" />}
            </button>
            <span className="flex items-center gap-1.5 text-base font-black [&>svg]:h-5 [&>svg]:w-5">{current.icon}{current.label}</span>
          </div>
        ) : <div className="h-3" />}
      </header>
      <main className="space-y-4 p-3 sm:p-4">
        {(!current || current.route === 'calendar' || current.route === 'nightout') && session.person && <MyRestrictionAlert person={session.person} />}
        {current?.route !== 'returns' && session.person && <MyReturnCards uid={session.account!.uid} personId={session.person.personId} urgentOnly />}
        <PushWiring uid={session.account!.uid} />
        <EarlyReleaseCelebration uid={session.account!.uid} />
        <HonorCelebration uid={session.account!.uid} myPersonId={session.person?.personId ?? null} />
        {(session.account!.role === 'commander' || (session.account!.role === 'manager' && session.config.commanderDelegating)) && (
          <>{session.account!.role === 'commander' && <CarryoverAutoRunner uid={session.account!.uid} rules={session.rules} />}<OverdueAutoDeductRunner uid={session.account!.uid} role={session.account!.role} delegating={session.config.commanderDelegating} rules={session.rules} /><RollcallSyncBackfillRunner /></>
        )}
        {['commander', 'manager', 'hr'].includes(session.account!.role) && <PublicAwayRunner uid={session.account!.uid} />}
        {can(roles, 'VIEW_DUTY_BOARD') && <RollcallMasterRunner staff={isRollcallStaff(session.account!.role)} autoJoinUid={['commander', 'manager', 'hr'].includes(session.account!.role) ? session.account!.uid : null} />}
        {!current && (
          <button type="button" onClick={() => go('returns')} data-testid="home-return-report"
            className="flex min-h-[80px] w-full items-center gap-3 rounded-2xl bg-emerald-700 px-4 text-left text-white shadow-md active:scale-[0.99]">
            <span className="text-3xl">🏠</span>
            <span className="flex-1"><span className="block text-xl font-black">返營回報</span><span className="block text-sm font-semibold text-emerald-50">收假、外散宿回到營區按這裡</span></span>
            <ChevronRight size={22} />
          </button>
        )}
        {!current && <PushCard uid={session.account!.uid} />}
        {!current && <AbsenceRequestBanner role={session.account!.role} uid={session.account!.uid} />}
        {!current && <EarlyReleaseBanner uid={session.account!.uid} canApprove={session.account!.role === 'commander' || (session.account!.role === 'manager' && session.config.commanderDelegating)} />}
        {!current && session.person && <DischargeHomeBanner person={session.person} uid={session.account!.uid} rules={session.rules} />}
        {!current && session.account!.role === 'hr' && <RitualYearReminder uid={session.account!.uid} />}
        {!current && can(roles, 'VIEW_ALL_WALLETS') && (
          <button type="button" onClick={() => go('daily')} data-testid="home-daily-board"
            className="flex min-h-[72px] w-full items-center gap-3 rounded-2xl bg-brand-800 px-4 text-left text-white shadow-md active:scale-[0.99]">
            <CalendarSearch size={28} />
            <span className="flex-1"><span className="block text-lg font-black">今天全連假況</span><span className="block text-sm font-semibold text-brand-100">誰請假、時間、事由，可篩選</span></span>
            <ChevronRight size={22} />
          </button>
        )}
        {!current && (
          <button type="button" onClick={() => go('away')} data-testid="home-away-roster"
            className="flex min-h-[72px] w-full items-center gap-3 rounded-2xl bg-sky-800 px-4 text-left text-white shadow-md active:scale-[0.99]">
            <ListChecks size={28} />
            <span className="flex-1"><span className="block text-lg font-black">休假、洽公名冊</span><span className="block text-sm font-semibold text-sky-100">本週誰休假、誰洽公、休幾天</span></span>
            <ChevronRight size={22} />
          </button>
        )}
        {!current && <ReportDeadlineAlert entries={notes.pendingReports} />}
        {!current && <HonorBoardCard />}
        {!current && <HomeLauncher items={items.filter((n) => n.route !== 'daily' && n.route !== 'away' && n.route !== 'returns')} badges={notes.badges} newsCount={notes.feed.length} uid={session.account!.uid} activityNotices={notes.activityNotices} activityUnreadCount={notes.activityUnreadCount} onMarkActivityRead={notes.markActivityRead} />}
        {!current && session.person && <MyProfileCard person={session.person} uid={session.account!.uid} />}
        {current?.route === 'wallet' && <UpdatesFeed feed={notes.feed} markSeen={notes.markSeen} />}
        {current?.route === 'wallet' && <WalletPage {...ctx} />}
        {current?.route === 'news' && <PushCard full uid={session.account!.uid} />}
        {current?.route === 'news' && <NewsPage personal={notes.history} markSeen={notes.markSeen} />}
        {current?.route === 'nightout' && <TodayNightOutPage {...ctx} />}
        {current?.route === 'calendar' && <UnitCalendarPage key={route === 'swaps' ? 'swaps' : (legacyIntent ?? 'calendar')} {...ctx} initialIntent={legacyIntent} initialView={route === 'swaps' ? 'swaps' : undefined} />}
        {current?.route === 'calculator' && <ComfortCalculatorPage {...ctx} />}
        {current?.route === 'duty' && <DutyPage {...ctx} />}
        {current?.route === 'review' && <ApprovalWorkbenchPage {...ctx} />}
        {current?.route === 'daily' && <DailyLeaveBoardPage {...ctx} />}
        {current?.route === 'returns' && <ReturnReportPage {...ctx} />}
        {current?.route === 'away' && <AwayRosterPage {...ctx} />}
        {current?.route === 'people' && <HrHubPage {...ctx} />}
        {current?.route === 'admin' && <CommanderHubPage {...ctx} />}
        {current?.route === 'rules' && <RulesPage {...ctx} />}
      </main>
    </div>
  );
}

function Splash({ children }: { children: ReactNode }) {
  return <div className="flex min-h-screen flex-col items-center justify-center p-6 text-stone-600">{children}</div>;
}

export interface PageProps {
  session: ReturnType<typeof useSession>;
  param: string | null;
}
