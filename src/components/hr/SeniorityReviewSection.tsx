import { useState } from 'react';
import { Check, CheckCheck, XCircle } from 'lucide-react';
import { db } from '../../config/firebase';
import {
  approveSeniorityRequest, passSeniorityInitialReview, rejectSeniorityRequest,
} from '../../services/seniorityRequestService';
import type { AccountRole, Personnel, SeniorityCorrectionRequest } from '../../types/models';
import { ABSENCE_KIND_LABELS } from '../../utils/comfortLeaveEngine';
import ReenlistTimeline from '../onboarding/ReenlistTimeline';
import { Badge, Button, Card, Empty, Field, Sheet, TextArea } from '../ui';

export interface SeniorityReviewSectionProps {
  requests: readonly SeniorityCorrectionRequest[];
  personMap: ReadonlyMap<string, Personnel>;
  actor: { uid: string; role: AccountRole };
  busy: boolean;
  run: (fn: () => Promise<string>) => void;
}

export default function SeniorityReviewSection({
  requests, personMap, actor, busy, run,
}: SeniorityReviewSectionProps) {
  const [rejectReq, setRejectReq] = useState<SeniorityCorrectionRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const isCmd = actor.role === 'commander';

  const pending = requests.filter((r) => r.status === 'PENDING_HR' || r.status === 'PENDING_COMMANDER');
  const history = requests.filter((r) => r.status === 'APPROVED' || r.status === 'REJECTED_BY_HR');

  return (
    <div className="space-y-3" data-testid="seniority-review-section">
      <Card title={`待審年資／不在職資料修正申請（${pending.length} 筆）`}>
        {pending.length === 0 ? <Empty>目前無待審之年資資料修正申請</Empty> : (
          <ul className="divide-y divide-stone-100 text-sm">
            {pending.map((req) => {
              const person = personMap.get(req.personId) ?? null;
              return (
                <li key={req.id} data-testid={`seniority-req-${req.personId}`} className="space-y-2 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-black text-stone-900">{req.personDisplayName}・{req.department}</span>
                    <Badge tone={req.status === 'PENDING_HR' ? 'blue' : 'violet'}>
                      {req.status === 'PENDING_HR' ? '待假參初審' : '待連長複審'}
                    </Badge>
                  </div>
                  <div className="space-y-0.5 text-xs text-stone-700">
                    <div>申請修正任官／志願役生效日：<b className="text-brand-800">{req.proposedCommissionDate}</b></div>
                    {req.priorSegments.length > 0 && (
                      <div>再入營先前年資：{req.priorSegments.map((s) => `${s.startDate}～${s.endDate}`).join('、')}</div>
                    )}
                    {req.absencePeriods.length > 0 && (
                      <div>申報不在職區間：{req.absencePeriods.map((a) => `${ABSENCE_KIND_LABELS[a.kind]} ${a.startDate}～${a.endDate}`).join('、')}</div>
                    )}
                    <div>修正事由：{req.reason}</div>
                    <ReenlistTimeline commissionDate={req.proposedCommissionDate} periods={req.absencePeriods} checklist />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {req.status === 'PENDING_HR' && (
                      <Button variant="secondary" disabled={busy}
                        onClick={() => run(async () => {
                          await passSeniorityInitialReview(db, req, actor.uid);
                          return `年資修正初審通過：${req.personDisplayName} 已送呈連長複審`;
                        })}>
                        <Check size={15} />假參初審通過
                      </Button>
                    )}
                    {isCmd && person && (
                      <Button disabled={busy}
                        onClick={() => run(async () => {
                          await approveSeniorityRequest(db, req, person, actor.uid);
                          return `連長已複審核定 ${req.personDisplayName} 年資資料（生效日更新為 ${req.proposedCommissionDate}）`;
                        })}>
                        <CheckCheck size={15} />連長複審核定
                      </Button>
                    )}
                    <Button variant="danger" disabled={busy} onClick={() => { setRejectReq(req); setRejectReason(''); }}>
                      <XCircle size={15} />退回補正
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {history.length > 0 && (
        <Card title={`已處理年資修正紀錄（${history.length} 筆）`}>
          <ul className="divide-y divide-stone-100 text-xs">
            {history.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-1 py-2">
                <span><b>{r.personDisplayName}</b>｜生效日 {r.proposedCommissionDate}｜{r.reason}</span>
                <Badge tone={r.status === 'APPROVED' ? 'green' : 'red'}>
                  {r.status === 'APPROVED' ? '已核定生效' : `已退回：${r.rejectionReason}`}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Sheet open={rejectReq !== null} title={rejectReq ? `退回年資修正申請：${rejectReq.personDisplayName}` : ''} onClose={() => setRejectReq(null)}>
        <div className="space-y-3">
          <Field label="退回理由（必填）">
            <TextArea aria-label="年資退回理由" rows={3} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} placeholder="請說明需補附之人令或日期核對差異" />
          </Field>
          <Button variant="danger" className="w-full" disabled={busy || rejectReason.trim().length < 2}
            onClick={() => run(async () => {
              if (!rejectReq) return '';
              const target = rejectReq;
              await rejectSeniorityRequest(db, target, rejectReason, actor.uid);
              setRejectReq(null);
              return `已退回 ${target.personDisplayName} 年資資料修正申請`;
            })}>
            確認退回
          </Button>
        </div>
      </Sheet>
    </div>
  );
}
