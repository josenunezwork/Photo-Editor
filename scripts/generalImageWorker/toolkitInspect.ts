import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_INPAINT_IMAGE_LABEL } from './pythonToolContext';

/** `docker image inspect --format` template: the image id and its inpaint label in one inspection (same as the app path). */
export const TOOLKIT_INSPECT_FORMAT = `{{.Id}} {{with index .Config "Labels"}}{{index . "${GENERAL_IMAGE_INPAINT_IMAGE_LABEL}"}}{{end}}`;

/** Parses that output; the LaMa helper is advertised only when the label equals the helper revision exactly. */
export function parseToolkitInspect(stdout: string): { readonly imageId: string; readonly inpaintRegion?: typeof GENERAL_IMAGE_INPAINT_HELPER_REVISION } {
  const [imageId, label] = stdout.trim().split(/\s+/);
  return { imageId: imageId ?? '', ...(label === GENERAL_IMAGE_INPAINT_HELPER_REVISION ? { inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } : {}) };
}
