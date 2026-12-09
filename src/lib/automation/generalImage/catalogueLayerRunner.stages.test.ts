import { expect, it, vi } from 'vitest';
import { createFallbackCataloguePorts, runRoleProgramPhoto, type StagedCataloguePorts } from './catalogueLayerRunner';
import type { Raster } from './layerProgramTypes';
import { buildCatalogueFramingRoleProgram } from './roleProgram';
import type { RoleProgram } from './roleProgramTypes';

function photo(width: number, height: number): Readonly<{ source: Raster; subjectMask: Uint8Array }> {
  const data = new Uint8Array(width * height * 4).fill(250);
  const subjectMask = new Uint8Array(width * height);
  for (let y = Math.round(height * 0.2); y < Math.round(height * 0.8); y++) {
    for (let x = Math.round(width * 0.25); x < Math.round(width * 0.7); x++) {
      subjectMask[y * width + x] = 255;
      data.set([80, 104, 150, 255], (y * width + x) * 4);
    }
  }
  for (let y = Math.round(height * 0.88); y < Math.round(height * 0.96); y++) {
    for (let x = Math.round(width * 0.78); x < Math.round(width * 0.96); x++) data.set([20, 40, 120, 255], (y * width + x) * 4);
  }
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { source: { width, height, data }, subjectMask };
}

const framing = buildCatalogueFramingRoleProgram({ name: 'Square', width: 300, height: 300, margin: 0.08, removeCornerMarks: true });
const tone = { id: 'tone', kind: 'adjust', intent: 'Darken.', where: { role: 'subject' },
  node: { type: 'exposure', params: { exposure: -0.25, blackLevel: 0 } } } as const;
const cases: ReadonlyArray<readonly [string, RoleProgram, boolean]> = [
  ['pre only', { ...framing, reframe: null, pre: [tone] }, true],
  ['frame only', { ...framing, pre: [] }, true],
  ['catalogue mark, backdrop and frame', framing, false],
  ['strict mark and frame', { ...framing, pre: [{ ...framing.pre[0]!, where: { role: 'corner-marks', selection: 'all' } }] }, true],
  ['strict mark, frame and tone', { ...framing, pre: [{ ...framing.pre[0]!, where: { role: 'corner-marks', selection: 'all' } }], post: [tone] }, true],
];
/** Recorded on main at 166187b8d before the split-stage check. */
const mainDigests: Readonly<Record<string, string>> = {
  'pre only': 'dce0e7861b33d7de8f5a4d0ed1b5deb9e2813bcdcac714fd8f265ddf16490085:240x220:0:clean',
  'frame only': 'a75c42e4126457585759494319daf11990c916a81f54fede9b31361eadb6f12a:300x300:0:clean',
  'catalogue mark, backdrop and frame': '4cf7aab41d82c342f8a27b76feea2719a4a77a6c02b7408bd447f8a0e8eba434:300x300:0:clean',
  'strict mark and frame': 'a75c42e4126457585759494319daf11990c916a81f54fede9b31361eadb6f12a:300x300:0:clean',
  'strict mark, frame and tone': '848d851b84f0199589c86335cc3a429c8241b3c849e6286bebde45288737cc79:300x300:0:clean',
};

it.each(cases)('keeps the %s output and exterior measurement as on main', async (name, template, strict) => {
  const ports = createFallbackCataloguePorts() as StagedCataloguePorts;
  const render = vi.spyOn(ports, 'render');
  const run = await runRoleProgramPhoto({ photoId: name, ...photo(240, 220), template, ports,
    ...(strict ? { strictProjectMethod: true, personMask: null } : {}) });
  const record = `${run.outputSha256}:${run.measurement.outputWidth}x${run.measurement.outputHeight}:${run.measurement.outsideMatteMaxDelta}:${run.verdict.state}`;
  console.log(`stage digest ${name} ${record}`);
  expect(record).toBe(mainDigests[name]);
  const compound = strict && template.reframe !== null && template.pre.length + template.post.length > 0;
  expect('outsideMatteStageDeltas' in run).toBe(compound);
  expect(render).toHaveBeenCalledTimes(compound ? 0 : 1);
});
