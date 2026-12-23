// A share can arrive before every open page is closed, so a new version takes over right away.
self.addEventListener('install', () => self.skipWaiting());

// Android hands a share to the installed app as a form posted to /share (share_target in the manifest). It is kept
// here for the page at the same address, which asks where it goes.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'POST' || new URL(event.request.url).pathname !== '/share') return;
  event.respondWith(keepShare(event.request));
});

async function keepShare(request) {
  const cache = await caches.open('share');
  await cache.put('/share/form', new Response(await request.blob(), { headers: { 'content-type': request.headers.get('content-type') } }));
  return Response.redirect('/share', 303);
}

self.addEventListener('push', (event) => {
  const { title, body, url } = event.data.json();
  event.waitUntil(self.registration.showNotification(title, { body, icon: '/icon-192.png', data: { url } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data.url));
});
