import { expect, it, vi } from 'vitest';
import { CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1 as ranges } from '@/lib/automation/core/modelOperationRanges';

it('initializes all five tone parameters without loading assignment validation', async () => {
  const loadValidation = vi.fn(() => { throw new Error('Assignment validation is not initialized'); });
  const readRange = vi.fn(Reflect.get);
  const readEagerScale = vi.fn(() => { throw new Error('Upscale UI is not initialized'); });
  vi.resetModules();
  vi.doMock('@/lib/automation/agent/creativePartner/assignmentValidation', loadValidation);
  vi.doMock('@/lib/automation/core/modelOperationRanges', () => ({
    CREATIVE_ASSIGNMENT_CP2_FIELD_RANGES_V1: new Proxy(ranges, { get: readRange }),
  }));
  vi.doMock('./upscale', async importOriginal => ({
    ...await importOriginal<typeof import('./upscale')>(),
    get UPSCALE_MODEL_SCALE() { return readEagerScale(); },
  }));
  try {
    const { GENERAL_IMAGE_LOCAL_SKILL_VARIANTS, GENERAL_IMAGE_OPERATIONS } = await import('./operationRegistry');
    expect(GENERAL_IMAGE_LOCAL_SKILL_VARIANTS['masked-tone'].exposureMilliEv)
      .toEqual({ type: 'integer', minimum: -2000, maximum: 2000 });
    expect(GENERAL_IMAGE_OPERATIONS['adjust-tone-colour'].parameters).toEqual({
      exposureMilliEv: { type: 'integer', minimum: -2000, maximum: 2000 },
      temperaturePermille: { type: 'integer', minimum: -600, maximum: 600 },
      tintPermille: { type: 'integer', minimum: -250, maximum: 250 },
      saturationPermille: { type: 'integer', minimum: -400, maximum: 400 },
    });
    expect(readRange).toHaveBeenCalledTimes(5);
    expect(GENERAL_IMAGE_OPERATIONS.upscale.parameters.scale).toEqual({ type: 'number', minimum: 1, maximum: 4 });
    expect(readEagerScale).not.toHaveBeenCalled();
    expect(loadValidation).not.toHaveBeenCalled();
  } finally {
    vi.doUnmock('@/lib/automation/agent/creativePartner/assignmentValidation');
    vi.doUnmock('@/lib/automation/core/modelOperationRanges');
    vi.doUnmock('./upscale');
    vi.resetModules();
  }
});
