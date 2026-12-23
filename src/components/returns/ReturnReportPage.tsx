import type { PageProps } from '../../App';
import { activeDutyRole } from '../../utils/rbacGuard';
import MyReturnCards from './MyReturnCards';
import NightOutDeclareCard from './NightOutDeclareCard';
import ReturnStatsCard from './ReturnStatsCard';

/** 返營回報：上面是自己的大按鈕，幹部與當期值星下面多一塊全連統計 */
export default function ReturnReportPage({ session }: PageProps) {
  const uid = session.account!.uid;
  const seeAll = ['commander', 'manager', 'sub_manager', 'hr'].includes(session.account!.role) || activeDutyRole(uid, session.duty) !== null;
  return (
    <div className="space-y-4" data-testid="return-report-page">
      {session.person && <MyReturnCards uid={uid} personId={session.person.personId} />}
      {session.person && <NightOutDeclareCard session={session} />}
      {seeAll && <ReturnStatsCard session={session} />}
      <p className="text-sm font-bold text-stone-500">提醒只在打開本 App 時出現，手機不會自己響。</p>
    </div>
  );
}
