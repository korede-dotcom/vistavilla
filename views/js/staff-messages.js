(async()=>{
  'use strict';
  const el=id=>document.getElementById(id);
  const params=new URLSearchParams(location.search);
  const thread=Number(params.get('thread'));
  const creating=params.has('new')&&!!document.querySelector('#mail-index a[href="?new=1"]');
  const error=message=>{el('mail-error').textContent=message;};
  const date=value=>new Date(value).toLocaleString('en-GB',{timeZone:'Africa/Lagos',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const node=(tag,text)=>{const element=document.createElement(tag);element.textContent=text;return element;};
  async function api(path,body){
    const res=await fetch('/portal/messages/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'});
    if(res.redirected)throw Error('Please sign in again.');
    if(!res.ok)throw Error(res.status===404?'Conversation unavailable.':res.status===400?'Check your message and staff selection.':'Unable to complete this action. Please try again.');
    return res.json();
  }
  const run=fn=>async event=>{
    event?.preventDefault();
    try{await fn();}catch(e){error(e.message);}
  };
  async function list(){
    const {threads,unread}=await api('list');
    const links=threads.map(t=>{
      const link=node('a','');
      link.href='?thread='+t.id;
      link.className='thread'+(unread.includes(t.id)?' unseen':'');
      link.append(node('strong',t.subject),node('time',date(t.updatedAt)),node('span',t.lastMessage));
      return link;
    });
    if(!links.length){
      const empty=node('p','No conversations yet. Messages from your team will appear here.');
      empty.className='empty';links.push(empty);
    }
    el('threads').replaceChildren(...links);
  }
  const poll=fn=>{
    const refresh=run(async()=>{if(!document.hidden)await fn();});
    document.addEventListener('visibilitychange',refresh);
    window.addEventListener('pageshow',e=>{if(e.persisted)refresh();});
    navigator.serviceWorker?.addEventListener('message',e=>{if(e.data==='reception-update')refresh();});
    setInterval(refresh,thread?8000:30000);
  };
  if(!thread&&!creating){poll(list);return run(list)();}
  el('mail-index').hidden=true;el('mail-room').hidden=false;
  el('topic').hidden=el('topic').disabled=!!thread;
  el('history').hidden=el('invite').hidden=!thread;
  for(const id of ['sharing','add-people','cancel-invite'])el(id).hidden=!thread;
  const recipients=()=>Array.from(el('directory').querySelectorAll('input:checked'),box=>box.value);
  async function people(){
    const staff=await api('staff?thread='+thread);
    el('people').hidden=false;
    el('lookup').value='';el('everyone').checked=false;
    el('directory').replaceChildren(...staff.map(person=>{
      const label=node('label',''),box=node('input','');
      box.type='checkbox';box.value=person.key;
      label.append(box,person.name+' · '+person.role);
      return label;
    }));
    if(!staff.length)el('directory').textContent='No other active staff available.';
  }
  el('invite').onclick=run(people);
  el('cancel-invite').onclick=()=>{el('people').hidden=true;};
  el('lookup').oninput=()=>{
    for(const row of el('directory').children)row.hidden=!row.textContent.toLowerCase().includes(el('lookup').value.trim().toLowerCase());
    el('everyone').checked=false;
  };
  el('everyone').onchange=()=>{
    for(const row of el('directory').children)if(!row.hidden)row.firstChild.checked=el('everyone').checked;
  };
  const history=el('history');
  let first=0,last=0,seen=0,loading=false;
  function bubble(message){
    const item=node('article','');item.className=message.mine?'bubble mine':'bubble';
    item.append(node('strong',message.mine?'You':message.author));
    if(message.text)item.append(node('p',message.text));
    if(message.hasPhoto){
      const link=node('a',''),image=node('img','');
      link.href='/portal/messages/photo/'+thread+'/'+message.id;
      link.target='_blank';link.rel='noopener';
      image.alt='Photo from '+message.author;image.src=link.href;
      image.onload=()=>{if(message.id===last)history.scrollTop=history.scrollHeight;};
      link.append(image);item.append(link);
    }
    item.append(node('time',date(message.createdAt)));
    return item;
  }
  async function load(older=false){
    if(loading)return;
    loading=true;
    try{
      const data=await api('thread/'+thread+(older?'?before='+first:last?'?after='+last:''));
      el('subject').textContent=data.subject;
      if(data.people)el('participants').textContent=data.people.join(' · ');
      if(data.memberCount && !data.people && data.memberCount!==Number(el('participants').dataset.count)){
        const updated=await api('thread/'+thread);
        el('participants').textContent=updated.people.join(' · ');
      }
      if(data.memberCount)el('participants').dataset.count=data.memberCount;
      const rows=data.messages;
      if(!last||older)el('older').hidden=rows.length<50;
      if(rows.length){
        const height=history.scrollHeight;
        const nearBottom=height-history.scrollTop-history.clientHeight<100;
        if(older){
          el('bubbles').prepend(...rows.map(bubble));
          history.scrollTop+=history.scrollHeight-height;
        }else{
          el('bubbles').append(...rows.map(bubble));
          if(!last||nearBottom||rows.at(-1).mine)history.scrollTop=history.scrollHeight;
          last=rows.at(-1).id;
        }
        if(!first||older)first=rows[0].id;
      }
      if(last>seen&&!document.hidden&&history.scrollHeight-history.scrollTop-history.clientHeight<100){
        const through=last;
        await api('read',{thread,through});seen=through;
        window.dispatchEvent(new Event('vv-inbox-update'));
      }
    }finally{loading=false;}
  }
  el('older').onclick=run(()=>load(true));
  el('people').onsubmit=run(async()=>{
    if(!thread)return;
    const selected=recipients();
    if(!selected.length)throw Error('Select staff to add.');
    el('add-people').disabled=true;
    try{
      await api('send',{thread,recipients:selected});
      el('people').hidden=true;error('');
      await load();
    }finally{el('add-people').disabled=false;}
  });
  let photo=null;
  function clearPhoto(){
    photo=null;el('photo').value='';el('attachment').hidden=true;el('thumb').removeAttribute('src');
  }
  el('remove-photo').onclick=clearPhoto;
  el('photo').onchange=run(async()=>{
    const file=el('photo').files[0];
    if(!file)return;
    clearPhoto();error('');
    el('send').disabled=el('photo').disabled=true;
    const image=new Image(),url=URL.createObjectURL(file);
    try{
      image.src=url;await image.decode();
      const canvas=document.createElement('canvas');
      for(const [edge,quality] of [[960,.72],[800,.63],[640,.58],[480,.5],[320,.45]]){
        const ratio=Math.min(1,edge/Math.max(image.naturalWidth,image.naturalHeight));
        canvas.width=Math.max(1,Math.round(image.naturalWidth*ratio));
        canvas.height=Math.max(1,Math.round(image.naturalHeight*ratio));
        const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        const jpeg=canvas.toDataURL('image/jpeg',quality);
        if(jpeg.startsWith('data:image/jpeg;base64,')&&jpeg.length-23<=81920){
          photo=jpeg.slice(23);el('thumb').src=jpeg;
          el('size').textContent=Math.ceil(photo.length*0.75/1024)+' KB';
          el('attachment').hidden=false;return;
        }
      }
      throw Error();
    }catch{throw Error('Could not prepare this photo. Try a JPEG or PNG.');}
    finally{URL.revokeObjectURL(url);el('send').disabled=el('photo').disabled=false;}
  });
  el('compose').onsubmit=run(async()=>{
    const text=el('draft').value.trim();
    if(!text&&!photo)throw Error('Write a message or attach a photo.');
    const selected=thread?[]:recipients();
    if(!thread&&!selected.length)throw Error('Select at least one staff member.');
    error('');
    const controls=['send','draft','photo','remove-photo'];
    controls.forEach(id=>el(id).disabled=true);
    try{
      const result=await api('send',{thread:thread||null,subject:el('topic').value,recipients:selected,text,photo});
      if(!thread){location.replace('?thread='+result.thread);return;}
      el('draft').value='';clearPhoto();await load();
    }finally{controls.forEach(id=>el(id).disabled=false);}
  });
  if(thread){poll(load);await run(load)();}
  else await run(people)();
})();
