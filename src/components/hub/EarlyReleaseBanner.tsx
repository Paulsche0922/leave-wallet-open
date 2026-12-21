import { Megaphone } from 'lucide-react';
import { useEarlyReleases } from '../../services/earlyReleaseService';
import { upcomingEarlyReleases } from '../../utils/earlyReleaseEngine';
import { dowLabel, todayTaipei } from '../../utils/taipeiTime';

/** 首頁公告：7 天內連長核定的全連提早放假（不扣假）；連長另看到待核定提議數 */
export default function EarlyReleaseBanner({ canApprove }: { canApprove: boolean }) {
  const all = useEarlyReleases();
  const today = todayTaipei();
  const up = upcomingEarlyReleases(all, today);
  const pending = canApprove ? all.filter((r) => r.status === 'PENDING' && r.date >= today).length : 0;
  if (!up.length && !pending) return null;
  return (
    <div className="space-y-1.5 rounded-2xl bg-emerald-50 p-3 ring-2 ring-emerald-300" data-testid="early-release-banner">
      {up.map((r) => (
        <div key={r.date} className="flex items-start gap-2 text-sm font-black text-emerald-950">
          <Megaphone size={18} className="mt-0.5 shrink-0" />
          <span>{Number(r.date.slice(5, 7))}/{Number(r.date.slice(8, 10))}（{dowLabel(r.date)}）全連 {r.departTime} 提早放假（連長核定，不扣假）{r.note ? `・${r.note}` : ''}</span>
        </div>
      ))}
      {pending > 0 && <a href="#/admin/early" className="block text-xs font-bold text-emerald-800 underline">有 {pending} 筆全連提早放假提議待你核定</a>}
    </div>
  );
}
