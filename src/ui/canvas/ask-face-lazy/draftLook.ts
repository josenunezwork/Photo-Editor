import type { AskLook } from '@/lib/automation/askFace/askFace';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

/** What lies on the photo and is not kept yet, small. Its pixels are installed for as long as the draft lives. */
export function lookAtDraft(after: Document, edge: number): AskLook | null {
  const renderer = shopReadyPort()?.renderer();
  if (!renderer || renderer.isContextLost()) return null;
  try { return renderer.captureCompositeSample(after, edge); } catch { return null; }
}

/** The open photo as it is, without what lies over it. */
export function lookAtPhoto(edge: number): AskLook | null {
  try { const seen = useEditorStore.getState().resourceBridge?.captureCompositeSample(edge); return seen && seen.width > 0 ? seen : null; } catch { return null; }
}
