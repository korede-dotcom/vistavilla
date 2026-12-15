(() => {
  'use strict';
  const byId = id => document.getElementById('vv-' + id);
  const nav = byId('nav'), menu = byId('menu'), shade = byId('shade');
  const mobile = matchMedia('(max-width:991.98px)');
  const bell = byId('bell'), profile = byId('user'), inbox = byId('inbox');
  const tools = document.querySelector('#vv-top .app-tools-launcher');

  function drawer(open) {
    if (!nav) return;
    nav.hidden = !open;
    shade.hidden = !mobile.matches || !open;
    menu.setAttribute('aria-expanded',String(open));
    menu.firstElementChild.className = open && mobile.matches ? 'fas fa-times' : 'fas fa-bars';
    const page = document.querySelector('.main-wrapper>.page-wrapper');
    if (page) page.inert = !shade.hidden;
  }
  function popover(button,open) {
    if (!button) return;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  }
  function close() {
    popover(profile,false);
    popover(bell,false);
    if (mobile.matches) drawer(false);
  }
  for (const button of [profile,bell].filter(Boolean)) {
    button.onclick = () => {
      const open = button.getAttribute('aria-expanded') !== 'true';
      close();
      popover(button,open);
      if (open && button === bell) refresh();
    };
  }
  document.addEventListener('click',e=>{
    if (!e.target.closest('#vv-top,#vv-nav')) close();
  });
  document.addEventListener('keydown',e=>{
    if (e.key !== 'Escape') return;
    const trigger = [profile,bell,menu].find(b=>b?.getAttribute('aria-expanded')==='true');
    close();
    trigger?.focus();
  });
  tools?.addEventListener('click',close);
  if (nav) {
    const resize = () => drawer(!mobile.matches);
    resize();
    mobile.addEventListener('change',resize);
    menu.onclick = () => {
      const open = nav.hidden;
      close();
      drawer(open);
    };
    const path = location.pathname.startsWith('/portal/bar-') ? '/portal/bar' : location.pathname;
    const links = [...nav.querySelectorAll('a')];
    const current = links.find(a=>a.getAttribute('href')===path);
    current?.setAttribute('aria-current','page');
    const expand = (link,open) => {
      link.setAttribute('aria-expanded',String(open));
      link.nextElementSibling.hidden = !open;
    };
    for (const a of nav.querySelectorAll('.submenu>a')) {
      expand(a,a.parentElement.contains(current || null));
      a.onclick = event=>{
        event.preventDefault();
        expand(a,a.nextElementSibling.hidden);
      };
    }
    const search = nav.querySelector('input');
    search.oninput = () => {
      const term = search.value.trim().toLowerCase();
      for (const row of nav.querySelectorAll(':scope>ul>li')) {
        row.hidden = !!term && (row.matches('.vv-label') || !row.textContent.toLowerCase().includes(term));
        if (row.matches('.submenu')) expand(row.firstElementChild,term ? !row.hidden : row.contains(current || null));
      }
      byId('empty').hidden = !!nav.querySelector(':scope>ul>li:not([hidden],.vv-label)');
    };
  } else menu.hidden = true;

  if (!bell) return;
  const count = byId('count'), events = byId('events'), read = byId('read');
  let through, sequence = 0, previousId, bannerTimer;
  function announce(items){
    const current=location.pathname==='/portal/messages' ? Number(new URLSearchParams(location.search).get('thread')) : null;
    const incoming=items.find(item=>item.threadId && item.threadId!==current && !item.read && item.id>previousId);
    previousId=items[0]?.id || 0;
    if(!incoming || document.hidden || !inbox.hidden)return;
    byId('message-banner')?.remove();
    const banner=document.createElement('aside'),link=document.createElement('a'),dismiss=document.createElement('button');
    banner.id='vv-message-banner';
    banner.setAttribute('role','status');
    link.href='/portal/reception-push/open/'+incoming.id;
    link.textContent='New staff message · '+incoming.title+' →';
    dismiss.type='button';
    dismiss.setAttribute('aria-label','Dismiss message');
    dismiss.textContent='×';
    dismiss.onclick=()=>banner.remove();
    banner.append(link,dismiss);document.body.append(banner);
    clearTimeout(bannerTimer);
    bannerTimer=setTimeout(()=>banner.remove(),10000);
  }
  const format = new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
  async function refresh() {
    const version = ++sequence;
    try {
      const res = await fetch('/portal/reception-push/inbox',{cache:'no-store'});
      if (!res.ok || res.redirected) throw Error();
      const {items,unread} = await res.json();
      if (version !== sequence) return;
      announce(items);
      through = items[0]?.id;
      count.hidden = !unread;
      count.textContent = unread>99 ? '99+' : unread;
      bell.setAttribute('aria-label','Notifications, ' + unread + ' unread');
      read.disabled = !through || !unread;
      events.textContent = items.length ? '' : 'No notifications yet.';
      for (const item of items) {
        const row = document.createElement('article');
        if (!item.read) row.className = 'unread';
        const title = document.createElement('strong'), time = document.createElement('time');
        title.textContent = item.title;
        time.dateTime = item.createdAt;
        time.textContent = format.format(new Date(item.createdAt));
        const summary = document.createElement('span');
        summary.style.whiteSpace = 'pre-line';
        summary.textContent = item.body;
        row.append(title,summary);
        for (const stay of item.stays || []) {
          const preview = document.createElement('span');
          preview.className = 'vv-stay-preview';
          const guest = document.createElement('b');
          if (item.body.includes('\n') && item.stays.length===1) {
            preview.textContent = [stay.guest_name,stay.reference_id,'View booking ↗'].filter(Boolean).join(' · ');
            row.append(preview);
            continue;
          }
          guest.textContent = [stay.guest_name,'Room ' + stay.room_number,stay.room_name].filter(Boolean).join(' · ');
          const date = value => new Date(value).toLocaleDateString('en-GB',{
            day:'numeric',month:'short',year:'numeric',timeZone:'Africa/Lagos'
          });
          const amount = (stay.amount/100).toLocaleString('en-NG',{style:'currency',currency:'NGN',minimumFractionDigits:0});
          preview.append(guest,date(stay.start)+' – '+date(stay.end),document.createElement('br'),
            amount+' · '+stay.reference_id+' ↗');
          row.append(preview);
        }
        row.append(time);
        const link = document.createElement('a');
        link.href = '/portal/reception-push/open/' + item.id;
        link.append(row);
        events.append(link);
      }
      if (navigator.setAppBadge) {
        const update = unread ? navigator.setAppBadge(unread) : navigator.clearAppBadge();
        update.catch(()=>{});
      }
    } catch {
      if (version===sequence) events.textContent = 'Unable to load notifications. Reopen the bell to retry.';
    }
  }
  read.onclick = async () => {
    read.disabled = true;
    try {
      const res = await fetch('/portal/reception-push/read',{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({through})});
      if (!res.ok || res.redirected) throw Error();
      await refresh();
    } catch {
      read.disabled = false;
      events.textContent = 'Unable to mark activities read. Please retry.';
    }
  };
  refresh();
  const sync = () => { if (!document.hidden) refresh(); };
  window.addEventListener('pageshow', event => { if (event.persisted) sync(); });
  window.addEventListener('vv-inbox-update',sync);
  setInterval(sync,30000);
  document.addEventListener('visibilitychange',sync);
  navigator.serviceWorker?.addEventListener('message',event=>{
    if (event.data === 'reception-update') sync();
  });
})();
