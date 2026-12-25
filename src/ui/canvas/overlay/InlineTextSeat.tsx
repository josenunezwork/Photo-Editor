import { Suspense, useEffect, type ComponentProps, type MutableRefObject } from 'react';
import { registerEditorEntryWarmup } from '@/lib/shell/hubOpenTransition';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { InlineTextEditState } from '@/ui/canvas/hooks/interactionTypes';
import type { useInlineTextBox } from '@/ui/canvas/hooks/useInlineTextBox';
import { textPlacementCopy } from '@/ui/canvas/textEditCopy';
import { retryableSurface } from '@/ui/layout/LazySurfaceBoundary';
import { InlineTextInput } from './InlineTextInput';
import { InlineTextStrip } from './InlineTextStrip';

// Inline source-to-viewport projection and its editor surface are deferred
// together until a person opens a text layer, while remaining precached for
// cold offline document editing.
const InlineTextEditorPlaneLazy = retryableSurface(async () => ({ default: (await import('./InlineTextEditorPlane')).InlineTextEditorPlane }), 'Text Editor', 'inline');
const loadTypingSurface = () => { void InlineTextEditorPlaneLazy.preload().catch(() => undefined); };
registerEditorEntryWarmup(loadTypingSurface);

type InputProps = ComponentProps<typeof InlineTextInput>;
type StripProps = ComponentProps<typeof InlineTextStrip>;

interface InlineTextSeatProps {
  readonly applyInlineTextMutation: InputProps['onInputMutation'];
  readonly cancelInlineTextEdit: () => void;
  readonly canvasSize: StripProps['canvas'];
  readonly commitInlineTextEdit: () => void;
  readonly containerRef: MutableRefObject<HTMLElement | null>;
  readonly handleInlineTextComposition: InputProps['onCompositionLifecycle'];
  readonly inlineTextAreaRef: InputProps['inputRef'];
  readonly inlineTextBox: ReturnType<typeof useInlineTextBox>;
  readonly inlineTextBoxControlsRef: MutableRefObject<HTMLSpanElement | null>;
  readonly inlineTextEdit: InlineTextEditState | null;
  readonly inlineTextEditVersion: number;
  readonly inlineTextLayer: Layer | null;
  readonly inlineTextScreenBounds: StripProps['bounds'];
  readonly inlineTextScreenOrigin: InputProps['origin'] | null;
  readonly rejectInlineTextInput: InputProps['onInputRejected'];
  readonly viewport: ComponentProps<typeof InlineTextEditorPlaneLazy>['viewport'];
}

/** Text being typed on the photo: its input, its frame and the strip that ends the edit. */
export function InlineTextSeat({
  applyInlineTextMutation, cancelInlineTextEdit, canvasSize, commitInlineTextEdit, containerRef, handleInlineTextComposition,
  inlineTextAreaRef, inlineTextBox, inlineTextBoxControlsRef, inlineTextEdit, inlineTextEditVersion, inlineTextLayer,
  inlineTextScreenBounds, inlineTextScreenOrigin, rejectInlineTextInput, viewport,
}: InlineTextSeatProps) {
  // Without this a fast typist saw only the strip for the first letters: the code that draws them was still on its way.
  const willType = useEditorStore(state => state.activeTool === 'text' || Boolean(findLayerById(state.document?.layers, state.activeLayerId)?.text));
  useEffect(() => { if (willType) loadTypingSurface(); }, [willType]);
  return <>
      {inlineTextLayer?.text && inlineTextEdit && inlineTextScreenOrigin ? (
        <div
          className="absolute z-[26]"
          data-inline-text-editor="true"
          onPointerDown={(event) => event.stopPropagation()}
          style={{
            left: 0,
            top: 0,
          }}
        >
          <InlineTextInput
            ariaLabel={inlineTextEdit.newLayer ? textPlacementCopy.placeOnCanvas : textPlacementCopy.editLayerOnCanvas(inlineTextLayer.name)}
            initialSelection={inlineTextEdit.initialSelection}
            inputRef={inlineTextAreaRef}
            key={inlineTextEdit.layerId + ':' + inlineTextEditVersion}
            onEscape={() => { if (!inlineTextBox.dropDrag()) commitInlineTextEdit(); }}
            onCommit={commitInlineTextEdit}
            onCompositionLifecycle={handleInlineTextComposition}
            onHistoryIntent={inlineTextBox.stepHistory}
            onInputMutation={applyInlineTextMutation}
            onInputRejected={rejectInlineTextInput}
            onStepText={inlineTextBox.stepText}
            onToggleStyle={inlineTextBox.toggleStyle}
            origin={inlineTextScreenOrigin}
            restoreSelection={inlineTextEdit.restoreSelection}
            value={inlineTextEdit.draft}
          >
            <Suspense fallback={null}>
              <InlineTextEditorPlaneLazy
                onLoadClose={cancelInlineTextEdit}
                containerRef={containerRef}
                controlsHost={inlineTextBoxControlsRef}
                layer={inlineTextLayer}
                onLayoutChange={inlineTextBox.changeLayout}
                onScale={inlineTextBox.resizeText}
                openedAt={inlineTextEdit.openedAt}
                readable={inlineTextBox.previewed ? inlineTextBox.previewed.readable : inlineTextEdit.readable}
                text={inlineTextBox.previewed?.text ?? inlineTextEdit.currentText}
                value={inlineTextEdit.draft}
                viewport={viewport}
              />
            </Suspense>
          </InlineTextInput>
          <InlineTextStrip bounds={inlineTextScreenBounds} boxControlsRef={inlineTextBoxControlsRef} canvas={canvasSize} onApply={commitInlineTextEdit} onCancel={cancelInlineTextEdit} />
        </div>
      ) : null}
  </>;
}
