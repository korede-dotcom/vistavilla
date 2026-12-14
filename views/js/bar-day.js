'use strict';
(() => {
  // Use the server's remaining time so an incorrect till clock cannot loop on reload.
  const wait = Math.max(0,Number(document.currentScript.dataset.remaining)) + 500;
  const deadline = Date.now()+wait;
  function reset() {
    if (document.querySelector('#bar-order fieldset:disabled')) return setTimeout(reset,1000);
    location.replace(location.pathname);
  }
  setTimeout(reset,wait);
  window.addEventListener('pageshow',()=>{ if (Date.now()>=deadline) reset(); });
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden && Date.now()>=deadline) reset(); });
})();
