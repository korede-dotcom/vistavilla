'use strict';
(() => {
  const availableOnly = document.getElementById('available-only');
  function filterRooms() {
      const cards = document.querySelectorAll('.vv-rooms .room-box');
      cards.forEach(card=>card.hidden = availableOnly.checked && card.classList.contains('booked'));
      document.getElementById('no-rooms').hidden = [...cards].some(card=>!card.hidden);
  }
  availableOnly.addEventListener('change', filterRooms);
  filterRooms();
  async function refreshOccupancy() {
      if (document.hidden) return;
      try {
          const category = new URLSearchParams(location.search).get('id');
          const response = await fetch('/portal/add-booking/occupancy/' + encodeURIComponent(category));
          if (!response.ok) return;
          for (const {_id, status} of await response.json()) {
              const card = document.querySelector('[data-room-id="' + _id + '"]');
              if (!card) continue;
              const label = status ? 'Booked' : 'Available';
              card.classList.toggle('booked', status);
              card.classList.toggle('available', !status);
              card.querySelector('i').className = status ? 'fas fa-key' : 'fas fa-door-open';
              card.querySelector('.status').textContent = label;
              if (document.getElementById('roomModal').dataset.roomId === String(_id)) document.getElementById('modalRoomStatus').textContent = label;
          }
          filterRooms();
      } catch (error) { console.warn('Could not refresh room availability', error); }
  }
  setInterval(refreshOccupancy, 15000);
  document.addEventListener('visibilitychange', refreshOccupancy);
})();
