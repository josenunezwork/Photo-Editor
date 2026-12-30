/** jpeg-js ends with `Buffer.from(bytes)`, which only Node has. The build puts this in its place (desktop/scripts/buildCodeBox.mjs). */
export const Buffer = { from: (bytes: ArrayLike<number>): Uint8Array => Uint8Array.from(bytes) };
