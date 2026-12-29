/* Runs before the first paint, so a saved theme never flashes the other one. Must do what applyAppearance does in src/lib/platform/appearance.ts; themeBoot.test.ts compares the two. */
(function (root) {
  var saved, theme;
  try { saved = JSON.parse(localStorage.getItem('gimpshop:appearance')).theme; } catch (e) { /* nothing saved, not JSON, or storage blocked */ }
  if (saved !== 'dark' && saved !== 'light') saved = 'system';
  theme = saved !== 'system' ? saved : window.matchMedia && !matchMedia('(prefers-color-scheme: dark)').matches ? 'light' : 'dark';
  root.dataset.theme = theme;
  root.dataset.themePreference = saved;
  root.style.colorScheme = theme;
  document.querySelectorAll('meta[name="theme-color"]').forEach(function (meta) { meta.content = theme === 'light' ? '#ececec' : '#1c1c1e'; });
})(document.documentElement);
/* Reads the projects while the app loads, for src/lib/library/projectsAhead.ts; the version is pinned there. */
window.projectsAhead = new Promise((done) => {
  const asked = indexedDB.open('gimpshop-library');
  asked.onupgradeneeded = () => asked.transaction.abort();
  asked.onerror = done;
  asked.onsuccess = () => {
    const db = asked.result, rows = [];
    if (db.version !== 12) done();
    else {
      const asked = db.transaction('projects'), store = asked.objectStore('projects');
      store.getAllKeys().onsuccess = (read) => read.target.result.forEach((key) => {
        store.get(key).onsuccess = (read) => rows.push(read.target.result);
      });
      asked.oncomplete = asked.onabort = () => done(rows);
    }
    db.close();
  };
}).catch(() => {});
