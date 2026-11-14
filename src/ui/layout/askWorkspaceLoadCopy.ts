import { LAZY_SURFACE_COPY } from './lazySurfaceCopy';

/** Eager shell recovery copy; no Agent graph dependency. */
export const ASK_WORKSPACE_LOAD_COPY = Object.freeze({
  title: 'Ask Could Not Load',
  message: LAZY_SURFACE_COPY.message('Ask'),
  offline: LAZY_SURFACE_COPY.message('Ask'),
  retry: 'Try Again',
  returnToEditor: 'Back to Editor',
  openHub: 'Open Projects',
});
