/** Messages of the desk's Python: one line of JSON, and after it as many raw bytes as its `bytes` says. What comes up is a cell's word, so each size is held to a limit before room is made for it. */
import { homedir } from 'node:os';

export type Message = Readonly<Record<string, unknown>> & { readonly is: string };
export type Block = Buffer<ArrayBuffer>;
export const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The person's own folder, which is named as their account is. */
const HOME = homedir();
/** Text of a program without what steers a terminal, for it could write over what the app says itself, and with `~` for the person's folder, which stands in the paths of every error. Lines stay lines. */
export const plainText = (text: string): string => text.replaceAll(HOME, '~').replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n').replace(/[^\P{Cc}\n\t]|[\u202a-\u202e\u2066-\u2069]/gu, '');
/** And on one line, so that no part of it can pass for a line of the app's own, such as "Saved: …". */
export const oneLine = (text: string, most: number): string => plainText(text.slice(0, most)).replace(/\s*\n\s*/gu, ' ');

/** In bytes: one line, and all that follows it. */
const MOST_LINE = 4_000_000, MOST_BLOCKS = 16;

export function writtenMessage(message: Message, blocks: readonly Uint8Array[] = []): readonly Uint8Array[] {
  const line = blocks.length ? { ...message, bytes: blocks.map(({ byteLength }) => byteLength) } : message;
  return [Buffer.from(`${JSON.stringify(line)}\n`), ...blocks];
}

const isSize = (one: unknown): one is number => Number.isSafeInteger(one) && Number(one) >= 0;
function sizesOf({ bytes = [] }: Message, most: number): readonly number[] {
  if (!Array.isArray(bytes) || bytes.length > MOST_BLOCKS || !bytes.every(isSize) || bytes.reduce((sum, one) => sum + one, 0) > most) throw new Error('A message of the Python has sizes that cannot be.');
  return bytes;
}

/** Takes the pieces as they come and tells each message once it is whole. It throws at the first that is none, and before it makes room for more bytes than `mostAfter` has for such a message. */
export function messageReader(tell: (message: Message, blocks: readonly Block[]) => void, mostAfter: (is: string) => number): (piece: Buffer) => void {
  let line: Buffer[] = [], lineSize = 0, open: { readonly message: Message; readonly blocks: readonly Block[]; at: number; filled: number } | null = null;
  const tellWhole = (): void => {
    while (open && open.at < open.blocks.length && open.filled === open.blocks[open.at]!.length) { open.at += 1; open.filled = 0; }
    if (open && open.at === open.blocks.length) { const { blocks, message } = open; open = null; tell(message, blocks); }
  };
  return (piece) => {
    let from = 0;
    while (from < piece.length) {
      if (open) {
        const many = piece.copy(open.blocks[open.at]!, open.filled, from);
        open.filled += many; from += many; tellWhole();
        continue;
      }
      const end = piece.indexOf(10, from), part = piece.subarray(from, end < 0 ? piece.length : end);
      line.push(part); lineSize += part.length; from += part.length + 1;
      if (lineSize > MOST_LINE) throw new Error('A message of the Python is too long.');
      if (end < 0) return;
      const said: unknown = JSON.parse(Buffer.concat(line).toString('utf8'));
      line = []; lineSize = 0;
      if (!isRecord(said) || typeof said.is !== 'string') throw new Error('The Python said something that is no message.');
      const message = said as Message;
      open = { message, blocks: sizesOf(message, mostAfter(message.is)).map((size) => Buffer.allocUnsafeSlow(size)), at: 0, filled: 0 };
      tellWhole();
    }
  };
}
