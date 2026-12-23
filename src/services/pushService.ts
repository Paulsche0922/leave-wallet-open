import { deleteDoc, doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '../config/firebase';
import { C } from './collections';

/** 手機通知（Web Push）。沒設定公鑰的環境（本機、舊版）整個功能不出現。 */
const KEY: string = import.meta.env.VITE_PUSH_PUBLIC_KEY ?? '';
const MARK = 'lw_push_mark';

/**
 * off＝可以開、on＝已開、denied＝被手機擋住、
 * ios-install＝iPhone 要先加入主畫面、ios-old＝iOS 太舊、browser＝這個瀏覽器不支援（例如 LINE 內建）、none＝功能未啟用
 */
export type PushState = 'none' | 'off' | 'on' | 'denied' | 'ios-install' | 'ios-old' | 'browser';

export function detectPush(e: { key: string; ios: boolean; standalone: boolean; supported: boolean; permission: string; subscribed: boolean }): PushState {
  if (!e.key) return 'none';
  if (e.ios && !e.standalone) return 'ios-install';
  if (!e.supported) return e.ios ? 'ios-old' : 'browser';
  if (e.permission === 'denied') return 'denied';
  return e.permission === 'granted' && e.subscribed ? 'on' : 'off';
}

const isIos = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const isSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

const currentSub = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription() ?? null;
export async function pushState(): Promise<PushState> {
  const supported = isSupported();
  return detectPush({
    key: KEY, ios: isIos(), standalone: isStandalone(), supported,
    permission: supported ? Notification.permission : 'default', subscribed: KEY && supported ? Boolean(await currentSub()) : false,
  });
}

const keyBytes = () => Uint8Array.from(atob(KEY.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
async function subId(endpoint: string): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function save(sub: PushSubscription, uid: string, ping: boolean) {
  const { endpoint, keys } = sub.toJSON();
  await setDoc(doc(db, C.pushSubs, await subId(endpoint!)), { uid, endpoint, p256dh: keys!.p256dh, auth: keys!.auth, ping, updatedAt: serverTimestamp() });
  localStorage.setItem(MARK, `${uid}|${endpoint}`);
}

/** 按「開啟通知」：一定要由使用者點按觸發。成功後伺服器會真的送一則測試通知過來 */
export async function enablePush(uid: string): Promise<void> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('你沒有按「允許」，所以還不會跳通知');
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription() ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes() });
  await save(sub, uid, true);
}

/** 打開 App 時對一次：手機換了通知代號、重設密碼換了帳號，都會自動補登記 */
export async function syncPush(uid: string): Promise<void> {
  if (!KEY || !isSupported() || Notification.permission !== 'granted') return;
  const sub = await currentSub();
  if (sub && localStorage.getItem(MARK) !== `${uid}|${sub.endpoint}`) await save(sub, uid, false);
}

/** 關閉通知；登出時也會呼叫，換人用這支手機才不會收到上一位的通知 */
export async function disablePush(): Promise<void> {
  if (!KEY || !isSupported()) return;
  localStorage.removeItem(MARK);
  const sub = await currentSub();
  if (!sub) return;
  const id = await subId(sub.endpoint);
  await Promise.allSettled([sub.unsubscribe(), deleteDoc(doc(db, C.pushSubs, id))]);
}
