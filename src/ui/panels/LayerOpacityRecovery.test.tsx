// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { LAYER_OPACITY_DRAFT_COPY } from '@/lib/layer/layerOpacityDraftCopy';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { LayerOpacityRecovery } from './LayerOpacityRecovery';

const finish = () => screen.queryByRole('button', { name: LAYER_OPACITY_DRAFT_COPY.finish });

/** Holds an opacity change open under a stand-in for the control, which the box finds by its attribute. */
function openDraft() {
  useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Opacity box'));
  render(<><div data-layer-opacity-control="true"><button type="button">Thumb</button></div><button type="button">Elsewhere</button><LayerOpacityRecovery /></>);
  act(() => {
    const state = useEditorStore.getState();
    const result = state.beginLayerOpacityChange(state.activeLayerId!);
    if (result.status !== 'started') throw new Error('Expected an opacity draft.');
    state.previewLayerOpacity(result.token, 0.5);
  });
}

describe('LayerOpacityRecovery', () => {
  afterEach(cleanup);

  it('offers Finish and Cancel only for a change nobody is holding', () => {
    openDraft();
    expect(finish()).not.toBeNull();

    fireEvent(screen.getByText('Thumb'), new MouseEvent('pointerdown', { bubbles: true, button: 0 }));
    expect(finish()).toBeNull();
    fireEvent(document.body, new MouseEvent('pointerup', { bubbles: true, button: 0 }));
    expect(finish()).not.toBeNull();

    act(() => screen.getByText('Thumb').focus());
    expect(finish()).toBeNull();
    act(() => screen.getByText('Elsewhere').focus());
    expect(finish()).not.toBeNull();
  });
});
