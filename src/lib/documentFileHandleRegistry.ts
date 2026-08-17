/**
 * Process-local backing-handle registry. Handles never enter Studio DTOs or
 * receipts: publication needs only the negative fact that a new tab has none.
 */
import type { Document } from '@/model/Document';

export interface DocumentFileHandleBinding { readonly tabId: string; readonly document: Document; readonly handle: FileSystemFileHandle; }
const bindings = new Map<string, DocumentFileHandleBinding>();
const proofTokens = new WeakMap<DocumentFileHandleBinding, object>();

/** Atomic tab-incarnation binding. Replacing a document must exact-unbind first. */
export function bindDocumentFileHandle(tabId: string, document: Document, handle: FileSystemFileHandle): DocumentFileHandleBinding {
  if (bindings.has(tabId)) throw new Error('A document file-handle binding already exists for this tab.');
  const binding = Object.freeze({ tabId, document, handle }); bindings.set(tabId, binding); proofTokens.set(binding, Object.freeze({})); return binding;
}
/** Save/open hosts own the only retrieval path and must name the exact document. */
export function getExactDocumentFileHandleForSave(tabId: string, document: Document): FileSystemFileHandle | null { const binding = bindings.get(tabId); return binding?.document === document ? binding.handle : null; }
/** Safe for proof code: this never reveals or serializes the handle. */
export function documentFileHandleBindingMatches(tabId: string, document: Document): boolean { return bindings.get(tabId)?.document === document; }
/** Opaque incarnation identity for state proof; it never exposes the handle. */
export function documentFileHandleBindingIdentity(tabId: string, document: Document): object | null { const binding = bindings.get(tabId); return binding?.document === document ? proofTokens.get(binding) ?? null : null; }
export function unbindDocumentFileHandleExact(binding: DocumentFileHandleBinding): boolean { if (bindings.get(binding.tabId) !== binding) return false; bindings.delete(binding.tabId); return true; }
