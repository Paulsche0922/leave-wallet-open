import { ArrowLeftRight, CalendarCheck2, ClipboardCheck, ClipboardPen, FileClock, History, Stamp } from 'lucide-react';
import type { ReactNode } from 'react';

export type ReviewLane = 'initial' | 'final' | 'requests' | 'swaps' | 'seniority' | 'backfill' | 'synced';

const META: Record<ReviewLane, { label: string; desc: string; icon: ReactNode }> = {
  initial: { label: '初審／直批', desc: '週表初審、連長直批', icon: <ClipboardCheck size={22} /> },
  final: { label: '待複審', desc: '已過初審待准假', icon: <Stamp size={22} /> },
  requests: { label: '請假／結訓假', desc: '個人請假單', icon: <CalendarCheck2 size={22} /> },
  swaps: { label: '換班／換假', desc: '同袍互換', icon: <ArrowLeftRight size={22} /> },
  seniority: { label: '年資修正', desc: '慰假年資申請', icon: <FileClock size={22} /> },
  backfill: { label: '補登已休假', desc: '假參補登送核', icon: <ClipboardPen size={22} /> },
  synced: { label: '已處理', desc: '全連請假單・排表・可整批刪除', icon: <History size={22} /> },
};

/** 簽核收件匣大方塊：每類一塊、顯示待辦筆數，有待辦的亮紅色數字 */
export default function ReviewLaneTiles({ lane, onChange, counts }: {
  lane: ReviewLane;
  onChange: (l: ReviewLane) => void;
  counts: Record<ReviewLane, number>;
}) {
  return (
    <div role="tablist" aria-label="審核收件匣切換" className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="review-lane-tiles">
      {(Object.keys(META) as ReviewLane[]).map((k) => {
        const on = lane === k;
        const n = counts[k];
        const todo = k !== 'synced' && n > 0;
        return (
          <button key={k} type="button" role="tab" aria-selected={on} onClick={() => onChange(k)} data-testid={`review-lane-${k}`}
            className={`flex min-h-[92px] flex-col justify-between rounded-2xl p-3 text-left ring-2 ${on ? 'bg-brand-800 text-white ring-brand-900' : 'bg-white text-stone-900 ring-stone-200'}`}>
            <span className="flex w-full items-center justify-between">
              {META[k].icon}
              {k !== 'synced' && <span className={`min-w-[2rem] rounded-full px-2 text-center text-lg font-black ${todo ? 'bg-red-600 text-white' : on ? 'bg-white/20' : 'bg-stone-100 text-stone-500'}`}>{n}</span>}
            </span>
            <span>
              <span className="block text-base font-black leading-tight">{META[k].label}</span>
              <span className={`block text-[11px] font-semibold ${on ? 'text-brand-100' : 'text-stone-500'}`}>{META[k].desc}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
