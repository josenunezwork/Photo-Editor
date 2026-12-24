export function sameLevelsReviewFields(left: object, right: object, except: readonly string[]): boolean {
  const keys = Reflect.ownKeys(left).filter((key) => typeof key !== 'string' || !except.includes(key));
  const other = Reflect.ownKeys(right).filter((key) => typeof key !== 'string' || !except.includes(key));
  return keys.length === other.length && keys.every((key) => other.includes(key)
    && Object.getOwnPropertyDescriptor(left, key)?.value === Object.getOwnPropertyDescriptor(right, key)?.value);
}

