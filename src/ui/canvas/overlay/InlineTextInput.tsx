import { createContext, useCallback, useContext, useMemo, useRef, type KeyboardEvent, type MutableRefObject, type ReactNode } from 'react';

import { useTextInputSplices, type TextInputCompositionChange, type TextInputMutationOutcome, type TextInputRejected } from '@/ui/hooks/useTextInputSplices';
import type { TextInputMutation, TextInputSelection } from '@/lib/text/textInputSplice';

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
  readonly onCancel: () => void;
  readonly onCommit: () => void;
  readonly onCompositionLifecycle?: (change: TextInputCompositionChange) => void;
  readonly onHistoryIntent?: (intent: 'undo' | 'redo') => void;
  readonly onInputMutation: (mutation: TextInputMutation) => TextInputMutationOutcome;
  readonly onInputRejected?: (rejection: TextInputRejected) => void;
  /** Cmd/Ctrl+B and Cmd/Ctrl+I, as in any text editor. */
  readonly onToggleStyle?: (style: 'bold' | 'italic') => void;
  readonly value: string;
}

/** The draft keeps its native input while the projected preview is loading. */
export function InlineTextInput({ ariaLabel, children, initialSelection, inputRef, origin, onCancel, onCommit, onCompositionLifecycle, onHistoryIntent, onInputMutation, onInputRejected, onToggleStyle, value }: Props) {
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

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      onCancel();
    } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onCommit();
    } else if (onToggleStyle && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (event.key === 'b' || event.key === 'i')) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) onToggleStyle(event.key === 'b' ? 'bold' : 'italic');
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
