import base from './vitest.config';
import { applyVitestTune } from './scripts/gate/vitestTune.mjs';
import { excludedUnitTests, listFiles, unitGroups } from './scripts/gate.mjs';
import { withTwoSourceWorkerProjects } from './tests/runner/isolated-projects';

// The canonical helper returns its original base for this explicit alternate config.
// All coverage includes, reports and thresholds therefore remain owned by that base.
const selected = unitGroups(process.env.GATE_UNIT_GROUPS);
const excluded = excludedUnitTests(selected, [...listFiles(), ...listFiles(undefined, 'src'), ...listFiles(undefined, 'tests/unit')]);
// GATE_VITEST_TUNE unset returns the wrapper's config unchanged (see scripts/gate/vitestTune.mjs).
export default applyVitestTune(withTwoSourceWorkerProjects({
  ...base,
  test: { ...base.test, exclude: [...base.test?.exclude ?? [], ...excluded] },
}));
