import { describe, expect, it } from 'vitest';
import { liveTaskOptions, refusedRequest } from './liveTask';

const base = ['--allow-live', '--image', '/tmp/photo.png', '--goal', 'Ground the product.', '--out', '/tmp/run'];

describe('live task options', () => {
  it('needs an explicit live flag, an image, a goal and an output directory, all absolute', () => {
    expect(liveTaskOptions(base)).toMatchObject({ image: '/tmp/photo.png', mask: null, goal: 'Ground the product.', out: '/tmp/run', toolkitImage: null, sam31: null, maxModelCostMicros: 1_260_000 });
    expect(() => liveTaskOptions(base.slice(1))).toThrow('--allow-live');
    expect(() => liveTaskOptions(['--allow-live', '--image', '/tmp/photo.png', '--out', '/tmp/run'])).toThrow('--goal');
    expect(() => liveTaskOptions(['--allow-live', '--image', 'photo.png', '--goal', 'x', '--out', '/tmp/run'])).toThrow('absolute');
    expect(() => liveTaskOptions([...base, '--mask', 'mask.png'])).toThrow('absolute');
  });

  it('takes the toolkit image, a cost allowance and a complete segmentation triple', () => {
    const sam = ['--sam31-python', '/opt/python', '--sam31-checkpoint', '/opt/sam.pt', '--sam31-code-root', '/opt/sam'];
    expect(liveTaskOptions([...base, '--toolkit-image', 'worker:toolkit', '--max-model-cost-micros', '500000', '--mask', '/tmp/mask.png', ...sam])).toMatchObject({ toolkitImage: 'worker:toolkit', maxModelCostMicros: 500_000, mask: '/tmp/mask.png', sam31: { python: '/opt/python', checkpoint: '/opt/sam.pt', codeRoot: '/opt/sam' } });
    expect(() => liveTaskOptions([...base, ...sam.slice(0, 4)])).toThrow('together');
    expect(() => liveTaskOptions([...base, '--max-model-cost-micros', '5'])).toThrow('--max-model-cost-micros');
  });

  it('records what a refused request asked for without its pixels or program', () => {
    expect(refusedRequest(JSON.stringify({ taskId: 't', intentEpoch: 0, program: 'secret program', assets: [{ rgbaBase64: 'AAAA' }], maskRegionIds: ['region_1_1'], operation: { kind: 'derive', operation: 'dilate' } }))).toEqual({ intentEpoch: 0, maskRegionIds: ['region_1_1'], operation: { kind: 'derive', operation: 'dilate' } });
    expect(refusedRequest('{')).toBeNull();
    expect(refusedRequest(undefined)).toBeNull();
  });
});
