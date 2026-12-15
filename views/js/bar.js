'use strict';
(() => {
  const root = document.querySelector('main.bar');
  const {day,token,tab} = root.dataset;
  const form = document.getElementById('bar-order');
  let pending = false;
  if (location.hash === '#saved') {
    const notice = document.getElementById('bar-confirmed');
    notice.textContent = tab==='sale' ? 'Sale recorded.' : 'Stock saved.';
    notice.hidden = false;
    history.replaceState(null,'',location.pathname);
  }
  for(const button of root.querySelectorAll('[data-sale]')){
    const lock=()=>{button.disabled=true;button.textContent='Locked';};
    const deadline=Date.now()+Number(button.dataset.time);
    setTimeout(lock,Number(button.dataset.time));
    button.onclick=async()=>{
      if(pending || !confirm('Remove '+button.dataset.summary+' and return the units to stock?'))return;
      if(Date.now()>=deadline)return lock();
      const error=document.getElementById('sale-error');
      error.textContent='';
      pending=button.disabled=true;
      try{
        const res=await fetch('/portal/bar-remove-sale',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({csrf:token,id:button.dataset.sale})});
        if(res.redirected)return location.assign(res.url);
        const result=await res.json();
        if(result.status)return location.reload();
        error.textContent=result.message;
      }catch{
        error.textContent='Could not confirm removal. Refresh and check sales history.';
      }
      pending=false;
      if(Date.now()<deadline)button.disabled=false;
      else lock();
    };
  }
  if (!form) return;
  const search = document.getElementById('bar-search');
  const cards = Array.from(root.querySelectorAll('.bar-drink'));
  const message = document.getElementById('bar-message');
  const heading = document.getElementById('bar-heading');
  const cart = new Map();
  const currency = new Intl.NumberFormat('en-NG',{style:'currency',currency:'NGN'});
  search.oninput = () => {
    for (const card of cards) card.hidden = !card.dataset.name.toLowerCase().includes(search.value.trim().toLowerCase());
    document.getElementById('bar-empty').hidden = cards.some(card=>!card.hidden);
  };
  function change(item,delta) {
    if (pending) return;
    message.textContent = '';
    const quantity = (cart.get(item.id)?.quantity || 0) + delta;
    if (quantity > Number(item.left)) {
      message.textContent = 'Only '+item.left+' left in stock.';
      return;
    }
    if (quantity) cart.set(item.id,{...item,quantity});
    else cart.delete(item.id);
    render();
  }
  function render() {
    const lines = document.getElementById('bar-lines');
    lines.replaceChildren();
    let total = 0;
    if (!cart.size) lines.textContent = 'Choose a drink to start.';
    for (const item of cart.values()) {
      const row = document.createElement('div');
      row.className = 'bar-row';
      const label = document.createElement('span');
      const amount = Math.round(Number(item.price)*100)*item.quantity;
      total += amount;
      label.textContent = item.name+' · '+currency.format(amount/100);
      row.append(label);
      for (const delta of [-1,1]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = delta===1 ? '+' : '−';
        button.setAttribute('aria-label',(delta===1?'Add ':'Remove ')+item.name);
        button.onclick = () => change(item,delta);
        row.append(button);
        if (delta===-1) row.append(String(item.quantity));
      }
      lines.append(row);
    }
    document.getElementById('bar-total').textContent = currency.format(total/100);
    form.querySelector('[type=submit]').disabled = !cart.size;
  }
  for (const card of cards) card.onclick = () => {
    if (pending) return;
    const item = card.dataset;
    if (tab==='sale') return change(item,1);
    heading.textContent = 'Update stock';
    for (const key of ['name','price','id','version']) form.elements[key].value = item[key];
    form.elements.totalStock.value = item.left;
    form.elements.totalStock.focus();
    form.elements.totalStock.select();
    message.textContent = '';
  };
  form.onreset = () => {
    message.textContent = '';
    if (heading) {
      heading.textContent = 'Add a drink';
      form.elements.id.value = form.elements.version.value = '';
    } else {
      cart.clear();
      render();
    }
  };
  if (tab==='sale') render();
  form.onsubmit = async event => {
    event.preventDefault();
    if (pending || (tab==='sale' && !cart.size)) return;
    const body = Object.fromEntries(new FormData(form));
    const action = tab==='sale' ? 'buy' : body.id ? 'edit-drinks' : 'create-drinks';
    body.csrf = token;
    body.day = day;
    body.cart = Array.from(cart.values(),({id,version,quantity})=>({id,version,quantity}));
    const fieldset = form.querySelector('fieldset');
    pending = fieldset.disabled = true;
    message.textContent = '';
    try {
      const response = await fetch('/portal/bar-'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
      if (response.redirected) return location.assign(response.url);
      const result = await response.json();
      if (result.status) return location.replace((tab==='sale'?'/portal/bar':'/portal/bar-all-drinks')+'?done=1#saved');
      message.textContent = result.message;
    } catch {
      message.textContent = 'Could not confirm the save. Refresh and check records before trying again.';
    }
    pending = fieldset.disabled = false;
  };
})();
