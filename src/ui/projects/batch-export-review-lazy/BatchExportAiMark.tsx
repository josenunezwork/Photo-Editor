import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';

import type { AiMade } from '@/lib/aiMadeType';
import { readBlobAiMark } from '@/lib/export/blobAiMark';
import { AI_MARK_COPY, aiMarkChoice, chooseAiMark } from '@/lib/layer/aiMark';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { projectDocumentsAiMade } from '@/lib/library/projectDocuments';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { countNoun } from '@/lib/shell/copyFormat';
import { Switch } from '@/ui/primitives';
import { projectExportOriginalSource, type ProjectExportOriginalSource } from '@/ui/projects/projectEditExport';

interface BatchAiMarkCounts {
  readonly all: number;
  readonly part: number;
  readonly total: number;
}

const EMPTY_COUNTS: BatchAiMarkCounts = Object.freeze({ all: 0, part: 0, total: 0 });

async function readLinkedAiMark(file: File): Promise<AiMade | undefined> {
  const flat = await readBlobAiMark(file);
  if (flat) return flat;
  const sig = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (sig[0] !== 0x50 || sig[1] !== 0x4b || sig[2] !== 0x03 || sig[3] !== 0x04) return undefined;
  const { readProjectFileAiMark } = await import('@/lib/library/projectFileAiMark');
  return readProjectFileAiMark(file);
}

/**
 * One quiet switch for every photo in Export Photos, sharing the same device choice and words as Export,
 * and saying how many of the photos in this export it is about.
 */
export function BatchExportAiMark({
  disabled,
  documents,
  usesSavedAppearance,
}: {
  readonly disabled: boolean;
  readonly documents: readonly LibraryDocumentRef[];
  readonly usesSavedAppearance: boolean;
}) {
  const on = useStore(aiMarkChoice, (choice) => choice.on);
  const [counts, setCounts] = useState<BatchAiMarkCounts>(EMPTY_COUNTS);

  const targets = useMemo(() => {
    const snapshotIds: string[] = [];
    const linked: Array<{ readonly id: string; readonly source: ProjectExportOriginalSource }> = [];
    for (const ref of documents) {
      if (!usesSavedAppearance) {
        const original = projectExportOriginalSource(ref);
        if (original) {
          linked.push({ id: ref.id, source: original });
          continue;
        }
      }
      if (ref.source.kind === 'snapshot') {
        snapshotIds.push(ref.source.tileDocumentId);
      } else if (ref.source.kind === 'handle' || ref.source.kind === 'folder') {
        linked.push({ id: ref.id, source: ref.source });
      }
    }
    return { snapshotIds, linked };
  }, [documents, usesSavedAppearance]);

  const targetKey = `${targets.snapshotIds.join('\0')}\x01${targets.linked.map((entry) => entry.id).join('\0')}`;
  const total = documents.length;

  useEffect(() => {
    if (targets.snapshotIds.length === 0 && targets.linked.length === 0) {
      setCounts(EMPTY_COUNTS);
      return;
    }
    let cancelled = false;
    void (async () => {
      let all = 0;
      let part = 0;
      if (targets.snapshotIds.length > 0) {
        const marks = await projectDocumentsAiMade(targets.snapshotIds);
        if (cancelled) return;
        for (const id of targets.snapshotIds) {
          const mark = marks.get(id);
          if (mark === 'all') all += 1;
          else if (mark === 'part') part += 1;
        }
      }
      for (const entry of targets.linked) {
        if (cancelled) return;
        const read = await readLinkedFile(entry.source, { mustBe: 'whatever-is-there', prompt: false }).catch(() => null);
        if (cancelled || !read?.ok) continue;
        const mark = await readLinkedAiMark(read.file).catch(() => undefined);
        if (mark === 'all') all += 1;
        else if (mark === 'part') part += 1;
      }
      if (!cancelled) setCounts({ all, part, total });
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by targetKey so identical photo lists do not re-query IndexedDB or linked files
  }, [targetKey, total]);

  const marked = counts.all + counts.part;
  if (marked === 0) return null;

  const kind: AiMade = counts.part > 0 ? 'part' : 'all';
  const scope = marked === counts.total
    ? countNoun(marked, 'photo')
    : `${marked.toLocaleString('en-US')} of ${countNoun(counts.total, 'photo')}`;

  return (
    <Switch
      checked={on}
      className="w-full"
      data-batch-export-ai-mark={marked}
      data-export-ai-mark={kind}
      disabled={disabled}
      label={<span className="text-secondary">{`${AI_MARK_COPY[kind]} · ${scope}`}</span>}
      onChange={(event) => { chooseAiMark(event.target.checked); }}
      rowClassName="min-h-7 [@media(pointer:coarse)]:min-h-11"
    />
  );
}
