import { useEffect, useMemo, useState } from 'react';

import { Layers } from 'lucide-react';

import { formatBytes } from '@/lib/document/documentStats';
import {
  estimateProjectSnapshotBytes,
  MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES,
  projectSnapshotStorageHeadroom,
} from '@/lib/library/projectDocuments';
import { countNoun } from '@/lib/shell/copyFormat';
import { useEditorStore } from '@/state/editorStore';
import { ConfirmDialog } from '@/ui/primitives';
import type { DialogFact } from '@/ui/primitives/dialogParts';

export interface ProjectSnapshotFallbackDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  /** Optional photo name override; defaults to the active editor document name. */
  documentName?: string;
  /** Optional editable snapshot size estimate; derived from the active editor document when omitted. */
  editableBytes?: number;
  /** Optional flattened snapshot size estimate; derived from the active editor document when omitted. */
  flattenedBytes?: number;
  /** Optional device storage headroom override; measured asynchronously on open when omitted. */
  availableBytes?: number | null;
}

const FALLBACK_BODY =
  'This saves the photo as one layer. Its layers, masks, and effects won’t stay separately editable in this version.';

function buildFallbackSubtitle(
  photoName: string,
  editableSize: number | null,
  headroomBytes: number | null,
): string {
  if (editableSize !== null && headroomBytes !== null) {
    if (editableSize > headroomBytes) {
      return `${photoName} · ${formatBytes(editableSize)} needed, ${formatBytes(headroomBytes)} free`;
    }
    if (editableSize > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) {
      return `${photoName} · ${formatBytes(editableSize)} editable exceeds single-photo limit`;
    }
    return `${photoName} · ${formatBytes(headroomBytes)} free on this device`;
  }
  if (editableSize !== null) {
    if (editableSize > MAX_EDITABLE_SNAPSHOT_TRANSIENT_BYTES) {
      return `${photoName} · ${formatBytes(editableSize)} editable exceeds single-photo limit`;
    }
    return `${photoName} · ${formatBytes(editableSize)} editable copy`;
  }
  if (headroomBytes !== null) {
    return `${photoName} · ${formatBytes(headroomBytes)} free on this device`;
  }
  return `${photoName} · Not enough room for an editable copy`;
}

/** Explicit consent boundary for the only permitted editable→flattened fallback. */
export function ProjectSnapshotFallbackDialog({
  open,
  onOpenChange,
  onConfirm,
  documentName,
  editableBytes,
  flattenedBytes,
  availableBytes,
}: ProjectSnapshotFallbackDialogProps) {
  // Only subscribe to the active document while open so closed hosts never re-render on canvas edits.
  const activeDocument = useEditorStore((state) => (open ? state.document : null));
  const [measuredHeadroom, setMeasuredHeadroom] = useState<number | null>(null);

  useEffect(() => {
    if (!open || availableBytes !== undefined) {
      setMeasuredHeadroom(null);
      return;
    }
    let cancelled = false;
    void projectSnapshotStorageHeadroom('committed-only')
      .then((bytes) => {
        if (!cancelled) setMeasuredHeadroom(bytes);
      })
      .catch(() => {
        if (!cancelled) setMeasuredHeadroom(null);
      });
    return () => {
      cancelled = true;
    };
  }, [open, availableBytes]);

  const photoName = documentName?.trim() || activeDocument?.name?.trim() || 'Current photo';
  const editableSize = useMemo(
    () => (editableBytes !== undefined
      ? editableBytes
      : activeDocument ? estimateProjectSnapshotBytes(activeDocument, 'editable') : null),
    [editableBytes, activeDocument],
  );
  const flattenedSize = useMemo(
    () => (flattenedBytes !== undefined
      ? flattenedBytes
      : activeDocument ? estimateProjectSnapshotBytes(activeDocument, 'flattened') : null),
    [flattenedBytes, activeDocument],
  );
  const headroomBytes = availableBytes !== undefined ? availableBytes : measuredHeadroom;
  const layerCount = activeDocument?.layers.length ?? 0;

  const subtitle = buildFallbackSubtitle(photoName, editableSize, headroomBytes);

  const facts = useMemo<readonly DialogFact[]>(() => {
    const rows: DialogFact[] = [
      {
        tone: 'success',
        label: 'Your open editor tab stays fully layered',
        value: layerCount > 0 ? countNoun(layerCount, 'layer') : undefined,
      },
      {
        tone: 'warn',
        label: 'Project copy saves as 1 flattened layer',
        value: flattenedSize !== null ? formatBytes(flattenedSize) : undefined,
      },
      {
        tone: 'danger',
        label: 'Layers, masks, and effects won’t stay separately editable in this copy',
      },
    ];
    if (headroomBytes !== null) {
      rows.push({
        tone: 'muted',
        label: 'Storage available on this device',
        value: formatBytes(headroomBytes),
      });
    } else if (editableSize !== null) {
      rows.push({
        tone: 'muted',
        label: 'Editable copy would need',
        value: formatBytes(editableSize),
      });
    }
    return rows;
  }, [layerCount, flattenedSize, headroomBytes, editableSize]);

  return (
    <ConfirmDialog
      body={FALLBACK_BODY}
      confirmLabel="Save Flattened"
      facts={facts}
      icon={Layers}
      onConfirm={onConfirm}
      onOpenChange={onOpenChange}
      open={open}
      subtitle={subtitle}
      title="Save Flattened Version?"
      tone="warn"
    />
  );
}
