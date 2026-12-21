import { useState } from 'react';
import { KeyRound } from 'lucide-react';
import { auth, db } from '../../config/firebase';
import { friendlyAuthError, validatePassword } from '../../services/authAndOnboardingService';
import { redeemPasswordReset, RESET_ERROR } from '../../services/passwordResetService';
import { Button, Field, Input, Notice } from '../ui';

/** 登入頁「我有重設碼」：手機＋假參／連長給的重設碼＋新密碼兩次 → 直接登入（角色不變） */
export default function ResetPasswordForm() {
  const [phone, setPhone] = useState(''); const [code, setCode] = useState('');
  const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(() => {
    const e = sessionStorage.getItem(RESET_ERROR); sessionStorage.removeItem(RESET_ERROR); return e;
  });
  const submit = async () => {
    const p = phone.replace(/\D/g, '');
    const bad = validatePassword(pw, pw2, p);
    if (bad) return setErr(bad);
    setBusy(true); setErr(null);
    try { await redeemPasswordReset(auth, db, p, code, pw); }
    catch (e) {
      const msg = (e as Error).message;
      setErr((e as { code?: string }).code?.startsWith('auth/') ? friendlyAuthError(e, 'submit') : msg);
    } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-stone-200" data-testid="reset-password-form">
      <div className="flex items-center gap-1.5 text-base font-black text-stone-900"><KeyRound size={18} />用重設碼設定新密碼</div>
      <Field label="手機號碼"><Input inputMode="numeric" autoComplete="username" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09xxxxxxxx" aria-label="重設手機號碼" /></Field>
      <Field label="重設碼（假參或連長給的 12 碼）"><Input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} aria-label="重設碼" className="font-mono tracking-wider" /></Field>
      <Field label="新密碼（至少 8 碼）"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} aria-label="新密碼" /></Field>
      <Field label="再輸入一次新密碼"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} aria-label="再輸入新密碼" /></Field>
      {err && <Notice tone="red">{err}</Notice>}
      <Button className="w-full" disabled={busy || !phone || !code || !pw} onClick={submit} data-testid="reset-submit">
        {busy ? '設定中…' : '設定新密碼並登入'}
      </Button>
    </div>
  );
}
