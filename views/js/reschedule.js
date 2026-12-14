(() => {
  const form = document.getElementById('moveBooking');
  const date = form.elements.start;
  const rooms = form.elements.room_id;
  const check = document.getElementById('checkRooms');
  const save = document.getElementById('saveMove');
  const status = document.getElementById('moveStatus');
  let version = 0;
  function resetRooms() {
    version++;
    rooms.replaceChildren();
    rooms.disabled = save.disabled = true;
    status.textContent = 'Choose a date to check availability.';
  }
  async function request(action) {
    const url = '/portal/edit-booking/' + encodeURIComponent(form.dataset.reference) + '/' + action;
    const response = await fetch(url, {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(Object.fromEntries(new FormData(form)))});
    const result = await response.json();
    if (!result.status) throw Error(result.message);
    return result.data;
  }
  async function preview() {
    resetRooms();
    if (!date.reportValidity()) return;
    const current = version;
    status.textContent = 'Checking rooms…';
    try {
      const {rooms:list,end,sameDay} = await request('available-rooms');
      if (current !== version) return;
      const keep = list.some(room => room.current);
      status.textContent = (sameDay ? 'Later arrival today. ' : '') + 'Checkout ' + end + '. ' + (!list.length ? 'No rooms available. Try another date.' :
        keep ? 'Your current room is available.' : 'Current room unavailable. Choose another room or date.');
      if (!list.length) return;
      if (!keep) rooms.add(new Option('Choose another room',''));
      for (const room of list) {
        rooms.add(new Option([room.name, 'Room ' + room.number, room.category].filter(Boolean).join(' · ') + (room.current ? ' (current)' : ''),
          room.id, false, room.current));
      }
      rooms.disabled = false;
      save.disabled = !rooms.value;
    } catch (error) {
      if (current === version) status.textContent = error.message;
    }
  }
  date.oninput = resetRooms;
  date.onchange = check.onclick = preview;
  rooms.onchange = () => { save.disabled = !rooms.value; };
  form.onsubmit = async event => {
    event.preventDefault();
    if (save.disabled) return;
    const pending = request('reschedule');
    date.disabled = rooms.disabled = check.disabled = save.disabled = true;
    status.textContent = 'Saving…';
    try {
      await pending;
      location.assign(document.getElementById('bookingBack').href);
    } catch (error) {
      resetRooms();
      date.disabled = check.disabled = false;
      status.textContent = error.message;
    }
  };
})();
