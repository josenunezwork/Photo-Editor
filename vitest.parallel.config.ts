import base from './vitest.config';
import { excludedUnitTests, listFiles, unitGroups } from './scripts/gate.mjs';
import { withTwoSourceWorkerProjects } from './tests/runner/isolated-projects';

// The canonical helper returns its original base for this explicit alternate config.
// All coverage includes, reports and thresholds therefore remain owned by that base.
const selected = unitGroups(process.env.GATE_UNIT_GROUPS);
const excluded = excludedUnitTests(selected, [...listFiles(), ...listFiles(undefined, 'src'), 'tests/e2e/agent-run-live-score.test.ts', 'tests/e2e/live-gemini-evidence-publication.test.ts']);
export default withTwoSourceWorkerProjects({
  ...base,
  test: { ...base.test, exclude: [...base.test?.exclude ?? [], ...excluded] },
});
