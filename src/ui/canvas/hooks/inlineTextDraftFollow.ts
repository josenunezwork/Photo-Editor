import type { RefObject } from 'react';

import { FALLBACK_FONT_CATALOG, primaryFontFamily } from '@/lib/shell/fontCatalog';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { missingFontSubstitute } from '@/lib/text/fontPresence';
import type { TextDraftSession } from '@/lib/text/textDraft';
import { useEditorStore } from '@/state/editorStore';

import { buildStoredInlineTextDraft, clearInlineTextDraft, scheduleInlineTextDraftSave } from './inlineTextDraftStore';
import type { InlineTextEditState } from './interactionTypes';

const GENERIC_FONT_FALLBACK_NAMES: Readonly<Record<string, string>> = {
  'sans-serif': 'the default sans serif font',
  serif: 'the default serif font',
  monospace: 'the default monospace font',
  cursive: 'the default handwriting font',
  fantasy: 'the default display font',
  'system-ui': 'the system font',
  '-apple-system': 'the system font',
  'ui-sans-serif': 'the default sans serif font',
  'ui-serif': 'the default serif font',
  'ui-monospace': 'the default monospace font',
  'ui-rounded': 'the system font',
};

function readLiveInlineSelection(session: TextDraftSession) {
  const focused = globalThis.document?.activeElement;
  if (
    focused instanceof HTMLTextAreaElement
    && focused.dataset.inlineTextInput === 'true'
    && focused.value === session.current.currentText.content
  ) {
    return { start: focused.selectionStart, end: focused.selectionEnd, direction: focused.selectionDirection };
  }
  return session.current.selection;
}

/** Keeps a crash copy of the open text up to date, and removes it when the edit ends or moves to another layer. */
function keepDraft(edit: InlineTextEditState | null, previous: InlineTextEditState | null, session: TextDraftSession | null): void {
  if (previous && (previous.documentId !== edit?.documentId || previous.layerId !== edit.layerId)) {
    void clearInlineTextDraft(previous.documentId, previous.layerId);
  }
  const { document } = useEditorStore.getState();
  if (!edit || !session || document?.id !== edit.documentId) return;
  const snapshot = buildStoredInlineTextDraft(edit, session, document, readLiveInlineSelection(session));
  if (snapshot) scheduleInlineTextDraftSave(snapshot);
  else void clearInlineTextDraft(edit.documentId, edit.layerId);
}

/** Tells the person once when the open text asks for a font this device does not have, in the font list's own sentence. */
function missingFontIn({ currentText }: InlineTextEditState): { readonly family: string; readonly message: string } | null {
  const families = new Set([currentText.fontFamily, ...(currentText.runs ?? []).flatMap((run) => run.style.fontFamily ?? [])]);
  for (const family of families) {
    if (!family || FALLBACK_FONT_CATALOG.some((entry) => entry.value === family)) continue;
    const substitute = missingFontSubstitute(family);
    if (substitute === null) continue;
    const drawn = substitute
      ? GENERIC_FONT_FALLBACK_NAMES[substitute.toLowerCase()] ?? primaryFontFamily(substitute)
      : "the browser's default font";
    return { family, message: `${primaryFontFamily(family)} is not on this device. The text is drawn in ${drawn}.` };
  }
  return null;
}

/** Follows one canvas's open text: call the result with every state of the edit, and with null when it ends. */
export function followInlineText(sessionRef: RefObject<TextDraftSession | null>) {
  let previous = null as InlineTextEditState | null;
  let checkedFonts = null as string | null;
  let toldFont = null as string | null;
  return (edit: InlineTextEditState | null, showToast: ShowNotification): void => {
    keepDraft(edit, previous, sessionRef.current);
    previous = edit;
    const layer = edit && `${edit.documentId}:${edit.layerId}`;
    const fonts = edit && [layer, edit.currentText.fontFamily, ...(edit.currentText.runs ?? []).map((run) => run.style.fontFamily)].join('\0');
    // Fonts are measured, so typing with the same ones does not look again.
    if (fonts === checkedFonts) return;
    checkedFonts = fonts;
    const missing = edit && missingFontIn(edit);
    const told = missing && `${layer}:${missing.family}`;
    if (edit && missing && told !== toldFont) {
      showToast(missing.message, 'info', undefined, undefined,
        { ...operationNotificationPolicy(edit.documentId, 'info'), replaceKey: 'inline-text-missing-font' });
    }
    toldFont = told;
  };
}
