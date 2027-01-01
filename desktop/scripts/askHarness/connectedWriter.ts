/**
 * The writer the app has: the person's own signed-in command, found and started by the Mac app's own code
 * (desktop/src/sections/ai.ts), with the row of the gear table. Nothing here but the count of tokens is the runner's.
 */
import type { SeenPicture } from '@/lib/automation/program/programTask';
import { howToAsk, WriterError } from '@/lib/automation/program/writeProgram';
import type { WriterGear } from '@/lib/automation/program/writerGears';
import { DESKTOP_MAX_AI_IMAGES, DESKTOP_MAX_AI_PROMPT_LENGTH } from '@/lib/platform/host/desktopBridgeContract';

import { canRunCli, scrubbedEnvironment } from '../../src/aiCliCatalog';
import { createSection } from '../../src/sections/ai';
import { spawnTied } from '../../src/spawnTied';
import type { Answered } from './writer';

const newId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export function connectedWriter(id: string, gear: Pick<WriterGear, 'effort' | 'model'>): (prompt: string, pictures: readonly SeenPicture[], seconds: number) => Promise<Answered> {
  return async (prompt, pictures, seconds) => {
    let heard = '';
    // The app's bridge refuses these; this way to the command goes round it.
    if (prompt.length > DESKTOP_MAX_AI_PROMPT_LENGTH || pictures.length > DESKTOP_MAX_AI_IMAGES) throw new WriterError('too-long');
    const section = createSection({} as never, {
      spawn: (file, args, options) => {
        if (!canRunCli(file)) throw new Error(`${file} cannot be run.`);
        const child = spawnTied(file, args, { ...options, stdio: ['pipe', 'pipe', 'pipe'] });
        child.stdout.on('data', (piece: Buffer) => { heard += piece.toString('utf8'); });
        return child;
      },
      // Another account of the same person, when the one who starts the run names it.
      env: (file) => ({ ...scrubbedEnvironment(process.env, file), ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } : {}) }),
    });
    const run = section.handlers['ai.run'] as (request: object) => Promise<{ text: string }>;
    try {
      const { text } = await run({ runId: newId(), id, timeoutMs: seconds * 1000, ...howToAsk(id, prompt), ...gear, ...(pictures.length ? { images: pictures.map(({ jpeg }) => jpeg) } : {}) });
      return { text, usage: usageIn(heard) };
    } catch (error) { throw new Error(`${id} gave no answer: ${String((error as { desktopCode?: string }).desktopCode ?? error)}. ${heard.split('\n').filter((line) => line.includes('"result"')).join(' ').slice(0, 300)}`); }
  };
}

function usageIn(heard: string): Record<string, unknown> | null {
  for (const line of heard.split('\n').reverse()) {
    try { const event = JSON.parse(line) as { type?: unknown; usage?: unknown }; if (event.type === 'result') return event.usage as Record<string, unknown>; } catch { /* Not an event. */ }
  }
  return null;
}
