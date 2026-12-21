import { useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import {
  ACTIVITY_CATEGORY_META, markActivitySeen, type ActivityCategory, type ActivityNotice,
} from '../../services/activityNoticeService';
import { Badge, Button, Card, Empty, Segmented } from '../ui';

/**
 * 連隊異動通知卡（假參、值星、連長與幹部共用）：
 * 涵蓋人員異動、刪除請假、變更請假、核准請假（去敏摘要，不含病假病因／手機／處分細節／餘額）。
 */
export default function ActivityNoticesCard({
  notices, uid, onMarkRead, unreadCount = 0, bare = false,
}: {
  notices: readonly ActivityNotice[];
  uid: string;
  onMarkRead?: () => void;
  unreadCount?: number;
  bare?: boolean;
}) {
  const [cat, setCat] = useState<'ALL' | ActivityCategory>('ALL');
  const shown = notices.filter((n) => cat === 'ALL' || n.category === cat);
  const mark = () => {
    markActivitySeen(uid);
    onMarkRead?.();
  };

  const body = (
    <div className="space-y-2.5" data-testid="activity-notices-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-stone-600">涵蓋人員異動、刪除請假、變更請假、核准請假；只列近 3 日（去敏摘要，不含病因與手機）。</p>
        {unreadCount > 0 && (
          <Button variant="secondary" onClick={mark} data-testid="activity-mark-read">
            <CheckCheck size={15} />全部已讀（{unreadCount}）
          </Button>
        )}
      </div>
      <Segmented<'ALL' | ActivityCategory>
        ariaLabel="異動類別篩選"
        value={cat}
        onChange={setCat}
        options={[
          { value: 'ALL', label: `全部(${notices.length})` },
          { value: 'PERSONNEL', label: '人員' },
          { value: 'DELETE', label: '刪除' },
          { value: 'CHANGE', label: '變更' },
          { value: 'APPROVE', label: '核准' },
        ]}
      />
      {shown.length === 0 ? <Empty>目前沒有符合的異動通知</Empty> : (
        <ul className="max-h-[420px] space-y-1.5 overflow-y-auto pr-0.5 text-xs">
          {shown.map((n) => {
            const meta = ACTIVITY_CATEGORY_META[n.category];
            return (
              <li key={n.id} className="rounded-xl bg-stone-50 px-3 py-2 ring-1 ring-stone-200" data-testid={`activity-notice-${n.id}`}>
                <div className="flex flex-wrap items-center justify-between gap-1">
                  <span className="flex flex-wrap items-center gap-1.5 font-black text-stone-900">
                    <span>{meta.icon}</span>
                    <Badge tone={meta.tone}>{meta.label}</Badge>
                    <span>{n.personDisplayName}</span>
                  </span>
                  {n.atMs > 0 && (
                    <span className="text-[11px] text-stone-500">
                      {new Date(n.atMs).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-bold text-stone-800">{n.title}</div>
                {n.detail && <div className="mt-0.5 text-stone-600">{n.detail}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  if (bare) return body;
  return (
    <Card
      title={<span className="flex items-center gap-1.5"><Bell size={18} />連隊異動通知</span>}
      right={<Badge tone={unreadCount > 0 ? 'red' : 'stone'}>{unreadCount > 0 ? `未讀 ${unreadCount}` : `${notices.length} 筆`}</Badge>}
    >
      {body}
    </Card>
  );
}
