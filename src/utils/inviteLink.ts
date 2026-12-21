/** 邀請連結：…/#/activate/開通碼。點開就是首次開通頁，開通碼自動帶入，不必再手動複製貼上。 */
export function inviteLink(origin: string, code: string): string {
  return `${origin}/#/activate/${encodeURIComponent(code)}`;
}

/** 連結帶進來的開通碼：只留英數、轉大寫（LINE 轉貼可能夾帶空白或標點） */
export function cleanInviteCode(raw: string | null | undefined): string {
  return (raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 32);
}
