import type { PageProps } from '../../App';
import { db } from '../../config/firebase';
import { LEAVE_RULES, RULE_CATEGORY_LABELS, isRuleConfirmed } from '../../constants/leaveRulesHelp';
import { useRitualNotices } from '../../hooks/useRitualNotices';
import { setRuleConfirmed } from '../../services/adminService';
import type { RuleCategory } from '../../types/models';
import { can } from '../../utils/rbacGuard';
import { Badge, Button, Card, Notice } from '../ui';
import RitualNoticePanel from './RitualNoticePanel';
import RitualStandingCard from './RitualStandingCard';
import LeaveQuotaSettingsCard from './LeaveQuotaSettingsCard';

/** 規則與原住民族歲時祭儀公告管理頁：分區顯示假參歲時祭儀公告登錄核對、適用法規、單位規則與待確認規則 */
export default function RulesPage({ session }: PageProps) {
  const isCmd = session.account!.role === 'commander';
  const canManageRituals = can(session.roles, 'MANAGE_RITUAL_NOTICES');
  const ritual = useRitualNotices({ actorUid: session.account!.uid });
  const cats: RuleCategory[] = ['STATUTE', 'UNIT_RULE', 'PENDING'];
  return (
    <>
      {canManageRituals && <RitualStandingCard notices={ritual.notices} actorUid={session.account!.uid} />}
      <RitualNoticePanel
        notices={ritual.notices}
        canManage={canManageRituals}
        actorUid={session.account!.uid}
      />
      <LeaveQuotaSettingsCard rules={session.rules} actorUid={session.account!.uid} isCommander={isCmd} />
      <Notice tone="blue">系統只把「已確認」的規則套用到正式扣假與額度；待確認規則只產生標示「試算」的參考數字。{isCmd && '連長可在人事單位核對後確認。'}</Notice>
      {cats.map((c) => (
        <Card key={c} title={RULE_CATEGORY_LABELS[c]}>
          <ul className="space-y-2">
            {LEAVE_RULES.filter((r) => r.category === c && r.id !== 'PENDING_SICK_QUOTA' && r.id !== 'PENDING_MENTAL_HEALTH_QUOTA').map((r) => {
              const ok = isRuleConfirmed(r.id, session.rules);
              return (
                <li key={r.id} className="rounded-xl border border-stone-200 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{r.title}</span>
                    <Badge tone={ok ? 'green' : 'amber'}>{ok ? '已確認・套用' : '待確認・不套用'}</Badge>
                  </div>
                  <p className="mt-1 text-sm text-stone-700">{r.detail}</p>
                  <p className="text-xs text-stone-500">來源：{r.source}{r.affectsFormalDeduction ? '・影響正式扣假／額度' : ''}</p>
                  {isCmd && c === 'PENDING' && (
                    <Button variant="secondary" className="mt-2" onClick={() => setRuleConfirmed(db, session.account!.uid, r.id, !ok)}>
                      {ok ? '改回待確認' : '已核對，確認套用'}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      ))}
    </>
  );
}
