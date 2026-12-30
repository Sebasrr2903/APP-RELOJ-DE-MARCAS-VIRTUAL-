self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const pages=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const page=pages.find(client=>new URL(client.url).pathname==='/');
    if (page) {
      await page.focus();
      page.postMessage(event.notification.tag.startsWith('inbox-')?'open-inbox':'open-mark-form');
    } else await self.clients.openWindow('/');
  })());
});
