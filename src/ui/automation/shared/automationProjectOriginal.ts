import { PROJECT_MANAGEMENT_COPY as COPY } from './automationProjectManagementCopy';
/** An explicitly selected local-original import keeps camera bytes outside the decoded snapshot budget. */
export async function retainAutomationProjectOriginal(file: File): Promise<{
  handle: FileSystemFileHandle; discardUnattached: () => Promise<void>;
}> {
  if (!navigator.storage?.getDirectory) throw new Error(COPY.localOriginalUnavailable);
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle('gimpshop-imported-originals', { create: true });
  const suffix = file.name.split('.').pop() ?? 'jpg';
  const name = crypto.randomUUID() + '.' + suffix;
  const handle = await directory.getFileHandle(name, { create: true });
  try {
    if (!handle.createWritable) throw new Error(COPY.localOriginalWritingUnavailable);
    const writer = await handle.createWritable();
    try { await writer.write(file); await writer.close(); }
    catch (error) { await writer.abort?.().catch(() => {}); throw error; }
  } catch (error) { await directory.removeEntry(name); throw error; }
  return { handle, discardUnattached: () => directory.removeEntry(name) };
}
