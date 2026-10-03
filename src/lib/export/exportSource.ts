import type { Document } from '@/model/Document';

/** Human review correspondence, never a persisted or automation execution capability. */
export interface ExportSourceExpectation {
  readonly document: WeakRef<Document>;
  readonly replacementEpoch: number;
  readonly retired: boolean;
}

export interface ExportSourceSummary {
  readonly documentId: string;
  readonly documentRevision: number;
  readonly documentName: string;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly documentDpi: number;
  readonly activeLayerId: string | null;
  readonly activeLayerName: string | null;
  readonly activeLayerExportable: boolean;
  readonly hasSelection: boolean;
}

export function exportSourceMatches(
  expectation: ExportSourceExpectation, document: Document | null, replacementEpoch: number,
): boolean {
  return !expectation.retired && document !== null && expectation.document.deref() === document
    && expectation.replacementEpoch === replacementEpoch;
}

/** Only thrown before readback; other export failures retain uncertain delivery semantics. */
export class ExportSourceChangedError extends Error {
  constructor() {
    super('ExportSourceChanged');
    this.name = 'ExportSourceChangedError';
  }
}
