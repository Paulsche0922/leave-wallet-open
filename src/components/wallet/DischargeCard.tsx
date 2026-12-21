import { CalendarClock } from 'lucide-react';
import { DISCHARGE_NOTICE_DAYS, type DischargeResult } from '../../utils/separationAndDischargeEngine';
import type { Personnel } from '../../types/models';
import { Card, Notice, fmtDays } from '../ui';
import DischargeDateUpdater from './DischargeDateUpdater';

/** 退伍倒數與退伍前可休假核算（試算部分清楚標示） */
export default function DischargeCard({
  result: r,
  dischargeDate,
  balanceYear,
  comfortInsufficientProfile = false,
  self = null,
}: {
  result: DischargeResult;
  dischargeDate: string;
  balanceYear: number;
  comfortInsufficientProfile?: boolean;
  /** 看自己的存摺時：可自行延後退伍日 */
  self?: { person: Personnel; uid: string } | null;
}) {
  return (
    <Card title={<span className="flex items-center gap-1.5"><CalendarClock size={18} />退伍前可休假核算</span>}>
      {!r.hasDischargeDate ? (
        <p className="text-sm text-stone-500">未設定預計退伍日。</p>
      ) : r.alreadyDischarged ? (
        <Notice tone="stone">預計退伍日 {dischargeDate} 已過。</Notice>
      ) : (
        <>
          <p className="text-base font-bold text-stone-800">
            距離退伍剩 <span className="text-2xl text-brand-800">{r.daysUntilDischarge}</span> 天（{dischargeDate}）
          </p>
          {comfortInsufficientProfile ? (
            <p className="mt-1 text-sm text-stone-700">
              退伍前慰假因<b className="text-amber-800">「基本資料未齊，暫無法計算」</b>未計入；尚有補假 {fmtDays(r.compensatory)}、榮譽假 {fmtDays(r.honor)}、例假 {fmtDays(r.redDaysBeforeDischarge)} 可排休（不含待算慰假約 <b>{fmtDays(r.estimatedRemainingLeave)}</b>）。
            </p>
          ) : (
            <p className="mt-1 text-sm text-stone-700">
              退伍前尚有慰假 {fmtDays(r.comfortRemaining)}、補假 {fmtDays(r.compensatory)}、榮譽假 {fmtDays(r.honor)}、例假 {fmtDays(r.redDaysBeforeDischarge)} 可排休，
              合計約 <b>{fmtDays(r.estimatedRemainingLeave)}</b>。
            </p>
          )}
          {r.advanceRoomDays !== null && (r.daysUntilDischarge ?? 0) <= DISCHARGE_NOTICE_DAYS && (
            <p className="mt-1 text-sm font-semibold text-stone-800">退伍前最多還能再請預假 {fmtDays(r.lockAdvanceLeave ? 0 : r.advanceRoomDays)}（要還得完才能請）</p>
          )}
          {r.owedDays > 0 && <p className="mt-1 text-sm font-semibold text-red-700">尚欠部隊（預假＋未執行禁足）{fmtDays(r.owedDays)}</p>}
          <ul className="mt-2 list-disc space-y-0.5 pl-5 text-xs text-stone-500">
            <li>額度以 {balanceYear} 年度已核定資料計算。</li>
            {r.notes.map((n) => <li key={n}>{n}</li>)}
          </ul>
        </>
      )}
      {self && <div className="mt-3"><DischargeDateUpdater person={self.person} uid={self.uid} /></div>}
    </Card>
  );
}
