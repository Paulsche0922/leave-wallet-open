import { useState, type ReactNode } from 'react';
import { Bell, ChevronRight } from 'lucide-react';
import ChangePasswordButton from '../auth/ChangePasswordButton';
import { go, type Route } from '../../hooks/useHashRoute';
import type { ActivityNotice } from '../../services/activityNoticeService';
import { Sheet } from '../ui';
import ActivityNoticesCard from './ActivityNoticesCard';

export interface LauncherItem { route: Route; label: string; desc: string; icon: ReactNode; tone: string }
export interface LauncherBadge { count: number; hint: string }

/** 首頁大方塊：點一下進入該功能頁；有新消息或待辦時右上角亮紅色數字、方塊加紅框 */
export default function HomeLauncher({
  items, badges = {}, newsCount = 0, uid = '', activityNotices = [], activityUnreadCount = 0, onMarkActivityRead,
}: {
  items: readonly LauncherItem[];
  badges?: Partial<Record<string, LauncherBadge>>;
  newsCount?: number;
  uid?: string;
  activityNotices?: readonly ActivityNotice[];
  activityUnreadCount?: number;
  onMarkActivityRead?: () => void;
}) {
  const [activityOpen, setActivityOpen] = useState(false);

  const openActivity = () => {
    setActivityOpen(true);
    if (activityUnreadCount > 0) onMarkActivityRead?.();
  };

  return (
    <div className="space-y-3">
      {newsCount > 0 && (
        <button type="button" onClick={() => go('wallet')} data-testid="home-news-banner"
          className="flex w-full items-center gap-2.5 rounded-2xl bg-red-600 px-4 py-3 text-left text-white shadow-md active:scale-[0.99]">
          <span className="relative">
            <Bell size={22} />
            <span className="absolute -right-1 -top-1 h-2.5 w-2.5 animate-ping rounded-full bg-yellow-300" />
          </span>
          <span className="flex-1">
            <span className="block text-base font-black">你有 {newsCount} 則新消息</span>
            <span className="block text-xs font-semibold text-red-100">假單核定、剔退、調整或刪除通知，點這裡查看</span>
          </span>
          <ChevronRight size={20} />
        </button>
      )}
      {activityUnreadCount > 0 && (
        <button type="button" onClick={openActivity} data-testid="home-activity-banner"
          className="flex w-full items-center gap-2.5 rounded-2xl bg-amber-600 px-4 py-3 text-left text-white shadow-md active:scale-[0.99]">
          <span className="relative">
            <Bell size={22} />
            <span className="absolute -right-1 -top-1 h-2.5 w-2.5 animate-ping rounded-full bg-yellow-200" />
          </span>
          <span className="flex-1">
            <span className="block text-base font-black">連隊異動通知（{activityUnreadCount} 則未讀）</span>
            <span className="block text-xs font-semibold text-amber-100">人員異動、刪除／變更／核准請假，點這裡查看</span>
          </span>
          <ChevronRight size={20} />
        </button>
      )}
      <nav aria-label="主選單" className="grid grid-cols-2 gap-3 sm:grid-cols-3" data-testid="home-launcher">
        {items.map((n) => {
          const b = badges[n.route];
          return (
            <button key={n.route} type="button" onClick={() => go(n.route)} data-testid={`home-tile-${n.route}`}
              aria-label={b ? `${n.label}（${b.count} 則：${b.hint}）` : n.label}
              className={`relative flex min-h-[124px] flex-col items-start justify-between rounded-2xl p-4 text-left shadow-sm active:scale-[0.98] ${n.tone} ${b ? 'ring-2 ring-red-500' : 'ring-1'}`}>
              {b && (
                <span className="absolute right-2.5 top-2.5 flex items-center gap-1" data-testid={`home-badge-${n.route}`}>
                  <span className="relative flex">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-400 opacity-60" />
                    <span className="relative flex h-7 min-w-[28px] items-center justify-center rounded-full bg-red-600 px-1.5 text-sm font-black text-white shadow ring-2 ring-white">
                      {b.count > 99 ? '99+' : b.count}
                    </span>
                  </span>
                </span>
              )}
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/80">{n.icon}</span>
              <span>
                <span className="block text-lg font-black leading-tight">{n.label}</span>
                <span className={`mt-0.5 block text-xs font-semibold ${b ? 'w-fit rounded bg-white px-1 text-red-700' : 'opacity-90'}`}>{b ? b.hint : n.desc}</span>
              </span>
            </button>
          );
        })}
      </nav>
      {activityNotices.length > 0 && activityUnreadCount === 0 && (
        <button type="button" onClick={() => setActivityOpen(true)} data-testid="home-activity-open"
          className="flex min-h-[48px] w-full items-center justify-between rounded-2xl bg-white px-4 text-sm font-bold text-stone-700 ring-1 ring-stone-200 active:bg-stone-50">
          <span className="flex items-center gap-2"><Bell size={17} />查看連隊異動通知（最近 {activityNotices.length} 筆）</span>
          <ChevronRight size={18} />
        </button>
      )}
      <ChangePasswordButton />
      <Sheet open={activityOpen} title="連隊異動通知" onClose={() => setActivityOpen(false)}>
        <ActivityNoticesCard bare notices={activityNotices} uid={uid} unreadCount={0} onMarkRead={onMarkActivityRead} />
      </Sheet>
    </div>
  );
}
