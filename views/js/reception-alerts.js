(async function () {
  'use strict';
  const button = document.getElementById('reception-alerts');
  const testButton = document.getElementById('test-reception-alerts');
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
    if (testButton) testButton.disabled = !enabled;
    button.textContent = enabled ? 'Disable alerts' : 'Enable alerts';
    feedback.textContent = enabled ? 'Alerts are on for this device.' : 'Alerts are off for this device.';
  }
  try {
    const {publicKey} = await api();
    const registration = await navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'});
    await navigator.serviceWorker.ready;
    const key = Uint8Array.from(atob(publicKey.replace(/-/g,'+').replace(/_/g,'/') + '='), c=>c.charCodeAt(0));
    function stale(sub) {
      const saved = sub.options?.applicationServerKey;
      if (!saved) return false;
      const bytes = new Uint8Array(saved);
      return bytes.length !== key.length || bytes.some((value,i)=>value !== key[i]);
    }
    let subscription = await registration.pushManager.getSubscription();
    show(subscription && !stale(subscription) && Notification.permission !== 'denied' &&
      (await api('/status', subscription)).enabled);
    if (subscription && stale(subscription)) feedback.textContent = 'Enable alerts again to refresh this device’s registration.';
    button.disabled = false;
    if (testButton) testButton.onclick = async () => {
      testButton.disabled = button.disabled = true;
      feedback.textContent = 'Sending a test to this device…';
      try {
        const result = await api('/test', subscription);
        if (!result.enabled) {
          show(false);
          feedback.textContent = 'This device is no longer registered. Enable alerts again.';
          await subscription.unsubscribe();
          subscription = null;
        } else {
          feedback.textContent = result.accepted
            ? 'Test sent. Check this device’s notifications.'
            : 'The push service could not accept the test. Try again shortly.';
        }
      } catch {
        feedback.textContent = 'Could not confirm the test. Check your connection and reload.';
      } finally {
        button.disabled = false;
        testButton.disabled = !enabled;
      }
    };
    button.onclick = async () => {
      if (testButton) testButton.disabled = true;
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
          if (subscription && stale(subscription)) {
            await subscription.unsubscribe();
            subscription = null;
          }
          subscription = subscription || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:key});
          show((await api('/enable',subscription)).enabled);
        }
      } catch {
        feedback.textContent = 'Could not update alerts. Check your connection and notification permissions, then reload.';
      } finally { button.disabled = false; if (testButton) testButton.disabled = !enabled; }
    };
  } catch {
    feedback.textContent = 'Unable to check alerts. Sign in again or reload this page.';
  }
})();
