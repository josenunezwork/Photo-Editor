import type { LayeredExportDetails, LayeredExportWarning } from '@/lib/project/layeredExportWorkflow';

export const MAX_LAYERED_EXPORT_REFERENCE_WARNINGS = 256;
export const MAX_LAYERED_EXPORT_REFERENCE_STRING_UNITS = 64 * 1024;

/**
 * Copies one historical report without retaining native delivery ownership.
 * Count every retained string before copying; an oversized report stays complete
 * in the current review rather than becoming a truncated reference.
 * LayeredExportDetails defines the metadata-only native review contract.
 */
export function captureLayeredExportReportReference(details: LayeredExportDetails): LayeredExportDetails | null {
  if (details.warnings.length > MAX_LAYERED_EXPORT_REFERENCE_WARNINGS) return null;
  let units = details.documentId.length + details.documentName.length + details.mode.length
    + details.fileName.length + details.fidelity.length;
  if (units > MAX_LAYERED_EXPORT_REFERENCE_STRING_UNITS) return null;
  for (const warning of details.warnings) {
    units += warning.code.length + warning.message.length + warning.severity.length
      + (warning.path?.length ?? 0) + (warning.layerId?.length ?? 0) + (warning.layerName?.length ?? 0);
    if (units > MAX_LAYERED_EXPORT_REFERENCE_STRING_UNITS) return null;
  }
  const warnings = details.warnings.map((warning): LayeredExportWarning => Object.freeze({
    code: warning.code,
    message: warning.message,
    severity: warning.severity,
    ...(warning.path !== undefined ? { path: warning.path } : {}),
    ...(warning.layerId !== undefined ? { layerId: warning.layerId } : {}),
    ...(warning.layerName !== undefined ? { layerName: warning.layerName } : {}),
    ...(warning.baselineViolation !== undefined ? { baselineViolation: warning.baselineViolation } : {}),
  }));
  return Object.freeze({
    documentId: details.documentId,
    documentName: details.documentName,
    documentRevision: details.documentRevision,
    mode: details.mode,
    fileName: details.fileName,
    width: details.width,
    height: details.height,
    bytes: details.bytes,
    fidelity: details.fidelity,
    warnings: Object.freeze(warnings),
  });
}
