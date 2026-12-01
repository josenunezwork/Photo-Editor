import type { ExportBackground } from './summary';

export type ExportMetadataPolicy = 'keep' | 'strip-location' | 'strip-all';
export interface ExportFlowSettings {
  quality: number;
  scale: number;
  background: ExportBackground;
  metadataPolicy: ExportMetadataPolicy;
}
