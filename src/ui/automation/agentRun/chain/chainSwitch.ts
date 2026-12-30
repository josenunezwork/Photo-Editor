const KEY = 'gimpshop:ask-in-steps';

/** Jobs in steps are off, and none of their code is loaded, unless `localStorage['gimpshop:ask-in-steps']` is `on`. No screen shows or sets it. */
export function isChainOn(): boolean {
  try { return localStorage.getItem(KEY) === 'on'; } catch { return false; }
}
