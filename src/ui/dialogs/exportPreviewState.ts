import type { ExportScope } from '@/ui/canvas/CanvasActionsContext';
import type { SettledExportEncoding } from './exportEncodingComparisonOwner';
import type { ExportPreviewFallbackReason } from './exportPreviewCopy';

export interface ExportPreviewState {
  publication: SettledExportEncoding | null;
  comparisonNotice: { readonly encodingKey: string; readonly text: string } | null;
  byteSize: number | null;
  measuredEncodingKey: string | null;
  dataUrl: string | null;
  actualPixelsBlob: Blob | null;
  documentId: string | null;
  documentRevision: number | null;
  sourceGeneration: number | null;
  error: string | null;
  /** Why source pixels are shown when the requested encoded asset is absent. */
  fallbackReason: ExportPreviewFallbackReason | null;
  measurementNote: string;
  scope: ExportScope | null;
  /** Whether the visible asset is the requested encoded file or source pixels. */
  source: 'encoded' | 'source';
  sourceHeight: number | null;
  sourceWidth: number | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** The file is measured but its overview is still being made: the picture shown is from earlier settings. */
  overviewPending: boolean;
}

export const INITIAL_EXPORT_PREVIEW_STATE: ExportPreviewState = {
  publication: null,
  comparisonNotice: null,
  byteSize: null,
  measuredEncodingKey: null,
  dataUrl: null,
  actualPixelsBlob: null,
  documentId: null,
  documentRevision: null,
  sourceGeneration: null,
  error: null,
  fallbackReason: null,
  measurementNote: 'Waiting for the preview.',
  scope: null,
  source: 'source',
  sourceHeight: null,
  sourceWidth: null,
  status: 'idle',
  overviewPending: false,
};
