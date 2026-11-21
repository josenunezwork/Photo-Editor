import { isRecord } from '@/lib/guards';

type Schema = Record<string, unknown>;
const MIN_SHARED_SCHEMA_LENGTH = 96;

// These are the child-schema positions used by the engine. Other values, including enum literals, are copied as data.
function mapChildren(schema: Schema, visit: (child: Schema) => Schema): Schema {
  const map = (child: unknown) => isRecord(child) ? visit(child) : child;
  return {
    ...schema,
    ...(isRecord(schema.properties) ? { properties: Object.fromEntries(Object.entries(schema.properties).map(([key, value]) => [key, map(value)])) } : {}),
    ...(isRecord(schema.items) ? { items: visit(schema.items) } : {}),
    ...(Array.isArray(schema.anyOf) ? { anyOf: schema.anyOf.map(map) } : {}),
  };
}

/** Factor identical branches without altering action choices, property order, or validation constraints. */
export function compactCodexOutputSchema(schema: Schema, original: string): string {
  const occurrences = new Map<string, number>();
  const count = (child: Schema) => {
    const key = JSON.stringify(child);
    if (key.length >= MIN_SHARED_SCHEMA_LENGTH) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    mapChildren(child, count);
    return child;
  };
  mapChildren(schema, count);

  const definitions = { ...(isRecord(schema.$defs) ? schema.$defs : {}) };
  const names = new Map<string, string>();
  let nextId = 0;
  const reuse = (child: Schema): Schema => {
    const key = JSON.stringify(child);
    if ((occurrences.get(key) ?? 0) < 2) return mapChildren(child, reuse);
    let name = names.get(key);
    if (name === undefined) {
      do { name = `codexShared${++nextId}`; } while (Object.hasOwn(definitions, name));
      names.set(key, name);
      definitions[name] = mapChildren(child, reuse);
    }
    return { $ref: `#/$defs/${name}` };
  };
  const shared = mapChildren(schema, reuse);
  if (names.size === 0) return original;
  const compact = JSON.stringify({ ...shared, $defs: definitions });
  return Buffer.byteLength(compact) < Buffer.byteLength(original) ? compact : original;
}
