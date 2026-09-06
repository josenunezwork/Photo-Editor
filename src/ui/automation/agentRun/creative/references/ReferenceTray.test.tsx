// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeLocalReferenceV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';
import { ReferenceTray } from './ReferenceTray';
import { CREATIVE_REFERENCE_COPY as copy } from './referenceCopy';

afterEach(cleanup);
const reference: CreativeLocalReferenceV1 = { id: 'reference', generation: 1, sha256: 'a'.repeat(64), width: 10, height: 10, byteLength: 40, decodedByteLength: 400, mime: 'image/png' };

describe('selected reference controls', () => {
  it('does nothing until an explicit file selection and does not save as a side effect', () => {
    const onSelect = vi.fn();
    const onSave = vi.fn();
    render(<ReferenceTray reference={null} provenance={null} previewUrl={null} onSelect={onSelect} onRemove={vi.fn()} onSave={onSave} />);
    expect(onSelect).not.toHaveBeenCalled();
    const file = new File(['pixels'], 'chosen.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText(copy.choose), { target: { files: [file] } });
    expect(onSelect).toHaveBeenCalledExactlyOnceWith(file);
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: copy.save })).toBeNull();
  });

  it('shows local provenance, a comparison image and independent remove/save actions', () => {
    const onSave = vi.fn();
    const onRemove = vi.fn();
    render(<ReferenceTray reference={reference} provenance={{ kind: 'local-image', referenceId: reference.id, digest: reference.sha256 }} previewUrl="blob:local-preview" onSelect={vi.fn()} onRemove={onRemove} onSave={onSave} />);
    expect(screen.getByText(copy.localSource)).toBeTruthy();
    expect(screen.getByAltText(copy.previewAlt).getAttribute('src')).toBe('blob:local-preview');
    fireEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onRemove).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: copy.remove }));
    expect(onRemove).toHaveBeenCalledOnce();
  });

  it('does not display or save an unavailable reference and still allows removal', () => {
    const onSave = vi.fn();
    render(<ReferenceTray reference={reference} provenance={{ kind: 'local-image', referenceId: reference.id, digest: reference.sha256 }} previewUrl="blob:stale-preview" available={false} onSelect={vi.fn()} onRemove={vi.fn()} onSave={onSave} />);
    expect(screen.getByText(copy.unavailable)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copy.save }));
    expect(onSave).not.toHaveBeenCalled();
  });
});
