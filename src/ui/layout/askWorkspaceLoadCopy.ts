import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';

/** Eager shell recovery copy; no Agent graph dependency. */
export const ASK_WORKSPACE_LOAD_COPY = Object.freeze({
  title: 'Ask Could Not Load',
  message: LAZY_SURFACE_COPY.message('Ask'),
  offline: LAZY_SURFACE_COPY.message('Ask'),
  brokenTitle: 'Ask Stopped Working',
  brokenBody: 'Your photos and kept edits are unchanged. A result you had not kept may be gone.',
  retry: 'Try Again',
  returnToEditor: 'Back to Editor',
  openHub: 'Open Projects',
});
