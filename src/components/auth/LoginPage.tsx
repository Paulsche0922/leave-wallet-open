import { useState } from 'react';
import { Calculator, HelpCircle, KeyRound, LogIn } from 'lucide-react';
import { auth, db, USE_EMULATOR } from '../../config/firebase';
import { isProductionUiMode } from '../../config/runtimeFeatures';
import { friendlyAuthError, isValidPhone, loginWithPhone } from '../../services/authAndOnboardingService';
import { go } from '../../hooks/useHashRoute';
import { Button, Card, Field, Input, Notice } from '../ui';
import ResetPasswordForm from './ResetPasswordForm';

/** 手機號碼＋自設密碼登入（不使用手機末四碼當密碼） */
export default function LoginPage() {
  const [phone, setPhone] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(() => !!sessionStorage.getItem('lw_reset_error'));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    const p = phone.replace(/\D/g, '');
    if (!isValidPhone(p)) return setErr('手機須為 09 開頭 10 碼');
    setBusy(true);
    try {
      await loginWithPhone(auth, p, pw, db);
    } catch (e2) {
      setErr(friendlyAuthError(e2, 'login'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-4 p-4">
      <div className="text-center">
        <div className="text-3xl font-black text-brand-800">休假存摺</div>
        <p className="mt-1 text-sm text-stone-600">連隊休假勤務統計・個人透明存摺</p>
      </div>
      {!isProductionUiMode(USE_EMULATOR) && <Notice tone="blue" title="測試環境">目前連線本機模擬器，所有資料皆為假資料。</Notice>}
      <Card>
        <form className="space-y-3" onSubmit={submit}>
          <Field label="手機號碼">
            <Input inputMode="numeric" autoComplete="username" placeholder="09xxxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </Field>
          <Field label="密碼">
            <Input type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />
          </Field>
          {err && <Notice tone="red">{err}</Notice>}
          <Button type="submit" className="w-full" disabled={busy}><LogIn size={18} />{busy ? '登入中…' : '登入'}</Button>
        </form>
      </Card>
      <Button variant="secondary" onClick={() => go('activate')}><KeyRound size={18} />首次開通（輸入開通碼）</Button>
      <Button variant="ghost" onClick={() => setForgot((v) => !v)} data-testid="forgot-password"><HelpCircle size={18} />忘記密碼？</Button>
      {forgot && (
        <>
          <Notice tone="amber" title="忘記密碼怎麼辦">
            <ol className="list-decimal space-y-1 pl-5">
              <li>找<b>假參或連長</b>，請他在名冊點你的名字 →「產生密碼重設碼」。</li>
              <li>拿到 12 碼重設碼（24 小時內有效、只能用一次），在下面輸入手機、重設碼和新密碼。</li>
              <li>設定好就直接登入，<b>原本的身分與權限都不變</b>，舊密碼失效。</li>
            </ol>
            <p className="mt-1.5 text-xs">重設碼請當面拿，不要給別人看。</p>
          </Notice>
          <ResetPasswordForm />
        </>
      )}
      <Button variant="ghost" onClick={() => go('calculator')}><Calculator size={18} />慰假計算機（免登入獨立試算）</Button>
      <p className="text-center text-xs text-stone-500">開通碼由假參或連長發給，限時且只能使用一次。</p>
    </div>
  );
}
