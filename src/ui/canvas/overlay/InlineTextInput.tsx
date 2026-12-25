import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';

import { documentHistoryShortcut } from '@/lib/shell/shortcutBoundaries';
import { useTextInputSplices, type TextInputCompositionChange, type TextInputMutationOutcome, type TextInputRejected } from '@/ui/hooks/useTextInputSplices';
import type { TextInputMutation, TextInputSelection } from '@/lib/text/textInputSplice';
import { textStepOfKey, type TextStep } from '@/lib/text/textSteps';

interface InputPresentation {
  readonly onArrowKey: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  readonly onSelect: () => void;
}

interface InputContext {
  readonly composing: MutableRefObject<boolean>;
  readonly inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  readonly presentation: MutableRefObject<InputPresentation | null>;
}

const InlineTextInputContext = createContext<InputContext | null>(null);
const keepReactControlled = () => undefined;

export function useInlineTextInput(): InputContext {
  const context = useContext(InlineTextInputContext);
  if (!context) throw new Error('Inline text presentation needs a native draft input');
  return context;
}

interface Props {
  readonly ariaLabel: string;
  readonly children: ReactNode;
  /** Used once, at mount; without it all the text starts selected. */
  readonly initialSelection?: TextInputSelection;
  readonly inputRef: MutableRefObject<HTMLTextAreaElement | null>;
  readonly origin: { readonly x: number; readonly y: number };
  readonly onEscape: () => void;
  readonly onCommit: () => void;
  readonly onCompositionLifecycle?: (change: TextInputCompositionChange) => void;
  readonly onHistoryIntent?: (intent: 'undo' | 'redo') => void;
  readonly onInputMutation: (mutation: TextInputMutation) => TextInputMutationOutcome;
  readonly onInputRejected?: (rejection: TextInputRejected) => void;
  /** Applied once per object, after the restored text is in the input. */
  readonly restoreSelection?: TextInputSelection;
  /** Photoshop's keys for the size of the letters and the room between letters and lines. */
  readonly onStepText?: (step: TextStep) => void;
  /** Cmd/Ctrl+B and Cmd/Ctrl+I, as in any text editor. */
  readonly onToggleStyle?: (style: 'bold' | 'italic') => void;
  readonly value: string;
}

/** The draft keeps its native input while the projected preview is loading. */
export function InlineTextInput({ ariaLabel, children, initialSelection, inputRef, origin, onEscape, onCommit, onCompositionLifecycle, onHistoryIntent, onInputMutation, onInputRejected, onStepText, onToggleStyle, restoreSelection, value }: Props) {
  const composing = useRef(false);
  const presentation = useRef<InputPresentation | null>(null);
  const context = useMemo(() => ({ composing, inputRef, presentation }), [inputRef]);
  const { ref: spliceRef } = useTextInputSplices({
    onCompositionChange: (change) => {
      composing.current = change.phase === 'start';
      onCompositionLifecycle?.(change);
    },
    onHistoryIntent,
    onMutation: onInputMutation,
    onRejected: onInputRejected,
    value,
  });
  const mountSelection = useRef(initialSelection);
  const attachInput = useCallback((node: HTMLTextAreaElement | null) => {
    spliceRef(node);
    inputRef.current = node;
    node?.focus({ preventScroll: true });
    const selection = mountSelection.current;
    if (selection) node?.setSelectionRange(selection.start, selection.end, selection.direction);
    else node?.select();
  }, [inputRef, spliceRef]);

  // Writing the controlled value drops the caret at the end, so it is placed after that write.
  // The projected caret is told directly: a style-only Undo changes no text it would notice.
  useLayoutEffect(() => {
    const node = inputRef.current;
    if (!node || !restoreSelection) return;
    node.setSelectionRange(restoreSelection.start, restoreSelection.end, restoreSelection.direction);
    presentation.current?.onSelect();
  }, [inputRef, restoreSelection]);

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onEscape();
      return;
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onCommit();
      return;
    }
    if (onToggleStyle && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && /^[bi]$/i.test(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onToggleStyle(event.key.toLowerCase() === 'b' ? 'bold' : 'italic');
      return;
    }
    const step = onStepText ? textStepOfKey(event, event.currentTarget.selectionStart !== event.currentTarget.selectionEnd) : null;
    if (step) {
      event.preventDefault();
      event.stopPropagation();
      onStepText?.(step);
      return;
    }
    // The controlled value write clears the browser's own undo stack, so after one step it stops
    // announcing historyUndo. The key itself drives the draft; the beforeinput path serves Edit > Undo.
    const history = onHistoryIntent ? documentHistoryShortcut(event) : null;
    if (history) {
      event.preventDefault();
      event.stopPropagation();
      onHistoryIntent?.(history);
    } else {
      presentation.current?.onArrowKey(event);
    }
  };

  return <InlineTextInputContext.Provider value={context}>
    <textarea
      aria-label={ariaLabel}
      className="pointer-events-none absolute h-4 w-4 resize-none border-none p-0 opacity-0"
      data-inline-text-input="true"
      onChange={keepReactControlled}
      onKeyDown={onKeyDown}
      onSelect={() => presentation.current?.onSelect()}
      ref={attachInput}
      spellCheck
      style={{ left: origin.x, top: origin.y }}
      value={value}
      wrap="off"
    />
    {children}
  </InlineTextInputContext.Provider>;
}
