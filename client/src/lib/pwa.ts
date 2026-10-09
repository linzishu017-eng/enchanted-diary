import { registerSW } from 'virtual:pwa-register';

const CHECK_EVERY_MS = 30 * 60 * 1000;

let updateReady = false;
let busy = false;
let applyUpdate: ((reload?: boolean) => Promise<void>) | undefined;

function applyIfSafe() {
  // Reloading mid-conversation would wipe unsent ink, so wait until the diary is closed
  // or the app is in the background.
  if (updateReady && applyUpdate && (!busy || document.visibilityState === 'hidden')) {
    updateReady = false;
    void applyUpdate(true);
  }
}

/** Tell the updater whether the user is mid-conversation. */
export function setDiaryBusy(value: boolean) {
  busy = value;
  applyIfSafe();
}

/**
 * Registers the service worker and keeps installed apps from being stuck on an old build:
 * it checks for a new version on launch, when the app returns to the foreground, and
 * periodically, then swaps it in at a moment that will not interrupt writing.
 */
export function startServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  applyUpdate = registerSW({
    immediate: true,
    onNeedRefresh() {
      updateReady = true;
      applyIfSafe();
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      const check = () => {
        if (navigator.onLine) registration.update().catch(() => {});
      };
      setInterval(check, CHECK_EVERY_MS);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') check();
        applyIfSafe();
      });
    },
  });
}
