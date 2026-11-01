// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_TEST_POLICY } from '@/test/generalImageModelFixture';
import { CollectionNumericRepairOption } from './CollectionNumericRepairOption';
import { COLLECTION_NUMERIC_REPAIR_COPY as COPY } from './collectionNumericRepairCopy';

afterEach(cleanup);
const definition: GeneralImageMethodVersion['definition'] = { schema: 'general-image-method-v1', name: 'Tone', purpose: 'Adjust tone', appliesWhen: 'A source is present', excludes: '', guidance: 'Preserve alpha.', referenceSlots: [], parameters: [{ name: 'contrast', type: 'number', min: 0, max: 2, default: 1 }, { name: 'preserve', type: 'boolean', default: true }, { name: 'brightness', type: 'number', min: -1, max: 1, default: 0 }], artifact: { kind: 'python', program: 'def edit(images, context): pass' } };
const method = { methodId: 'method', version: 1, contentDigest: 'a'.repeat(64), parentDigest: null, definition, provenance: { model: 'test', route: 'routine' } } as GeneralImageMethodVersion;
const status = { runtime: 'ready', providerReady: true, provider: 'openai', modelRouting: GENERAL_IMAGE_TEST_POLICY, collectionRepair: { version: 'general-image-collection-numeric-repair-v1', ready: true } } as GeneralImageWorkerStatus;

describe('initial bounded numeric adjustment opt-in', () => {
  it('starts unchecked and freezes every eligible numeric name without a picker or execution action', () => {
    const change = vi.fn();
    render(<CollectionNumericRepairOption method={method} status={status} value={false} disabled={false} onChange={change} />);
    const checkbox = screen.getByLabelText(COPY.option) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(screen.getByText(COPY.frozenNames(['contrast', 'brightness']))).toBeTruthy();
    expect(screen.getByText(COPY.sharing(status.provider, status.modelRouting.routine.model))).toBeTruthy();
    expect(screen.getByText(COPY.allowance)).toBeTruthy();
    expect(screen.getByText(COPY.canary)).toBeTruthy();
    expect(change).not.toHaveBeenCalled();
    expect(screen.queryByRole('button')).toBeNull();
    fireEvent.click(checkbox);
    expect(change).toHaveBeenCalledWith(true);
  });

  it('does not infer readiness from ordinary model or collection availability', () => {
    render(<CollectionNumericRepairOption method={method} status={{ ...status, collectionRepair: undefined }} value={false} disabled={false} onChange={vi.fn()} />);
    expect((screen.getByLabelText(COPY.option) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(COPY.unavailable)).toBeTruthy();
  });

  it('does not truncate a method with more than eight numeric settings into eligibility', () => {
    const many = { ...method, definition: { ...definition, parameters: Array.from({ length: 9 }, (_, index) => ({ name: `value${index}`, type: 'number' as const, min: 0, max: 1, default: 0 })) } };
    render(<CollectionNumericRepairOption method={many} status={status} value={false} disabled={false} onChange={vi.fn()} />);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText(COPY.ineligible)).toBeTruthy();
  });

  it('excludes image-service methods despite an advertised repair capability', () => {
    const image = { ...method, definition: { ...definition, schema: 'general-image-method-v2' as const, artifact: { kind: 'image-service' as const, target: 'task-allowed-area' as const, promptParts: [{ kind: 'literal' as const, text: 'Adjust tone' }] } } };
    render(<CollectionNumericRepairOption method={image} status={status} value={false} disabled={false} onChange={vi.fn()} />);
    expect(screen.queryByRole('checkbox')).toBeNull(); expect(screen.getByText(COPY.ineligible)).toBeTruthy();
  });
});
