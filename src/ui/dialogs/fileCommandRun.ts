/** Export and Open Documents done without their windows, for a program that gives their values (`commandValues/file.ts`). */
import type { EXPORT_COMMAND_FORMATS, EXPORT_COMMAND_PHOTO_DATA } from '@/lib/automation/recipe/commandValues/file';
import type { EditorCommandParameters, EditorCommandRefusalCodeV1 } from '@/lib/automation/recipe/editorCommands';
import { canonicalExportFileName } from '@/lib/export/exportFormats';
import type { ExportMetadataPolicy } from '@/lib/export/exportFlowSettings';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions, InteractiveExportRequest } from '@/ui/canvas/CanvasActionsContext';

const refused = (reason: string, code: EditorCommandRefusalCodeV1 = 'run-no-op') => ({ code, reason, status: 'no-op' } as const);

const PHOTO_DATA: Readonly<Record<typeof EXPORT_COMMAND_PHOTO_DATA[number], ExportMetadataPolicy>> = { all: 'keep', none: 'strip-all', 'without-place': 'strip-location' };
const WITH_QUALITY = new Set(['jpeg', 'webp', 'avif']);

export async function runExportCommand(values: EditorCommandParameters, actions: CanvasActions | null): Promise<unknown> {
  const { document, documentReplacementEpoch } = useEditorStore.getState();
  if (!document || !actions) return refused('No photo is open.', 'run-document-missing');
  const format = values.format as typeof EXPORT_COMMAND_FORMATS[number], width = (values.width as number | undefined) ?? document.width;
  if (width > document.width) return refused(`The photo is ${String(document.width)} pixels wide, and a file is never larger. Give a smaller width, or enlarge the photo first with editor.image.image-size.`);
  if (values.quality !== undefined && !WITH_QUALITY.has(format)) return refused(`${format} has no quality to set. Leave quality out.`);
  if (/[/\\:]/u.test((values.name as string | undefined) ?? '')) return refused('Give only the name of the file, without a folder. The file goes to the person\'s downloads.');
  const maxBytes = values.maxKilobytes === undefined ? undefined : (values.maxKilobytes as number) * 1000, wanted = (values.quality as number | undefined) ?? 92;
  const request: InteractiveExportRequest = {
    fileName: canonicalExportFileName((values.name as string | undefined) ?? document.name, format), format, quality: wanted / 100, scale: width / document.width,
    background: 'white', metadataPolicy: PHOTO_DATA[values.photoData as keyof typeof PHOTO_DATA], scope: 'document',
    // What was approved is this photo as it is now: a change meanwhile ends the export instead of saving something else.
    sourceExpectation: { document: new WeakRef(document), replacementEpoch: documentReplacementEpoch, retired: false }, ...(maxBytes === undefined ? {} : { maxBytes }),
  };
  // Without transparency there is nothing to fill, and a format that keeps it gets the photo as it is.
  if (format !== 'jpeg') request.background = 'transparent';

  if (maxBytes !== undefined && WITH_QUALITY.has(format)) {
    const { fitExportQuality } = await import('@/ui/dialogs/exportSizeFit');
    const bytesAt = async (percent: number) => {
      let bytes: number | null = null;
      await actions.exportCompositeWithMetadata({ ...request, maxBytes: undefined, quality: percent / 100, takeFile: ({ blob }) => { bytes = blob.size; } });
      return bytes;
    };
    const fit = await fitExportQuality({ maxBytes, top: wanted, measure: async (percent) => { const bytes = await bytesAt(percent); return bytes === null ? null : { bytes, estimated: false }; }, measureWhole: bytesAt });
    if (fit && !fit.fits) return refused(`Even at the lowest quality the file has ${String(Math.ceil(fit.size.bytes / 1000))} kilobytes. Give a smaller width or allow more kilobytes. No file was saved.`);
    if (fit) request.quality = fit.percent / 100;
  }
  const sent = await actions.exportCompositeWithMetadata(request);
  if (sent.status !== 'download-requested') return refused(`${sent.reason ?? 'The file could not be saved.'} No file was saved.`, 'run-result-unverified');
  return {
    sideEffect: 'external', status: 'applied', fileName: sent.fileName, kilobytes: Math.ceil((sent.byteSize ?? 0) / 1000), width, height: Math.max(1, Math.round(document.height * width / document.width)),
    ...(WITH_QUALITY.has(format) ? { quality: Math.round(request.quality! * 100) } : {}),
  } as const;
}

export async function runChoosePhotoCommand({ photo }: EditorCommandParameters, actions: CanvasActions | null): Promise<unknown> {
  const { tabs } = useDocumentTabsStore.getState(), target = tabs[(photo as number) - 1];
  if (!target || !actions) return refused(`There is no open photo ${String(photo)}: ${String(tabs.length)} ${tabs.length === 1 ? 'is' : 'are'} open, and 1 is the first tab from the left.`);
  if (target.id !== useDocumentTabsStore.getState().activeTabId) await actions.switchDocumentTab(target.id);
  // A refused switch has said why on the screen; a program must not go on in the photo it did not leave.
  if (useDocumentTabsStore.getState().activeTabId !== target.id) return refused('The editor stayed on the photo that is in front. Look at the status and try again.', 'run-result-unverified');
  return { sideEffect: 'view', status: 'applied' } as const;
}
