import { useState } from 'react';
import { EmailAuthProvider, reauthenticateWithCredential, updatePassword } from 'firebase/auth';
import { KeyRound } from 'lucide-react';
import { auth } from '../../config/firebase';
import { friendlyAuthError, validatePassword } from '../../services/authAndOnboardingService';
import { Button, Field, Input, Notice, Sheet } from '../ui';

/** 首頁「改密碼」：輸入目前密碼（或假參給的臨時密碼）＋新密碼兩次，本人直接改 */
export default function ChangePasswordButton() {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(''); const [pw, setPw] = useState(''); const [pw2, setPw2] = useState('');
  const [msg, setMsg] = useState<{ tone: 'red' | 'green'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const phone = auth.currentUser?.email?.split(/[.@]/)[0] ?? '';

  const submit = async () => {
    const u = auth.currentUser;
    if (!u?.email) return;
    const bad = validatePassword(pw, pw2, phone);
    if (bad) return setMsg({ tone: 'red', text: bad });
    setBusy(true); setMsg(null);
    try {
      await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, cur));
      await updatePassword(u, pw);
      setCur(''); setPw(''); setPw2('');
      setMsg({ tone: 'green', text: '✅ 密碼已更新，下次登入請用新密碼' });
    } catch (e) {
      const code = (e as { code?: string }).code ?? '';
      setMsg({ tone: 'red', text: /wrong-password|invalid-credential/.test(code) ? '目前密碼不對（如果是假參給的臨時密碼，請照抄）' : friendlyAuthError(e, 'login') });
    } finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setMsg(null); }} data-testid="change-password-btn"
        className="tap flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-white text-sm font-bold text-stone-700 ring-1 ring-stone-200">
        <KeyRound size={16} />改密碼
      </button>
      <Sheet open={open} title="改密碼" onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <Field label="目前密碼（或假參給的臨時密碼）"><Input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
          <Field label="新密碼" hint="至少 8 碼，不可含手機號碼或末四碼"><Input type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
          <Field label="再輸入一次新密碼"><Input type="password" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></Field>
          {msg && <Notice tone={msg.tone}>{msg.text}</Notice>}
          <Button className="w-full" disabled={busy || !cur || !pw} onClick={submit}><KeyRound size={18} />{busy ? '更新中…' : '確定改密碼'}</Button>
        </div>
      </Sheet>
    </>
  );
}
