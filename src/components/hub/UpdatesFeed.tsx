import { useEffect, useState } from 'react';
import { Bell } from 'lucide-react';
import type { UpdateItem } from '../../utils/updateFeedEngine';
import { Card } from '../ui';

const TONE: Record<UpdateItem['tone'], string> = {
  green: 'bg-emerald-50 ring-emerald-300 text-emerald-950',
  red: 'bg-red-50 ring-red-300 text-red-950',
  amber: 'bg-amber-50 ring-amber-300 text-amber-950',
  blue: 'bg-sky-50 ring-sky-300 text-sky-950',
};
const ICON: Record<UpdateItem['tone'], string> = { green: '✅', red: '⚠️', amber: '📝', blue: '📌' };

/** 存摺頂端「新消息」：打開時保留這次的清單，同時把首頁紅點清掉 */
export default function UpdatesFeed({ feed, markSeen }: { feed: readonly UpdateItem[]; markSeen: () => void }) {
  const [items, setItems] = useState(feed);
  useEffect(() => { if (items.length === 0 && feed.length > 0) setItems(feed); }, [feed, items.length]);
  useEffect(() => { if (items.length) markSeen(); }, [items.length, markSeen]);
  if (items.length === 0) return null;
  return (
    <Card title={<span className="flex items-center gap-1.5 text-red-700"><Bell size={18} />新消息（{items.length}）</span>}>
      <ul className="space-y-2" data-testid="updates-feed">
        {items.map((u) => (
          <li key={u.id} className={`rounded-xl px-3 py-2 ring-1 ${TONE[u.tone]}`}>
            <div className="text-sm font-black">{ICON[u.tone]} {u.title}</div>
            {u.detail && <div className="mt-0.5 text-xs font-semibold opacity-80">{u.detail}</div>}
            {u.atMs > 0 && <div className="mt-0.5 text-[11px] opacity-60">{new Date(u.atMs).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>}
          </li>
        ))}
      </ul>
    </Card>
  );
}
