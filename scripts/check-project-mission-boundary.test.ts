import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { evaluateProjectMissionLazyArtifact } from './check-project-mission-boundary';

function fixture(): string {
  const dist = mkdtempSync(resolve(tmpdir(), 'gimpshop-project-mission-boundary-'));
  mkdirSync(resolve(dist, 'assets'));
  mkdirSync(resolve(dist, 'project-mission-lazy'));
  writeFileSync(resolve(dist, 'index.html'), '<script type="module" src="./assets/index-a.js"></script>');
  writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./', './index.html', './assets/index-a.js']));
  writeFileSync(resolve(dist, 'assets', 'index-a.js'), 'export {};');
  writeFileSync(resolve(dist, 'assets', 'index-a.js.map'), JSON.stringify({ sources: ['../../src/main.tsx'] }));
  writeFileSync(resolve(dist, 'project-mission-lazy', 'ProjectMissionWorkspace-a.js'), 'export {};');
  writeFileSync(resolve(dist, 'project-mission-lazy', 'ProjectMissionWorkspace-a.js.map'), JSON.stringify({ sources: ['../../src/ui/automation/projectMission/ProjectMissionWorkspace.tsx'] }));
  return dist;
}

describe('evaluateProjectMissionLazyArtifact', () => {
  it('accepts one exact unpreloaded and unprecached mission chunk', () => {
    const dist = fixture();
    try { expect(evaluateProjectMissionLazyArtifact(dist)).toEqual([]); }
    finally { rmSync(dist, { force: true, recursive: true }); }
  });

  it('rejects a normal asset sourcemap or precache leak', () => {
    const dist = fixture();
    try {
      writeFileSync(resolve(dist, 'assets', 'index-a.js.map'), JSON.stringify({ sources: ['../../src/ui/automation/projectMission/ProjectMissionWorkspace.tsx'] }));
      writeFileSync(resolve(dist, 'precache-manifest.json'), JSON.stringify(['./project-mission-lazy/ProjectMissionWorkspace-a.js']));
      const errors = evaluateProjectMissionLazyArtifact(dist).join('\n');
      expect(errors).toContain('normal asset sourcemap reaches');
      expect(errors).toContain('standalone precache warms');
    } finally { rmSync(dist, { force: true, recursive: true }); }
  });

  it('rejects every unreviewed artifact in the exact single-chunk root', () => {
    const dist = fixture();
    try {
      writeFileSync(resolve(dist, 'project-mission-lazy', 'Unreviewed-a.js'), 'export {};');
      expect(evaluateProjectMissionLazyArtifact(dist)).toEqual([
        expect.stringContaining('unexpected first-use artifact(s): Unreviewed-a.js'),
      ]);
    } finally { rmSync(dist, { force: true, recursive: true }); }
  });
});
