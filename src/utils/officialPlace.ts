/**
 * 洽公地點：寫在事由最前面「【地點】事由」，名冊、簡訊、值星看板沿用事由欄位就看得到，不必另改資料格式。
 * 快選清單由建置變數 VITE_OFFICIAL_PLACES（逗號分隔）帶入；程式碼只放不指名的預設值。
 */
export const OFFICIAL_PLACES: readonly string[] = (import.meta.env?.VITE_OFFICIAL_PLACES || '上級單位,本地區,軍醫院').split(',');

const PREFIX = /^【([^】]*)】/;

export function splitPlace(reason: string): { place: string; text: string } {
  const m = PREFIX.exec(reason);
  return m ? { place: m[1], text: reason.slice(m[0].length) } : { place: '', text: reason };
}

export const withPlace = (place: string, text: string) => (place ? `【${place}】${text}` : text);

/** 洽公一定要有地點，也要寫去做什麼（只有地點不算填了事由） */
export function officialBlockers(needed: boolean, reason: string): string[] {
  if (!needed) return [];
  const { place, text } = splitPlace(reason);
  if (!place.trim()) return ['洽公事由：請選地點'];
  return text.trim().length < 2 ? ['洽公事由：還要寫去做什麼'] : [];
}
