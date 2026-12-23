import { useState } from 'react';
import ActivityNoticesCard from '../hub/ActivityNoticesCard';
import { filterUnreadActivity, markActivitySeen, readActivitySeen, useAllActivityNotices } from '../../services/activityNoticeService';

/** 簽核頁：🔔 連隊異動通知（可收合，有未讀自動展開） */
export default function ActivityNoticesDetails({ uid }: { uid: string }) {
  const activityNotices = useAllActivityNotices(true);
  const [activitySeen, setActivitySeen] = useState(() => readActivitySeen(uid));
  const activityUnread = filterUnreadActivity(activityNotices, uid, activitySeen).length;
  if (activityNotices.length === 0) return null;
  return (
    <details open={activityUnread > 0} className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-stone-200">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between text-sm font-black text-stone-800">
        <span>🔔 連隊異動通知（人員／刪除／變更／核准）</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-black ${activityUnread > 0 ? 'bg-red-600 text-white' : 'bg-stone-100 text-stone-600'}`}>
          {activityUnread > 0 ? `未讀 ${activityUnread}` : `${activityNotices.length} 筆`}
        </span>
      </summary>
      <div className="mt-2">
        <ActivityNoticesCard bare notices={activityNotices} uid={uid} unreadCount={activityUnread} onMarkRead={() => { markActivitySeen(uid); setActivitySeen(Date.now()); }} />
      </div>
    </details>
  );
}
