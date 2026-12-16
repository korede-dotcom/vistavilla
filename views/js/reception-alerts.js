(async function () {
  'use strict';
  const button = document.getElementById('reception-alerts');
  const testButton = document.getElementById('test-reception-alerts');
  const localButton = document.getElementById('local-alert-test');
  const feedback = document.getElementById('reception-feedback');
  if (!window.isSecureContext || !('Notification' in window) ||
      !('PushManager' in window) || !navigator.serviceWorker) {
    feedback.textContent = 'Open the portal over HTTPS in a browser with push support. On iPhone or iPad, add it to your Home Screen and open it there.';
    return;
  }
  function serialize(sub) {
    const data = sub.toJSON ? sub.toJSON() : sub;
    if (data.keys?.auth && data.keys?.p256dh) return data;
    function encode(name) {
      const key = sub.getKey(name);
      if (!key) throw Error('Missing subscription key');
      return btoa(String.fromCharCode(...new Uint8Array(key)))
        .replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/, '');
    }
    return {endpoint:sub.endpoint, keys:{auth:encode('auth'),p256dh:encode('p256dh')}};
  }
  async function api(action = '', subscription, testId) {
    const options = subscription ? {method:'POST', headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...serialize(subscription),testId})} : {};
    const response = await fetch('/portal/reception-push' + action, options);
    if (!response.ok || response.redirected) throw Object.assign(Error('Request failed'), {status:response.status,redirected:response.redirected});
    return response.json();
  }
  let enabled = false;
  function show(state) {
    enabled = state;
    if (testButton) testButton.disabled = !enabled;
    if (localButton) localButton.disabled = !enabled;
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
    let pending, timer;
    function stopTest() {
      pending = null;
      if (timer) clearTimeout(timer);
      timer = null;
    }
    navigator.serviceWorker.addEventListener?.('message', ({data}) => {
      if (!pending || data?.type !== 'push-test' || data.testId !== pending) return;
      stopTest();
      feedback.textContent = data.displayed
        ? 'The push reached this browser and it accepted the notification. If hidden, check app and site notification settings.'
        : 'The push reached this browser but it could not show the notification. Check notification permissions.';
    });
    if (localButton) localButton.onclick = async () => {
      stopTest();
      try {
        await registration.showNotification('Vistavilla device check', {
          body:'This notification came directly from your browser.'
        });
        feedback.textContent = 'Check the notification tray. If the device check is missing, allow notifications for the browser and this site.';
      } catch {
        feedback.textContent = 'The browser could not display a local notification. Check app and site permissions.';
      }
    };
    if (testButton) testButton.onclick = async () => {
      testButton.disabled = button.disabled = true;
      feedback.textContent = 'Sending a test to this device…';
      try {
        stopTest();
        pending = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('');
        const result = await api('/test', subscription, pending);
        if (!pending) return;
        if (!result.enabled) {
          show(false);
          feedback.textContent = 'This device is no longer registered. Enable alerts again.';
          await subscription.unsubscribe();
          subscription = null;
        } else if (result.accepted) {
          feedback.textContent = 'Test sent. Waiting for this browser to confirm receipt…';
          timer = setTimeout(() => {
            stopTest();
            feedback.textContent = 'No confirmation after 20 seconds. Tap Check device notifications to test the browser separately.';
          }, 20000);
        } else {
          feedback.textContent = 'Push request failed' + (result.status ? ' (HTTP ' + result.status + ')' : '') + '. Try again shortly.';
        }
      } catch {
        feedback.textContent = 'Could not confirm the test. Check your connection and reload.';
      } finally {
        if (!timer) stopTest();
        button.disabled = false;
        testButton.disabled = !enabled;
      }
    };
    button.onclick = async () => {
      stopTest();
      if (testButton) testButton.disabled = true;
      button.disabled = true;
      let stage = enabled ? 'disable alerts' : 'request notification permission';
      try {
        if (enabled) {
          await api('/disable',subscription);
          show(false);
          await subscription.unsubscribe();
          subscription = null;
        } else {
          // Let Samsung Internet prompt from subscribe() while the tap is still active.
          const promptOnSubscribe = !subscription && Notification.permission === 'default' &&
            /SamsungBrowser/i.test(navigator.userAgent);
          if (!promptOnSubscribe && Notification.permission !== 'granted' &&
              await Notification.requestPermission() !== 'granted') {
            feedback.textContent = 'Allow notifications in your browser or device settings to receive alerts.';
            return;
          }
          stage = 'register with the browser push service';
          if (subscription && stale(subscription)) {
            await subscription.unsubscribe();
            subscription = null;
          }
          if (!subscription) {
            const manager = registration.pushManager;
            const subscribe = () => manager.subscribe({userVisibleOnly:true,applicationServerKey:key});
            try {
              subscription = await subscribe();
            } catch (error) {
              if (error.name !== 'InvalidStateError') throw error;
              // Another tab or a previous registration may have changed the browser key.
              const current = await manager.getSubscription();
              if (!current || !stale(current)) throw error;
              await current.unsubscribe();
              subscription = await subscribe();
            }
          }
          stage = 'save this device on the server';
          show((await api('/enable',subscription)).enabled);
        }
      } catch (error) {
        if (error.redirected || error.status === 401) {
          feedback.textContent = 'Sign in again and retry enabling alerts.';
        } else if (error.name === 'NotAllowedError' || Notification.permission === 'denied') {
          feedback.textContent = 'Allow notifications for this site and for your browser in device settings, then retry.';
        } else if (error.status === 400 && subscription) {
          const host = new URL(subscription.endpoint).hostname;
          feedback.textContent = 'The server rejected the push registration for ' + host + ' (HTTP 400). Try Chrome.';
        } else {
          const code = error.status ? 'HTTP ' + error.status : error.name;
          feedback.textContent = 'Could not ' + stage + ' (' + code + '). Retry or open the portal in Chrome.';
        }
      } finally { button.disabled = false; if (testButton) testButton.disabled = !enabled; }
    };
  } catch {
    feedback.textContent = 'Unable to check alerts. Sign in again or reload this page.';
  }
})();
