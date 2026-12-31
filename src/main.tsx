import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { applyAppearance, loadAppearance, watchSystemAppearance } from './lib/platform/appearance';
import { installGlobalErrorHandlers } from './lib/platform/errorLog';
import { startProjectTabPresence } from './lib/library/libraryNotifications';
import { setLacksHands } from './lib/shell/askLacks';
import { consumeEngineOfferFromLocation, setEngineLinkGiver, watchEngineLinks } from './lib/shell/engineOffer';
import { applyExperienceMode, loadExperienceMode } from './lib/shell/experienceMode';
import { useAgentWorkspaceStore } from './lib/shell/agentWorkspaceLayout';
import { openAskEntry } from './lib/shell/askEntryRouting';
import { useEditorStore } from './state/editorStore';
import { startLibrary } from './state/libraryStore';
import { hostedAccessConfig } from './lib/hosted/config';
import { isRetiredOfflineCacheName } from './lib/hosted/retiredOfflineCaches';
import { bootPlatformHost } from './lib/platform/host/platformHost';
import { announceOpenWindow } from './lib/platform/openWindows';
import {
  markServiceWorkerUpdateReady,
  scheduleServiceWorkerUpdateChecks,
  watchForServiceWorkerUpdate,
} from './lib/platform/swUpdate';
import { scheduleOfflineWarm } from './lib/platform/offlineWarm';
import { scheduleSafetyCopies } from './lib/platform/safetyCopiesStart';
import { installMotionInput } from './ui/primitives/motionInput';
import { AppErrorBoundary } from './ui/AppErrorBoundary';
import './index.css';
import { APP_NAME } from '@/lib/brand';

// ADR 0097: an image-worker link's one-run token leaves the address bar before anything else reads the location.
consumeEngineOfferFromLocation();
// Opened in this running tab, the same link changes only the fragment. It lands in Ask as at boot, unless the person
// is on the Home screen or a project page: those they leave by their own press.
watchEngineLinks(() => {
  if (!useEditorStore.getState().hubOpen && !useAgentWorkspaceStore.getState().open) openAskEntry(__AGENT_RUNS__);
});

// Capture otherwise-invisible failures (uncaught errors, unhandled promise
// rejections) into a local, exportable diagnostic log before anything mounts,
// so even a throw during the very first render is recorded. Never sends data
// anywhere — the buffer only feeds the user-triggered "Copy diagnostics" UI.
installGlobalErrorHandlers();
startProjectTabPresence();
announceOpenWindow();

// Announce the running build once so a bug report screenshot of the console
// pins the exact bundle — the PWA can serve a stale shell long after a deploy.
// Routing it through the error log instead would hide it from the very console
// screenshot it exists to appear in.
// eslint-disable-next-line no-console -- deliberate: the one intended console line in the bundle.
console.info(APP_NAME, __APP_VERSION__, __BUILD_SHA__);

// Apply the persisted theme/accent before the first paint so there is no flash
// of the default dark palette when the user has chosen light or a custom accent.
applyAppearance(loadAppearance());
watchSystemAppearance();
applyExperienceMode(loadExperienceMode());
installMotionInput();

const hostedAccessEnabled = hostedAccessConfig().config.enabled;

// A hosted build requires a current server lease. Start retiring any worker and
// cache left by an older offline build before React mounts; the hosted output
// also serves a non-fetching kill-switch worker so returning clients converge
// even before this bundle executes.
if (import.meta.env.PROD && hostedAccessEnabled) {
  document.querySelector('link[rel="manifest"]')?.remove();
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker.getRegistrations().then((registrations) => (
      Promise.all(registrations.map((registration) => registration.unregister()))
    )).catch(() => {
      /* retiring an older offline build is best-effort; a hosted lease never depends on it */
    });
  }
  if ('caches' in window) {
    void window.caches.keys().then((keys) => (
      Promise.all(keys.filter(isRetiredOfflineCacheName).map((key) => window.caches.delete(key)))
    )).catch(() => {
      /* retiring an older offline build is best-effort; a hosted lease never depends on it */
    });
  }
}

/** The longest the first drawing waits for the projects on this device. */
const PROJECTS_FIRST_MS = 120;

function draw(): void {
  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>,
  );
}

/** Reads the projects first, so the Projects page is drawn once, with them, and not once empty and then again. */
function mount(): void {
  if (hostedAccessEnabled || !useEditorStore.getState().hubOpen) return draw();
  // A year of projects takes longer to read than a week's: the page's own code arrives in that time, not after it.
  void import('./ui/hub/ProjectsSection').catch(() => undefined);
  const waited = new Promise<void>((resolve) => { setTimeout(resolve, PROJECTS_FIRST_MS); });
  void Promise.race([startLibrary(), waited]).then(draw, draw);
}

// A browser starts at once; a desktop shell's host is installed first.
void bootPlatformHost(mount);

// Test-only agent driver (src/driver). The operand order is the guard: a default production build folds
// `import.meta.env.DEV` to `false` and the flag to `undefined`, so the condition is constant-false and the chunk is
// never emitted; `privacy:inspect:dist` fails a dist that still names `__gimpshopDriver`.
if (import.meta.env.DEV || import.meta.env.VITE_GIMPSHOP_DRIVER === 'true') void import('./driver/installDriver').then((m) => m.installDriver());

// Without it the app keeps working; a killed browser then loses what was saved in its last seconds.
void import('./lib/platform/storageDiary').then(m => m.keepStorageDiary()).catch(() => undefined);

scheduleSafetyCopies(async () => (await import('./ui/projects/safety-copies-lazy/safetyCopiesStore')).loadSafetyCopies());
setEngineLinkGiver(async () => { const link = await import('./ui/automation/agentRun/generalImage/generalImageConnection'); await link.probeEngineOnAskOpen(); return link.generalImageSessionAddress(); });
setLacksHands(async () => (await import('./ui/automation/agentRun/setRun/fetchLacks')).LACKS_HANDS);

// Register the service worker in production builds only, so the dev server is
// never shadowed by a cached shell. Resolved against BASE_URL so it works from
// a GitHub Pages project subpath as well as a root deploy.
if (import.meta.env.PROD && !hostedAccessEnabled && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker
      .register(swUrl)
      .then((registration) => {
        // A new worker activates immediately (skipWaiting + clients.claim), so
        // an open tab would otherwise run stale JS against the fresh cache with
        // no signal. Surface a Reload affordance instead of swapping silently.
        watchForServiceWorkerUpdate(registration, markServiceWorkerUpdateReady);
        scheduleServiceWorkerUpdateChecks(registration);
        // A first visit has no active worker yet; `ready` waits for it.
        void navigator.serviceWorker.ready.then((active) => { scheduleOfflineWarm(active); });
      })
      .catch(() => {
        /* offline support is a progressive enhancement; ignore registration errors */
      });
  });
}
