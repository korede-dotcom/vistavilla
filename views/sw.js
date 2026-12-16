'use strict';
const CACHE = 'vistavilla-public-v14';
// Only static, public files belong in offline storage.
const FILES = ['/css/app-tools.css?v=2', '/js/app-tools.js?v=2', '/offline.html', '/css/theme.css?v=5', '/css/pwa.css?v=2', '/js/theme.js?v=1', '/js/pwa.js?v=4', '/images/vistavilla-app-180.png', '/images/vistavilla-app-192.png', '/images/vistavilla-app-512.png'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(FILES)));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('vistavilla-public-') && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (FILES.includes(url.pathname + url.search)) {
    event.respondWith(fetch(event.request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        event.waitUntil(caches.open(CACHE).then(cache => cache.put(event.request, copy)));
      }
      return response;
    }).catch(() => caches.match(event.request)));
  } else if (event.request.mode === 'navigate') {
    // Entire app, including the portal: always fetch live, never cache HTML.
    event.respondWith(fetch(event.request).catch(() => caches.match('/offline.html')));
  }
});

self.addEventListener('push', event => {
  const message = event.data ? event.data.json() : {};
  if (Number.isSafeInteger(message.unread)) {
    event.waitUntil(self.clients.matchAll({type:'window'}).then(windows=>{
      for (const client of windows) client.postMessage('reception-update');
    }));
  }
  if (Number.isSafeInteger(message.unread) && self.navigator?.setAppBadge) {
    event.waitUntil(self.navigator.setAppBadge(message.unread).catch(() => {}));
  }
  const display = self.registration.showNotification(message.title || 'Activity alerts', {
    body: message.body || 'Open Activity Logs for details.',
    icon: '/images/vistavilla-app-192.png',
    ...(message.tag ? {tag:message.tag} : {}),
    data: {alertId:message.alertId}
  });
  event.waitUntil(display);
  if (message.testId) {
    const report = async displayed => {
      const pages = await self.clients.matchAll({type:'window',includeUncontrolled:true});
      for (const page of pages) page.postMessage({type:'push-test',testId:message.testId,displayed});
    };
    event.waitUntil(display.then(() => report(true), () => report(false)));
  }
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  const id = event.notification.data?.alertId;
  const path = Number.isSafeInteger(id) && id > 0
    ? '/portal/reception-push/open/' + id : '/portal/activity-logs';
  event.waitUntil(self.clients.openWindow(path));
});
