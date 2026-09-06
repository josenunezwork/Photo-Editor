import base from './vitest.config';
import { withTwoSourceWorkerProjects } from './tests/runner/isolated-projects';

// The canonical helper returns its original base for this explicit alternate config.
// All coverage includes, reports and thresholds therefore remain owned by that base.
export default withTwoSourceWorkerProjects(base);
