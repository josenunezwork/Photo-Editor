/**
 * Shallow own-key equality for the successor checks that accept a projected Document only when
 * nothing outside the reviewed fields moved. Keys listed in `except` must exist on both sides but
 * may hold different values; every other key compares with Object.is, so a nested object counts as
 * unchanged only when it is the same reference.
 */
export function sameOwnFields(a: object, b: object, except: readonly PropertyKey[] = []): boolean {
  const keys = Reflect.ownKeys(a);
  return keys.length === Reflect.ownKeys(b).length && keys.every((key) => Object.hasOwn(b, key)
    && (except.includes(key) || Object.is(Reflect.get(a, key), Reflect.get(b, key))));
}
