import { useState } from 'react';
import { MessageSquareText } from 'lucide-react';
import { db } from '../../config/firebase';
import { saveSmsNote, SMS_NOTE_MAX } from '../../services/smsNoteService';

/** 連長核定臨時請假／續假時填「簡訊事由」：只有這段會出現在值星回報簡訊（原事由不外流） */
export default function SmsNoteEditor({ leaveRequestId, personId, actorUid, current }: {
  leaveRequestId: string; personId: string; actorUid: string; current?: string;
}) {
  const [text, setText] = useState(current ?? '');
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [open, setOpen] = useState(!!current);
  const dirty = text.trim() !== (current ?? '');
  const save = async () => {
    setState('saving');
    try { await saveSmsNote(db, { leaveRequestId, personId, note: text, actorUid }); setState('saved'); }
    catch { setState('error'); }
  };
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} data-testid={`sms-note-open-${leaveRequestId}`}
        className="tap flex min-h-[44px] items-center gap-1 text-xs font-bold text-sky-800 underline">
        <MessageSquareText size={14} />＋ 加值星簡訊事由（選填，沒填簡訊就不寫事由）
      </button>
    );
  }
  return (
    <div className="rounded-lg bg-sky-50 p-2 ring-1 ring-sky-200" data-testid={`sms-note-${leaveRequestId}`}>
      <div className="mb-1 flex items-center gap-1 text-xs font-bold text-sky-900">
        <MessageSquareText size={14} />值星簡訊事由（選填；本人寫的事由不會進簡訊，病因等私事請寫簡短說法）
      </div>
      <div className="flex gap-1.5">
        <input className="h-11 min-w-0 flex-1 rounded-lg border border-sky-300 bg-white px-2 text-sm" maxLength={SMS_NOTE_MAX}
          placeholder="例：家中有事" value={text} onChange={(e) => { setText(e.target.value); setState('idle'); }} />
        <button type="button" disabled={!dirty || state === 'saving'} onClick={save}
          className="tap h-11 shrink-0 rounded-lg bg-sky-700 px-3 text-sm font-bold text-white disabled:opacity-40">
          {state === 'saving' ? '存檔中' : '存簡訊事由'}
        </button>
      </div>
      {state === 'saved' && <div className="mt-1 text-xs font-bold text-emerald-700">✓ 已存，值星簡訊會顯示「（臨時請假：{text.trim() || '—'}）」</div>}
      {state === 'error' && <div className="mt-1 text-xs font-bold text-red-700">存檔失敗（僅連長或代理管理者可填）</div>}
    </div>
  );
}
