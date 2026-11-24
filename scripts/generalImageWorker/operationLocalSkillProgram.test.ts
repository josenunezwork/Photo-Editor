import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageExperimentRequest } from '@/lib/automation/generalImage/types';
import { prepareGeneralImageWorkerSkillVariant, type WorkerLocalSkillOperation } from './operationLocalSkillProgram';
import { prepareGeneralImageProgram } from './pythonPreludes';

const size = { width: 12, height: 12 };
function asset(id: string, role: GeneralImageAsset['role'], alpha: (x: number, y: number) => number): GeneralImageAsset {
  const data = new Uint8Array(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
    const index = (y * size.width + x) * 4;
    data.set([100, 110, 120, alpha(x, y)], index);
  }
  return { ...encodeGeneralImagePixels(size.width, size.height, data)!, id, name: id, role };
}
const source = asset('source', 'source', () => 255);
const subject = asset('subject-mask', 'mask', (x, y) => x >= 3 && x <= 8 && y >= 2 && y <= 7 ? 255 : 0);
const floor = asset('floor-mask', 'reference', (_x, y) => y >= 8 ? 255 : 0);
const recolor: WorkerLocalSkillOperation = { kind: 'recolor-surface',
  parameters: { left: 1, top: 1, right: 8000, bottom: 8000, red: 40, green: 60, blue: 80 },
  variants: [{ strength: 0.5, featherPx: 1 }, { strength: 1, featherPx: 2 }] };
const composite: WorkerLocalSkillOperation = { kind: 'ground-composite',
  parameters: { left: 1, top: 1, right: 8000, bottom: 8000, floorLeft: 1, floorTop: 8000, floorRight: 10000, floorBottom: 10000 },
  variants: [{ harmonize: 0.4, contact: 0.5 }, { harmonize: 0.6, contact: 0.7 }] };
function request(assets: GeneralImageAsset[]): GeneralImageExperimentRequest {
  return { version: GENERAL_IMAGE_PROTOCOL, taskId: 'skill-task', intentEpoch: 0,
    program: '# gimpshop:local-skill-v1:0', assets };
}

