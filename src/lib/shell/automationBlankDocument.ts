import type { AutomationCreateBlankDocumentPayload } from '@/lib/automation/recipe/commands';
import { createBlankDocument } from '@/model/Document';
import { initializeBlankDocumentResources, useEditorStore } from '@/state/editorStore';

/**
 * The one way automation creates a blank document.
 *
 * Both automation entry points — the Automation panel's command runner and the
 * runtime `AutomationBridge` — route here, so the start context, the dirty flag
 * and the resource initialisation a new document carries can never diverge
 * between them. The bridge adds its own status return after calling this.
 */
export async function createAutomationBlankDocument(payload: AutomationCreateBlankDocumentPayload, prepareRenderer?: () => Promise<void>): Promise<void> {
  await prepareRenderer?.();
  const document = createBlankDocument(payload.width, payload.height, payload.name ?? 'Untitled', payload.dpi);
  const state = useEditorStore.getState();

  initializeBlankDocumentResources(document, state.resourceBridge);

  state.setDocument(document, {
    dirty: true,
    savedProjectName: null,
    startContext: 'blank-canvas',
  });
  // As after opening a photo: with the Start screen in front, every command on the new page would be refused.
  state.setHubOpen(false);
}
