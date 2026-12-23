/** 背景整理省讀取：同樣的內容幾小時內做過就不再做（記在這支手機） */
const PREFIX = 'lw-run:';

export function hashText(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i += 1) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0;
  return `${text.length}.${h.toString(36)}`;
}

export function ranRecently(key: string, sig: string, hours: number, now = Date.now()): boolean {
  try {
    const [at, old] = (localStorage.getItem(PREFIX + key) ?? '').split('|');
    return old === hashText(sig) && now - Number(at) < hours * 3_600_000;
  } catch { return false; }
}

export function markRan(key: string, sig: string, now = Date.now()): void {
  try { localStorage.setItem(PREFIX + key, `${now}|${hashText(sig)}`); } catch { /* 私密模式存不了就每次都做 */ }
}

export function clearRunMarks(): void {
  try { for (const k of Object.keys(localStorage)) if (k.startsWith(PREFIX)) localStorage.removeItem(k); } catch { /* 忽略 */ }
}
