/**
 * Cache Storage names an offline build's service worker created for the app shell, which a hosted
 * build retires at boot and in its kill-switch worker: the scoped shell and spare-room caches
 * (`gimpshop-shell:<scope>:<version>`, `gimpshop-room-test:<scope>`) and the unscoped shell caches
 * of builds before 2026-12-01 (`gimpshop-v2`, `gimpshop-<git sha>`, `gimpshop-dev`,
 * `gimpshop-dev-<token>`). Never widen this to a bare `gimpshop-` prefix: that also matched
 * `gimpshop-local-models-v1` and deleted every downloaded on-device model on each hosted load.
 * vite.config.ts embeds this literal in the kill-switch worker, so it must stay self-contained.
 */
export const RETIRED_OFFLINE_CACHE_NAME = /^gimpshop-(?:shell:|room-test:|v\d+$|dev(?:-[0-9a-z]+)?$|[0-9a-f]{7,40}$)/u;

export function isRetiredOfflineCacheName(name: string): boolean {
  return RETIRED_OFFLINE_CACHE_NAME.test(name);
}
