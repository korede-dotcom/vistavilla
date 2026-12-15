(async function () {
  'use strict';
  const button = document.getElementById('reception-alerts');
  const feedback = document.getElementById('reception-feedback');
  if (!window.isSecureContext || !('Notification' in window) ||
      !('PushManager' in window) || !navigator.serviceWorker) {
    feedback.textContent = 'Open the portal over HTTPS in a browser with push support. On iPhone or iPad, add it to your Home Screen and open it there.';
    return;
  }
  async function api(action = '', subscription) {
    const options = subscription ? {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify(subscription)} : {};
    const response = await fetch('/portal/reception-push' + action, options);
    if (!response.ok || response.redirected) throw Error('Request failed');
    return response.json();
  }
  let enabled = false;
  function show(state) {
    enabled = state;
    button.textContent = enabled ? 'Disable alerts' : 'Enable alerts';
    feedback.textContent = enabled ? 'Alerts are on for this device.' : 'Alerts are off for this device.';
  }
  try {
    const {publicKey} = await api();
    const registration = await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
    await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    show(subscription && (await api('/status', subscription)).enabled);
    button.disabled = false;
    button.onclick = async () => {
      button.disabled = true;
      try {
        if (enabled) {
          await api('/disable',subscription);
          show(false);
          await subscription.unsubscribe();
          subscription = null;
        } else {
          if (await Notification.requestPermission() !== 'granted') {
            feedback.textContent = 'Allow notifications in your browser or device settings to receive alerts.';
            return;
          }
          const key = Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/') + '='), c=>c.charCodeAt(0));
          subscription = subscription || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
          show((await api('/enable',subscription)).enabled);
        }
      } catch {
        feedback.textContent = 'Could not update alerts. Check your connection and notification permissions, then reload.';
      } finally { button.disabled = false; }
    };
  } catch {
    feedback.textContent = 'Unable to check alerts. Sign in again or reload this page.';
  }
})();
