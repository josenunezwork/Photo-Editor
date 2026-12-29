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
/* Reads the projects while the app loads; src/lib/library/projectsAhead.ts takes them, and pins the version. */
window.projectsAhead = new Promise(function (done) {
  var asked = window.indexedDB.open('gimpshop-library');
  asked.onupgradeneeded = function () { asked.transaction.abort(); };
  asked.onerror = done;
  asked.onsuccess = function () {
    var db = asked.result, read = db.version === 12 && db.transaction('projects').objectStore('projects').getAll();
    if (read) read.onsuccess = read.onerror = function () { done(read.error ? 0 : read.result); };
    else done();
    db.close();
  };
}).catch(function () {});
