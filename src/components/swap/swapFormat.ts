import type { SwapRequest, SwapRequestStatus, SwapSchedulePatch } from '../../types/models';
import { isCoverSwap } from '../../utils/swapCoverEngine';
import { formatShortIso } from '../../utils/taipeiTime';

export const SWAP_STATUS_META: Record<SwapRequestStatus, { label: string; tone: 'amber' | 'blue' | 'green' | 'red' | 'stone' | 'violet' }> = {
  AWAITING_COUNTERPARTY: { label: '交易中・等雙方確認', tone: 'amber' },
  DECLINED_BY_COUNTERPARTY: { label: '對方已婉拒', tone: 'stone' },
  PENDING_HR: { label: '雙方已確認・待審', tone: 'blue' },
  REJECTED_BY_HR: { label: '已剔退', tone: 'red' },
  PENDING_COMMANDER: { label: '已送連長・待核定', tone: 'violet' },
  APPROVED: { label: '已核定（假表已更新）', tone: 'green' },
  CANCELLED: { label: '已撤銷', tone: 'stone' },
};

export function formatPatchPreview(p: SwapSchedulePatch): string {
  if (p.mode === 'STAYBEHIND') {
    const dates = p.staybehindDates.length > 0 ? p.staybehindDates.join('、') : p.staybehindReason;
    return `在營留守 ${p.staybehindDays} 日（${dates}）`;
  }
  const clock = p.startAt && p.endAt
    ? `${formatShortIso(p.startAt)} 放 ～ ${formatShortIso(p.endAt)} 收`
    : `${p.leaveStartDate} ～ ${p.leaveEndDate}`;
  return `休假 ${p.scheduledDays} 日（${clock}）`;
}

/** 「王小明 ➔ 李大華 代班」或「王小明 ⇄ 李大華 互換」 */
export const swapTitle = (sw: SwapRequest) => (isCoverSwap(sw)
  ? `${sw.requesterDisplayName} ➔ ${sw.targetDisplayName} 代班留守`
  : `${sw.requesterDisplayName} ⇄ ${sw.targetDisplayName} 互換`);
