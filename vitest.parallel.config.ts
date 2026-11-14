import base from './vitest.config';
import { excludedUnitTests, listFiles, TEST_GROUPS } from './scripts/gate.mjs';
import { withTwoSourceWorkerProjects } from './tests/runner/isolated-projects';

// The canonical helper returns its original base for this explicit alternate config.
// All coverage includes, reports and thresholds therefore remain owned by that base.
const selected = process.env.GATE_UNIT_GROUPS?.split(',').filter(Boolean);
if (selected?.some(id => !TEST_GROUPS.some(group => group.kind === 'unit' && group.id === id))) {
  throw new Error('GATE_UNIT_GROUPS contains an unknown unit group.');
}
const excluded = excludedUnitTests(selected ?? TEST_GROUPS.filter(group => group.kind === 'unit').map(group => group.id), [...listFiles(), ...listFiles(undefined, 'src'), 'tests/e2e/agent-run-live-score.test.ts']);
export default withTwoSourceWorkerProjects({
  ...base,
  test: { ...base.test, exclude: [...base.test?.exclude ?? [], ...excluded] },
});
