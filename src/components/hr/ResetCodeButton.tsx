import { useState } from 'react';
import { KeySquare } from 'lucide-react';
import { db } from '../../config/firebase';
import { issuePasswordResetCode, RESET_TTL_HOURS } from '../../services/passwordResetService';
import type { Personnel } from '../../types/models';
import { formatTaipeiDateTime } from '../../utils/taipeiTime';
import { Button, Notice } from '../ui';

/** 「產生密碼重設碼」（假參只能給一般使用者；連長可給任何人，含假參、副連長）。碼只顯示這一次，請當面交付 */
export default function ResetCodeButton({
  person, name, actorUid, canAll, variant = 'secondary', dutyRoleLabel,
}: {
  person: Personnel;
  name: string;
  actorUid: string;
  canAll: boolean;
  variant?: 'primary' | 'secondary';
  dutyRoleLabel?: string | null;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const issue = async () => {
    setBusy(true); setErr(null);
    try { setCode(await issuePasswordResetCode(db, person, name, actorUid)); }
    catch (e) {
      const c = (e as { code?: string }).code;
      setErr(c === 'permission-denied' ? (canAll ? '無法產生（帳號狀態不符，請重新整理再試）' : '假參只能替一般使用者產生重設碼；管理職請找連長') : (e as Error).message);
    } finally { setBusy(false); }
  };
  if (code) {
    return (
      <div className="space-y-1.5 rounded-xl bg-amber-50 p-3 ring-2 ring-amber-300" data-testid="reset-code-box">
        <div className="text-sm font-black text-amber-950">{name} 的密碼重設碼（請當面交付）</div>
        <code className="block text-center font-mono text-2xl font-black tracking-widest text-stone-900">{code}</code>
        <div className="text-xs font-semibold text-amber-900">
          有效到 {formatTaipeiDateTime(Date.now() + RESET_TTL_HOURS * 3_600_000)}、只能用一次。本人在登入頁按「忘記密碼？」輸入手機、重設碼、新密碼即可；身分權限不變，舊密碼失效。關閉後不再顯示。
        </div>
        {dutyRoleLabel && (
          <div className="rounded-lg bg-white/80 px-2.5 py-1.5 text-xs font-bold text-amber-950 ring-1 ring-amber-300">
            提醒：{name} 目前為「{dutyRoleLabel}」，本人完成重設後，請連長到「權限與值星」重新勾選值星身分。
          </div>
        )}
      </div>
    );
  }
  return (
    <>
      <Button variant={variant} className="w-full" disabled={busy} onClick={issue} data-testid="issue-reset-code" aria-label={`產生 ${name} 密碼重設碼`}>
        <KeySquare size={18} />{busy ? '產生中…' : '產生密碼重設碼（忘記密碼）'}
      </Button>
      {err && <Notice tone="red">{err}</Notice>}
    </>
  );
}
