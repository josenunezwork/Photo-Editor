import { sourceByteSizeLabel, sourceFingerprintLabel } from '@/lib/image/sourceProvenance';
import { exactTimeText } from '@/lib/shell/timeFormat';
import type { Layer } from '@/model/Layer';

/** Where an opened or placed picture came from. */
export function RasterSourceDetails({ layer }: { layer: Layer }) {
  const provenance = layer.sourceProvenance;

  if (!provenance) {
    return (
      <div aria-label="Raster source provenance" data-source-link-state="not-linked" role="group">
        <p className="px-3 py-2 text-[11px] leading-4 text-muted">
          This layer was not opened from a file.
        </p>
      </div>
    );
  }

  const modified = provenance.original.lastModified === null
    ? 'Unavailable'
    : exactTimeText(provenance.original.lastModified);
  const exactByteSize = provenance.original.byteSize.toLocaleString() + ' bytes';

  return (
    <div
      aria-label="Raster source provenance"
      data-source-link-state={provenance.capabilities.linkedFile}
      role="group"
    >
      <dl className="grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 px-3 py-2 text-[11px] leading-4">
        <dt className="text-muted">Imported</dt>
        <dd className="text-secondary">{provenance.importMode === 'open' ? 'Opened as document' : 'Placed as layer'}</dd>
        <dt className="text-muted">File</dt>
        <dd className="break-all text-secondary">{provenance.original.name}</dd>
        <dt className="text-muted">Type</dt>
        <dd className="break-all font-mono text-secondary">{provenance.original.type}</dd>
        <dt className="text-muted">File size</dt>
        <dd className="text-secondary" title={exactByteSize}>
          {sourceByteSizeLabel(provenance.original.byteSize)}
        </dd>
        <dt className="text-muted">Modified</dt>
        <dd className="text-secondary">{modified}</dd>
        <dt className="text-muted">File check</dt>
        <dd>
          <div className="text-secondary">{sourceFingerprintLabel(provenance)}</div>
          {provenance.original.fingerprint ? (
            <code className="block break-all font-mono text-[11px] leading-3 text-muted">
              {provenance.original.fingerprint.value}
            </code>
          ) : null}
        </dd>
      </dl>
      <p className="border-t border-border bg-panel px-3 py-2 text-[11px] leading-4 text-muted">
        The picture is saved inside this document. To pick up changes to the file, open it again.
      </p>
    </div>
  );
}