describe('fixed local skill programs', () => {
  it('prepares only admitted variants and exact source-bound asset shapes', () => {
    const prepared = prepareGeneralImageWorkerSkillVariant(request([source, subject]), recolor, 1);
    expect(prepared?.program).toContain('"red":40');
    expect(prepared?.program).toContain('"strength":1');
    expect(prepared?.assets).toEqual([source, subject]);
    expect(prepareGeneralImageProgram(prepared!.program)).not.toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject]), recolor, -1)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject]), recolor, 2)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant({ ...request([source, subject]), targetRegionId: 'extra' }, recolor, 0)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, { ...subject, id: 'different' }]), recolor, 0)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject, floor]), composite, 0)).not.toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject, { ...floor, role: 'mask' }]), composite, 0)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject, { ...floor, width: 11 }]), composite, 0)).toBeNull();
    expect(prepareGeneralImageWorkerSkillVariant(request([source, asset('subject-mask', 'mask', () => 0)]), recolor, 0)).toBeNull();
    const invalid = { ...recolor, variants: [{ strength: Number.NaN, featherPx: 1 }, recolor.variants[1]!] } as WorkerLocalSkillOperation;
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject]), invalid, 0)).toBeNull();
  });

  it('copies source alpha and every byte outside the authorized masks even if a helper leaks', () => {
    const python = `
import json, sys, numpy as np
p = json.load(sys.stdin)
namespace = {}
exec(p['program'], namespace)
def fill(source, *args, **kwargs):
    output = np.full_like(source, 17)
    return {'pixels': output, 'measurements': {}}
namespace.update(recolor_to_target=fill, defringe_subject_edges=fill, harmonize_subject_to_scene=fill,
                 add_contact_shadow=fill, composite_floor_shadow=fill)
source = np.full((12, 12, 4), 120, dtype=np.uint8)
source[..., 3] = np.arange(144, dtype=np.uint8).reshape((12, 12))
subject = np.zeros_like(source); subject[2:8, 3:9, 3] = 255
floor = np.zeros_like(source); floor[8:, :, 3] = 255
images = {'source': source, 'subject-mask': subject, 'floor-mask': floor}
result = namespace['edit'](images, {'sourceAssetId': 'source'})['pixels']
allowed = subject[..., 3] > 0
if p['composite']: allowed |= floor[..., 3] > 0
assert np.array_equal(result[..., 3], source[..., 3])
assert np.array_equal(result[~allowed], source[~allowed])
assert np.any(result[allowed, :3] != source[allowed, :3])
`;
    for (const [operation, assets, isComposite] of [[recolor, [source, subject], false], [composite, [source, subject, floor], true]] as const) {
      const prepared = prepareGeneralImageWorkerSkillVariant(request([...assets]), operation, 0)!;
      const result = spawnSync('python3', ['-c', python], { input: JSON.stringify({ program: prepared.program, composite: isComposite }), encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
    }
  });

  it('runs each fixed program with the shipped helper prelude', () => {
    const python = `
import json, sys, numpy as np
p = json.load(sys.stdin)
namespace = {}
exec(p['program'], namespace)
source = np.full((64, 64, 4), 220, dtype=np.uint8)
source[..., 3] = 255
source[12:45, 15:49, :3] = [140, 80, 60]
subject = np.zeros_like(source); subject[12:45, 15:49, 3] = 255
floor = np.zeros_like(source); floor[45:, :, 3] = 255
result = namespace['edit']({'source': source, 'subject-mask': subject, 'floor-mask': floor}, {'sourceAssetId': 'source'})
pixels = result['pixels']
allowed = subject[..., 3] > 0
if p['composite']: allowed |= floor[..., 3] > 0
assert np.array_equal(pixels[..., 3], source[..., 3])
assert np.array_equal(pixels[~allowed], source[~allowed])
`;
    for (const [operation, assets, isComposite] of [[recolor, [source, subject], false], [composite, [source, subject, floor], true]] as const) {
      const prepared = prepareGeneralImageWorkerSkillVariant(request([...assets]), operation, 0)!;
      const executable = prepareGeneralImageProgram(prepared.program);
      expect(executable).not.toBeNull();
      const result = spawnSync('python3', ['-c', python], { input: JSON.stringify({ program: executable!.program, composite: isComposite }), encoding: 'utf8' });
      expect(result.status, result.stderr).toBe(0);
    }
  });

  it('enables full recolor edge growth and unmixing within the bounded scope and supports bounded repair modes', () => {
    const prepared = prepareGeneralImageWorkerSkillVariant(
      request([source, subject]),
      recolor,
      1,
      { scope: [1, 1, 10, 10], edgeMarginPx: 6, repairMode: 'edge-reach' },
    );
    expect(prepared?.program).toContain('"scope":[1,1,10,10]');
    expect(prepared?.program).toContain('"edgeMarginPx":6');
    expect(prepared?.program).toContain('"repairMode":"edge-reach"');
    expect(prepareGeneralImageWorkerSkillVariant(request([source, subject, floor]), composite, 0, { repairMode: 'edge-reach' })).toBeNull();

    const python = `
import json, sys, numpy as np
p = json.load(sys.stdin)
ns = {}
exec(p['program'], ns)
src = np.full((80, 80, 4), 255, dtype=np.uint8)
src[16:64, 16:64, :3] = [215, 185, 145]
# SAM mask stops 3 px short on the right edge inside the admitted scope [12, 12, 68, 68].
sub = np.zeros_like(src)
sub[16:64, 16:61, 3] = 255
res = ns['edit']({'source': src, 'subject-mask': sub}, {'sourceAssetId': 'source'})
px, m = res['pixels'], res['measurements']
assert m['edgesRefined'] == 1
assert m['outerEdgeUnmixed'] > 0
assert m['grownPixels'] > 0
# Missed 3 px right edge turns blue while outside scope [12:68, 12:68] stays byte-exact.
assert int(px[40, 62, 2]) > int(px[40, 62, 0]) + 15
assert np.array_equal(px[:12], src[:12])
assert np.array_equal(px[68:], src[68:])
assert np.array_equal(px[..., 3], src[..., 3])
`;
    const scoped = prepareGeneralImageWorkerSkillVariant(
      request([source, subject]),
      { ...recolor, parameters: { left: 1500, top: 1500, right: 8500, bottom: 8500, red: 24, green: 56, blue: 108 } },
      1,
      { scope: [12, 12, 68, 68], edgeMarginPx: 12 },
    )!;
    const executable = prepareGeneralImageProgram(scoped.program)!;
    const run = spawnSync('python3', ['-c', python], { input: JSON.stringify({ program: executable.program }), encoding: 'utf8' });
    expect(run.status, run.stderr).toBe(0);
  });
});
