import type { Sha256Hex } from '@/lib/automation/core';
import type { ProjectKeyV1 } from '@/lib/automation/project/record';
import { type SettledExportResult, exportAccount } from '@/lib/library/exportRecord/exportAccount';
import { type ExportRecordPort, type Destination, type Outcome, type MultiPresetExportRecordPart, enqueueProjectWrite, storedExportFileName, appendExportRows, listeners } from '@/lib/library/exportRecord/exportRecordWriter';

/**
 * Writes ONE `export-finished` row for a multi-preset export whose `exported` rows include every file written by
 * every preset (each carrying its preset folder prefix and real collision-renamed filename). Only photos written by
 * every preset (`deliveredIds`) receive a non-null `contentKey`, so partial runs never mark a photo up to date.
 */
export async function writeMultiPresetExportRecord(input: {
  readonly port: () => Promise<ExportRecordPort>;
  readonly project: ProjectKeyV1;
  readonly receiptId: string;
  readonly destination: Destination;
  readonly outcome: Outcome;
  readonly projectPhotoIds: readonly string[];
  readonly askedIds: readonly string[];
  readonly mergedResult: SettledExportResult | null;
  readonly deliveredIds: ReadonlySet<string>;
  readonly parts: readonly MultiPresetExportRecordPart[];
  readonly contentKeys: Promise<ReadonlyMap<string, Sha256Hex | null>>;
}): Promise<void> {
  const prepared = Promise.all([
    Promise.all(input.parts.map(async (part) => ({ part, settled: await part.tee.settle() }))),
    input.contentKeys.catch(() => new Map<string, Sha256Hex | null>()),
    input.port(),
  ]).then(
    value => ({ ok: true as const, value }),
    () => ({ ok: false as const })
  );
  return enqueueProjectWrite(input.project, async () => {
    try {
      const ready = await prepared;
      if (!ready.ok) return;
      const { project, receiptId } = input;
      const [settledParts, keys, port] = ready.value;
      // Photos handed off by every settled preset (or union when unconfirmed with no merged result).
      let handedOffAll: Set<string>;
      if (settledParts.length === 0) {
        handedOffAll = new Set();
      } else if (input.mergedResult === null) {
        handedOffAll = new Set(settledParts.flatMap(({ settled }) => settled.handedOff));
      } else {
        // Each part answers only for the photos it was asked for.
        handedOffAll = new Set(settledParts.flatMap(({ settled }) => settled.handedOff));
        for (const { part, settled } of settledParts) {
          const next = new Set(settled.handedOff);
          for (const id of part.askedIds ?? handedOffAll) if (!next.has(id)) handedOffAll.delete(id);
        }
      }
      const account = exportAccount(input.projectPhotoIds, input.askedIds, handedOffAll, input.mergedResult);
      const writtenPhotos = new Set(account.written);
      const unhashedPhotos = new Set<string>();
      const base = { projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person', jobId: null } as const;
      const pending: { readonly partIndex: number; readonly photoId: string; readonly event: unknown; }[] = [];
      for (let partIndex = 0; partIndex < settledParts.length; partIndex += 1) {
        const { part, settled } = settledParts[partIndex]!;
        const partAccount = exportAccount(input.projectPhotoIds, part.askedIds ?? input.askedIds, new Set(settled.handedOff), part.result);
        const partWritten = new Set(partAccount.written);
        for (const file of settled.files) {
          if (!partWritten.has(file.photoId)) continue;
          // At most one row per photo per preset.
          partWritten.delete(file.photoId);
          pending.push({
            partIndex,
            photoId: file.photoId,
            event: {
              ...base,
              refId: file.photoId,
              type: 'exported',
              receiptId,
              fileName: await storedExportFileName(file.fileName),
              fileDigest: file.fileDigest,
              fileByteLength: file.fileByteLength,
              contentKey: input.deliveredIds.has(file.photoId) ? (keys.get(file.photoId) ?? null) : null,
            },
          });
        }
      }
      const appendedByPart = settledParts.map(() => new Set<string>());
      for (const item of await appendExportRows(port, pending)) {
        appendedByPart[item.partIndex]!.add(item.photoId);
      }
      appendedByPart.forEach((appendedInPart, partIndex) => {
        const asked = settledParts[partIndex]!.part.askedIds;
        const askedSet = asked ? new Set(asked) : null;
        for (const photoId of writtenPhotos) {
          if ((askedSet === null || askedSet.has(photoId)) && !appendedInPart.has(photoId)) unhashedPhotos.add(photoId);
        }
      });
      await port.appendEvent({
        ...base, refId: null, type: 'export-finished', receiptId, destination: input.destination, outcome: input.outcome,
        inProject: account.inProject, asked: account.asked, written: account.written.length, failed: account.failed.length,
        notReached: account.notReached.length, leftOut: account.leftOut.length, unhashed: unhashedPhotos.size,
      });
    } catch {
      // The record is a by-product of the export; losing it changes nothing the person was told.
    } finally {
      for (const listener of [...listeners]) {
        try { listener(); } catch { /* a reader's failure is the reader's */ }
      }
    }
  });
}
