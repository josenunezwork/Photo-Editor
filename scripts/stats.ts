/**
 * Feature-count generator.
 *
 * Computes the project's headline numbers (operations, blend modes, presets,
 * layer styles, …) directly from the runtime registries so documentation never
 * drifts from the code. Run with `npm run stats` for a human-readable table, or
 * `npm run stats -- --json` for a machine-readable blob.
 *
 * Because the counts are derived from the same arrays the app ships, a stale
 * README number is impossible: change a registry and this output changes with
 * it. The registry-integrity Vitest suite guards the inverse (every registered
 * op is reachable from a menu).
 */
import { BLEND_MODES, type BlendModeDefinition } from '@/engine/blendModes';
import { OP_DEFINITIONS, opDefinitionsByCategory } from '@/engine/ops/registry';
import { OP_PRESETS } from '@/engine/ops/presets';
import { LAYER_STYLE_PRESETS } from '@/engine/layerStylePresets';
import { APP_NAME } from '@/lib/brand';
import { LAYER_STYLE_LABELS } from '@/lib/layer/layerStyleMeta';

const categories = opDefinitionsByCategory().map((group) => ({
  category: group.category,
  count: group.ops.length,
}));

const blendFamilies = BLEND_MODES.reduce<Record<string, number>>((acc, mode: BlendModeDefinition) => {
  acc[mode.family] = (acc[mode.family] ?? 0) + 1;
  return acc;
}, {});

const stats = {
  operations: OP_DEFINITIONS.length,
  operationCategories: categories.length,
  blendModes: BLEND_MODES.length,
  blendModeFamilies: blendFamilies,
  lookPresets: OP_PRESETS.length,
  layerStyles: Object.keys(LAYER_STYLE_LABELS).length,
  layerStylePresets: LAYER_STYLE_PRESETS.length,
  operationsByCategory: categories,
};

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(stats, null, 2)}\n`);
} else {
  const rows: Array<[string, string | number]> = [
    ['Non-destructive operations', stats.operations],
    ['Operation categories', stats.operationCategories],
    ['Blend modes', `${stats.blendModes} (${Object.entries(blendFamilies).map(([f, n]) => `${n} ${f}`).join(', ')})`],
    ['One-click look presets', stats.lookPresets],
    ['Layer styles', stats.layerStyles],
    ['Layer-style presets', stats.layerStylePresets],
  ];
  const label = (s: string) => s.padEnd(30);
  process.stdout.write(`\n${APP_NAME} — feature counts\n`);
  process.stdout.write('─'.repeat(46) + '\n');
  for (const [name, value] of rows) {
    process.stdout.write(`${label(name)} ${value}\n`);
  }
  process.stdout.write('─'.repeat(46) + '\n');
  process.stdout.write('Operations by category: ');
  process.stdout.write(categories.map((c) => `${c.category} ${c.count}`).join(' · ') + '\n\n');
}
