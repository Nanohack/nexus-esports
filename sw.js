self.addEventListener("push", event => {
  let data;try{data=event.data?.json()||{}}catch{return}
  if(!data.title)return;
  const target=["/admin.html","/?page=profile","/?page=notifications","/?page=registration","/"].includes(data.url)?data.url:"/";
  event.waitUntil(self.registration.showNotification(data.title,{body:data.body||"",icon:"/apple-touch-icon.png",badge:"/favicon-48.png",vibrate:[100,60,120],tag:data.tag||undefined,data:{url:target}}));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target=["/admin.html","/?page=profile","/?page=notifications","/?page=registration","/"].includes(event.notification.data?.url)?event.notification.data.url:"/";
  event.waitUntil(clients.openWindow(target));
});

