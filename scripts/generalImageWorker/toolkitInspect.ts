import { GENERAL_IMAGE_INPAINT_HELPER_REVISION, GENERAL_IMAGE_INPAINT_IMAGE_LABEL } from './pythonToolContext';

export const TOOLKIT_INSPECT_FORMAT = `{{.Id}} {{with index .Config "Labels"}}{{index . "${GENERAL_IMAGE_INPAINT_IMAGE_LABEL}"}}{{end}}`;

export function parseToolkitInspect(stdout: string): { readonly imageId: string; readonly inpaintRegion?: typeof GENERAL_IMAGE_INPAINT_HELPER_REVISION } {
  const [imageId, label] = stdout.trim().split(/\s+/);
  return { imageId: imageId ?? '', ...(label === GENERAL_IMAGE_INPAINT_HELPER_REVISION ? { inpaintRegion: GENERAL_IMAGE_INPAINT_HELPER_REVISION } : {}) };
}
