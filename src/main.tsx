import React from 'react';
import ReactDOM from 'react-dom/client';

import App from './App';
import { applyAppearance, loadAppearance, watchSystemAppearance } from './lib/appearance';
import { applyExperienceMode, loadExperienceMode } from './lib/experienceMode';
import './index.css';

// Apply the persisted theme/accent before the first paint so there is no flash
// of the default dark palette when the user has chosen light or a custom accent.
applyAppearance(loadAppearance());
watchSystemAppearance();
applyExperienceMode(loadExperienceMode());

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Register the service worker in production builds only, so the dev server is
// never shadowed by a cached shell. Resolved against BASE_URL so it works from
// a GitHub Pages project subpath as well as a root deploy.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const swUrl = `${import.meta.env.BASE_URL}sw.js`;
    navigator.serviceWorker.register(swUrl).catch(() => {
      /* offline support is a progressive enhancement; ignore registration errors */
    });
  });
}
