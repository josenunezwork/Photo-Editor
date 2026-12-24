import { open } from 'node:fs/promises';
import { isNativeProgramStart } from '@/lib/platform/host/desktopBridgeContract';

/** Whether the file `path` leads to is a compiled program. A script can start any other program each time it is asked. */
export async function isNativeProgram(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const start = new Uint8Array(4);
    return (await file.read(start, 0, 4, 0)).bytesRead === 4 && isNativeProgramStart(start);
  } finally { await file.close(); }
}
