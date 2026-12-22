import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { emittedChunkFileName, manualChunkForPinnedSource } from '../vite.config';

// Main df0c82061 went red twice after the recorded-automation project run landed:
// - check-chunk-evaluation: recordedProjectRun.ts (in recorded-automation) imports the try-on renderer from the Jobs
//   dialog chunk, which imports recorded-automation back; the dialog's module-scope namespace object read
//   RECORDED_PICTURE_COPY before initialization ("Cannot access 'yt'", 6 failures).
// - check-bundle-budget: ProjectRoleMethods statically imports the hold-reason words and the Run Automation refusal,
//   which pulled recorded-automation and the Jobs dialog into the methods chunk's closure (1,875.81 kB of 1,500).
const PROJECT_RUN = 'src/lib/automation/recorded/recordedProjectRun.ts';
const LEAVES = [
  'src/lib/automation/recorded/recordedAutomationCopy.ts',
  'src/ui/projects/recorded-lazy/ProjectRunAutomationPicker.tsx',
] as const;
// Installed shared modules a leaf may import at run time; anything else could give the leaf chunk a lazy edge.
const LEAF_RUNTIME_IMPORTS = new Set(['react', 'lucide-react', '@/ui/primitives', '@/ui/primitives/dialogLayout', '@/ui/primitives/dialogParts', './projectRunAutomationCopy']);

function runtimeImports(path: string): string[] {
  const source = readFileSync(resolve(import.meta.dirname, '..', path), 'utf8');
  return [...source.matchAll(/^import\s+(?!type\s)[^;]*?from\s+'([^']+)'/gms)].map(match => match[1]);
}

describe('recorded closure chunk pins', () => {
  it('keeps the project batch run with the try-on renderer it calls, not in recorded-automation', () => {
    // u-jobsplit moved both from the Jobs dialog chunk to `recorded-run` (check-bundle-budget.recordedRunPins.test.ts).
    expect(manualChunkForPinnedSource(`/repo/${PROJECT_RUN}`)).toBe('recorded-run');
    expect(manualChunkForPinnedSource('/repo/src/lib/automation/recorded/useRecordedReplayDraft.ts')).toBe('recorded-run');
  });

  it('pins the statically imported leaves to an on-demand leaf chunk', () => {
    for (const leaf of LEAVES) expect(manualChunkForPinnedSource(`/repo/${leaf}`)).toBe('recorded-leaf');
    expect(emittedChunkFileName('recorded-leaf')).toBe('history-recorder-lazy/[name]-[hash].js');
  });

  it('keeps the leaves free of runtime imports that could reach another lazy chunk', () => {
    expect(runtimeImports(LEAVES[0])).toEqual([]);
    const picker = runtimeImports(LEAVES[1]);
    expect(picker.length).toBeGreaterThan(0);
    expect(picker.filter(specifier => !LEAF_RUNTIME_IMPORTS.has(specifier))).toEqual([]);
  });
});
