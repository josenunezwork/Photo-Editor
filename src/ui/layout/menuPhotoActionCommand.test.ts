import { describe, expect, it, vi } from 'vitest';
import { parseEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { WHOLE_LAYER_FILTER_PARAMS } from '@/lib/wholeLayerFilterParams';
import { menuPhotoActionCommand } from './menuPhotoActionCommand';

describe('menu photo action dispatch', () => {
  it('preserves the canvas promise and passes parameters after the authority options', () => {
    const parsed = parseEditorCommandParameters(WHOLE_LAYER_FILTER_PARAMS.medianDenoise!.params, { radius: 2 });
    if (!parsed.ok) throw new Error('Invalid fixture.');
    const receipt = Promise.resolve({ status: 'applied' as const, sideEffect: 'document' as const, documentRevisionBefore: 1, documentRevisionAfter: 2 });
    const run = vi.fn(() => receipt);
    const open = vi.fn();
    const command = menuPhotoActionCommand({ medianDenoise: run }, open, 'medianDenoise', 'Median Filter');
    expect(command(parsed.value)).toBe(receipt);
    expect(run).toHaveBeenCalledWith(undefined, parsed.value, 'whole');
    expect(open).not.toHaveBeenCalled();
  });

  it('returns a closed refusal if the canvas action is unavailable', () => {
    const parsed = parseEditorCommandParameters(WHOLE_LAYER_FILTER_PARAMS.medianDenoise!.params, { radius: 2 });
    if (!parsed.ok) throw new Error('Invalid fixture.');
    const open = vi.fn();
    expect(menuPhotoActionCommand(null, open, 'medianDenoise', 'Median Filter')(parsed.value)).toMatchObject({ status: 'no-op', code: 'run-canvas-unavailable' });
    expect(open).not.toHaveBeenCalled();
  });

  it.each([undefined, new Event('select'), { radius: 2 }])('opens controls for an ordinary gesture: %j', (event) => {
    const open = vi.fn();
    const run = vi.fn();
    menuPhotoActionCommand({ medianDenoise: run }, open, 'medianDenoise', 'Median Filter')(event);
    expect(open).toHaveBeenCalledWith('medianDenoise', 'Median Filter');
    expect(run).not.toHaveBeenCalled();
  });
});
