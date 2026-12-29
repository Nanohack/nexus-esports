const nexusAllowedNotificationRoutes=["/admin.html","/?page=profile","/?page=notifications","/?page=registration","/"];
function nexusNotificationTarget(data){
  const base=nexusAllowedNotificationRoutes.includes(data?.url)?data.url:"/";
  if(base==="/admin.html")return base;
  const userId=typeof data?.user_id==="string"&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(data.user_id)?data.user_id:null;
  if(!userId)return base;
  const label=String(data.account_label||"Nexus Player").replace(/^@/,"").slice(0,40);
  return base+(base.includes("?")?"&":"?")+"nexus_for="+encodeURIComponent(userId)+"&nexus_account="+encodeURIComponent(label);
}
self.addEventListener("push", event => {
  let data;try{data=event.data?.json()||{}}catch{return}
  if(!data.title)return;
  const base=nexusAllowedNotificationRoutes.includes(data.url)?data.url:"/";
  event.waitUntil(self.registration.showNotification(data.title,{
    body:data.body||"",icon:"/apple-touch-icon.png",badge:"/favicon-48.png",vibrate:[100,60,120],
    tag:data.tag||undefined,
    data:{url:base,user_id:data.user_id||null,account_label:data.account_label||null}
  }));
});
self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target=nexusNotificationTarget(event.notification.data||{});
  event.waitUntil(clients.openWindow(target));
});
