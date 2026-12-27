import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';

import { deleteProjectFilm } from './projectFilmDatabase';
import { hasProjectFilm, readProjectFilm, writeProjectFilm } from './projectFilmStore';

describe('projectFilmStore', () => {
  it('saves, restores, and deletes a project film cleanly', async () => {
    const project = { id: 'proj-film-1', createdAt: 1_700_000_000_000 };
    expect(await hasProjectFilm(project)).toBe(false);

    await writeProjectFilm(project, {
      title: 'Autumn Walk',
      titleStyle: 'editorial',
      closingText: 'Autumn Walk',
      tempo: 'slow',
      shape: 'square',
      variation: 3,
      items: [
        { refId: 'a', durationSec: 2.5, subject: { focusX: 0.45, focusY: 0.25, safeTopY: 0.08, safeBottomY: 0.34, fromSubjectModel: true } },
        { refId: 'b', durationSec: 3.8 },
        { refId: 'c', durationSec: 3.0 },
        { refId: 'd', durationSec: 2.2 },
        { refId: 'e', durationSec: 4.0 },
      ],
      audio: { name: 'piano.wav', type: 'audio/wav', blob: new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/wav' }) },
      updatedAt: 1_700_000_005_000,
    });

    expect(await hasProjectFilm(project)).toBe(true);
    const loaded = await readProjectFilm(project);
    expect(loaded).not.toBeNull();
    expect(loaded?.title).toBe('Autumn Walk');
    expect(loaded?.titleStyle).toBe('editorial');
    expect(loaded?.tempo).toBe('slow');
    expect(loaded?.shape).toBe('square');
    expect(loaded?.variation).toBe(3);
    expect(loaded?.items).toHaveLength(5);
    expect(loaded?.items[0]?.subject?.safeTopY).toBeCloseTo(0.08, 4);
    expect(loaded?.audio?.name).toBe('piano.wav');

    await deleteProjectFilm(project);
    expect(await hasProjectFilm(project)).toBe(false);
    expect(await readProjectFilm(project)).toBeNull();
  });
});
