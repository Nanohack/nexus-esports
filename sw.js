self.addEventListener("push", event => {
  const data = event.data.json();
  event.waitUntil(self.registration.showNotification(data.title, { body: data.body, icon: "/logo.svg", data: { url: data.url } }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = event.notification.data?.url === "/admin.html" ? "/admin.html" : "/";
  event.waitUntil(clients.openWindow(target));
});
