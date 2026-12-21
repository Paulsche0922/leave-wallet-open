import { go } from '../../hooks/useHashRoute';

const KEY = 'lw_opening_pick';

/** 名冊點人 ➔ 直接打開「期初假數」並跳出這個人的填寫表（補登已休假與期初假數合併成同一個入口） */
export function openOpeningEntryFor(personId: string) {
  try { sessionStorage.setItem(KEY, personId); } catch { /* 私密模式不能存就只跳頁 */ }
  go('people', 'opening');
}

export function takeOpeningEntryPick(): string | null {
  try {
    const v = sessionStorage.getItem(KEY);
    if (v) sessionStorage.removeItem(KEY);
    return v;
  } catch { return null; }
}
