import { workingRoomBytes } from '@/lib/platform/workingRoom';

type PhotoshopModule = typeof import('./photoshop');

/** A .psd holds its lengths in 32 bits, and Photoshop itself ends the format at 2 GB. */
export const MAX_PSD_FORMAT_BYTES = 2 * 1024 ** 3 - 1;

/** The Photoshop reader and writer with the room this computer has, instead of the browser's fixed numbers. */
export function withWorkingRoom(module: PhotoshopModule): PhotoshopModule {
  const fileBytes = () => workingRoomBytes(module.MAX_PHOTOSHOP_FILE_BYTES, MAX_PSD_FORMAT_BYTES);
  const readRoom = () => ({ maxFileBytes: fileBytes(), maxDecodedBytes: workingRoomBytes(module.MAX_PHOTOSHOP_DECODED_BYTES) });
  return {
    ...module,
    // Asked at each reading: the Mac app may answer after this module has loaded.
    get MAX_PHOTOSHOP_FILE_BYTES() { return fileBytes(); },
    parsePhotoshopBuffer: (bytes, options) => module.parsePhotoshopBuffer(bytes, { ...readRoom(), ...options }),
    parsePhotoshopFile: (file, options) => module.parsePhotoshopFile(file, { ...readRoom(), ...options }),
    readPhotoshopHandleSummary: (file, options) => module.readPhotoshopHandleSummary(file, { ...readRoom(), ...options }),
    createPhotoshopDocument: (options) => module.createPhotoshopDocument({
      maxOutputBytes: fileBytes(), maxWorkingSetBytes: workingRoomBytes(module.MAX_PHOTOSHOP_EXPORT_WORKING_SET_BYTES), ...options,
    }),
  };
}
