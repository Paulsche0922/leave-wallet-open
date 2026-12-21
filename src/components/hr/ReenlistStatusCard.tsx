import { usePersonSeniorityData } from '../../hooks/useCalendarAndCalculator';
import type { PersonProfile } from '../../types/models';
import ReenlistTimeline from '../onboarding/ReenlistTimeline';
import { Badge } from '../ui';

/** 名冊點開一個人：看得到他是不是再入營、核定了沒 */
export default function ReenlistStatusCard({ personId, profile }: { personId: string; profile: PersonProfile }) {
  const { loading, record, request } = usePersonSeniorityData(personId);
  if (loading || profile.serviceType !== 'VOLUNTEER') return null;
  const waiting = request && (request.status === 'PENDING_HR' || request.status === 'PENDING_COMMANDER')
    && request.absencePeriods.some((a) => a.kind === 'SUSPENSION_BREAK') ? request : null;
  const approved = record?.absencePeriods.some((a) => a.kind === 'SUSPENSION_BREAK') ?? false;
  if (!waiting && !approved && !record?.priorSegments.length) return <p className="px-1 text-xs font-semibold text-stone-500">再入營：沒有紀錄。如果他是再入營，請按「編輯基本資料」補填。</p>;
  return (
    <div className="space-y-1.5" data-testid="reenlist-status">
      {waiting ? <Badge tone="amber">再入營・待核定（簽核 → 年資修正）</Badge> : <Badge tone="green">再入營・已核定</Badge>}
      {!waiting && !approved && <p className="text-xs text-stone-600">先前服役：{record!.priorSegments.map((s) => `${s.startDate}～${s.endDate}`).join('、')}</p>}
      <ReenlistTimeline commissionDate={waiting ? waiting.proposedCommissionDate : profile.commissionDate}
        periods={waiting ? waiting.absencePeriods : record?.absencePeriods ?? []} checklist={Boolean(waiting)} />
    </div>
  );
}
