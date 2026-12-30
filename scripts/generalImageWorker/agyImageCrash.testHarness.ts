import { runAgyImageCall, type AgyImageCall } from './agyImageProcess';

const call = JSON.parse(process.argv.at(-1)!) as Omit<AgyImageCall, 'signal' | 'program'> & { path: string };
await runAgyImageCall({ ...call, program: async () => call.path, images: call.images.map(image => ({ ...image, bytes: Uint8Array.from(image.bytes) })), signal: new AbortController().signal });
