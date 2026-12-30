import { open } from 'node:fs/promises';
import { isNativeProgramStart } from '@/lib/platform/host/desktopBridgeContract';

export async function isNativeProgram(path: string): Promise<boolean> {
  const file = await open(path, 'r');
  try {
    const start = new Uint8Array(4);
    return (await file.read(start, 0, 4, 0)).bytesRead === 4 && isNativeProgramStart(start);
  } finally { await file.close(); }
}
