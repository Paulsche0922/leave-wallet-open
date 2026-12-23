// 只負責手機通知；不攔截網頁讀取、不做快取，所以不影響網站更新
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('push', (e) => {
  let m = {};
  try { m = e.data.json(); } catch { /* 內容讀不到也要跳，iPhone 規定每則都要顯示 */ }
  e.waitUntil(self.registration.showNotification(m.title || '休假存摺有新消息', {
    body: m.body || '點開查看', tag: m.tag || 'news', renotify: true, icon: '/icon-192.png', badge: '/icon-192.png',
    vibrate: [200, 100, 200], data: { url: typeof m.url === 'string' && m.url.startsWith('#/') ? m.url : '#/home' },
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const hash = (e.notification.data && e.notification.data.url) || '#/home';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    if (!list.length) return self.clients.openWindow('/' + hash);
    list[0].postMessage({ type: 'lw-open', hash });
    return list[0].focus();
  }));
});
