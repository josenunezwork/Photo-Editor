/**
 * Installs a restored recovery document the way a normal open does: `install` is the editor's
 * `setLoadedDocument`, which fits and centres the photo (or arms the first fit until the canvas
 * is measured). The checkpoint's stored viewport is pan for a canvas box that no longer exists,
 * so it is not re-applied.
 */
export function installRecoveredDocument<TDocument extends { readonly id: string }, TOptions>(
  document: TDocument,
  options: TOptions,
  steps: {
    readonly install: (document: TDocument, options: TOptions) => void;
    readonly link: (documentId: string) => void;
  },
): void {
  steps.install(document, options);
  steps.link(document.id);
}
