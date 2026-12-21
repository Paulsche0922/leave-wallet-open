import { Unlink } from 'lucide-react';
import type { PageProps } from '../../App';
import { USE_EMULATOR } from '../../config/firebase';
import { usePersonnelList } from '../../hooks/useLedger';
import { decideSync, SYNC_ALLOWED_KEYS } from '../../services/rollcallSyncContract';
import type { LeaveRecord } from '../../types/models';
import { can } from '../../utils/rbacGuard';
import { resolveRollcallConnectionMode } from '../../config/runtimeFeatures';
import { currentYearTaipei } from '../../utils/taipeiTime';
import { Badge, Card, Notice } from '../ui';
import RollcallAlignPanel from './RollcallAlignPanel';

/**
 * 點名簿對應檢查頁：
 * - 正式環境尚未接上點名簿時（mode === 'DISCONNECTED'），明確顯示「尚未連接點名簿」，
 *   絕不載入測試假名冊，亦絕不把現有人員誤判為異常或未建檔。
 * - 測試假名冊比對僅限本機模擬器測試環境（mode === 'TEST_FIXTURE'）啟用。
 */
export default function MappingPage({ session }: PageProps) {
  const list = usePersonnelList(true);
  const canEdit = can(session.roles, 'PROXY_CREATE');
  const mode = resolveRollcallConnectionMode({ useEmulator: USE_EMULATOR });
  const usesTestFixture = mode === 'TEST_FIXTURE';
  const cy = currentYearTaipei();

  if (mode === 'DISCONNECTED') {
    return (
      <div className="space-y-3" data-testid="rollcall-disconnected-card">
        <Card
          title={<span className="flex items-center gap-1.5"><Unlink size={18} />點名簿連接狀態</span>}
          right={<Badge tone="amber">尚未連接點名簿</Badge>}
        >
          <Notice tone="amber" title="尚未連接點名簿">
            目前正式環境尚未接上點名簿系統。系統不會載入任何測試假名冊，亦不會比對或誤判現有人員狀態；本專案之全連名冊、排假簽核、個人存摺與值星統計皆獨立正常運作。
          </Notice>
          <p className="mt-3 text-xs leading-relaxed text-stone-600">
            待日後正式串接點名簿資料庫後，系統才會依不隨姓名變動之人員文件 ID 啟用名冊對應與 <code>rollcall_leave_sync</code> 單向狀態提示（白名單欄位：<code>{SYNC_ALLOWED_KEYS.join(', ')}</code>；絕不同步電話、病因、處分細節或假別餘額，亦不覆蓋點名簿人工點名與歷史）。
          </p>
        </Card>
      </div>
    );
  }

  const sample: LeaveRecord = {
    id: 'demo-L1', personId: 'p', year: cy, leaveType: 'SICK',
    startAt: `${cy}-01-08T16:00:00+08:00`, endAt: `${cy}-01-11T07:30:00+08:00`,
    days: 2, status: 'APPROVED', revision: 1,
  };
  const approved = decideSync(sample, 'rc-mem-005', null, `${cy}-01-05T10:00:00+08:00`);
  const pending = decideSync({ ...sample, status: 'PENDING' }, 'rc-mem-005', null, `${cy}-01-05T10:00:00+08:00`);

  return (
    <>
      <Notice tone="blue" title={usesTestFixture ? '分工（測試環境假名冊）' : '分工'}>
        點名簿＝人員主名冊與實際點名；休假存摺＝假單申請、核准、更改與取消。點名簿只讀已核定休假（點名簿人員 ID＋起訖時間），點名時自動帶出「休假」，不會回寫休假存摺。
      </Notice>
      <RollcallAlignPanel
        personnel={list.data}
        actorUid={session.account!.uid}
        canEdit={canEdit}
        canBackfill={can(session.roles, 'MANAGE_ROLES')}
      />
      {usesTestFixture && (
        <Card title="rollcall_leave_sync 交換格式（測試環境範例）">
          <ul className="list-disc space-y-1 pl-5 text-sm text-stone-700">
            <li>只推「已核准且生效」的假單起訖與點名狀態（LEAVE／NIGHT_PASS／NIGHT_STAY）；待審不推。</li>
            <li>取消或更正：同一文件 revision＋1 並附「請人工確認點名」提示；不自動送出點名、不覆蓋人工點名、不回改歷史。</li>
            <li>不含：電話、病因、處分細節、個人假別餘額、假別名稱。</li>
            <li>欄位白名單：<code className="text-xs">{SYNC_ALLOWED_KEYS.join(', ')}</code></li>
          </ul>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <pre className="overflow-x-auto rounded-xl bg-stone-900 p-3 text-xs text-emerald-200">{`// 已核准病假 → 推送（不揭露假別）\n${JSON.stringify(approved.doc, null, 2)}`}</pre>
            <pre className="overflow-x-auto rounded-xl bg-stone-900 p-3 text-xs text-amber-200">{`// 待審假單 → ${pending.action}\n// ${pending.reason}`}</pre>
          </div>
        </Card>
      )}
    </>
  );
}
