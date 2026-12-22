import { describe, expect, it } from 'vitest';

import { EXPORT_GAP_ORDER, type ExportGapPhoto, type ExportGapWhy } from './exportGap';
import { EXPORT_RECORD_COPY as COPY, exportLeftOutText } from './exportRecordCopy';

const photos = (why: ExportGapWhy, count: number): ExportGapPhoto[] =>
  Array.from({ length: count }, (_, index) => ({ id: `${why}-${index}`, title: `${why}-${index}.jpg`, why }));

/** Every string the copy can produce, with sample values in each function. */
function everyString(): string[] {
  const at = new Date(2026, 11, 17, 14, 5).getTime();
  const now = new Date(2026, 11, 20, 9, 0).getTime();
  return [
    COPY.show, COPY.hide,
    COPY.exportSummary(1, null), COPY.exportSummary(38, COPY.leftOut(4, 'still need you')),
    ...EXPORT_GAP_ORDER.flatMap(why => [COPY.leftOutReasons[why](1), COPY.leftOutReasons[why](4)]),
    ...Object.values(COPY.groups),
    ...Object.values(COPY.groups).map(group => COPY.groupHeading(group, 3)),
    COPY.unfinished(1), COPY.unfinished(3),
    COPY.exportAnyway, COPY.leaveOut(1), COPY.leaveOut(3),
    COPY.when(at, now), COPY.when(at, new Date(2027, 0, 2).getTime()), COPY.title(COPY.when(at, now)), COPY.title(''),
    ...Object.values(COPY.destinations),
    ...Object.values(COPY.destinations).map(destination => COPY.summary(164, destination)), COPY.summary(1, COPY.destinations.zip),
    COPY.stopped(80, 164), COPY.stopped(0, 1), COPY.unconfirmed, COPY.unhashed(1), COPY.unhashed(2), COPY.noFiles,
    COPY.find, COPY.noMatch, COPY.listLabel, ...Object.values(COPY.columns), COPY.gone, COPY.nameNotKept, COPY.more(364),
    COPY.notInIt(1), COPY.notInIt(36), COPY.deviceOnly, COPY.done,
  ];
}

// Words the project screens never show. "check" is allowed only inside "Spot check".
const BANNED = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed',
  'generated', 'free', 'confidence', 'shelf', 'stale', 'left alone', 'unlike'];

describe('export record copy', () => {
  it('says each sentence exactly as designed', () => {
    expect(COPY.exportSummary(38, exportLeftOutText(photos('need-you', 4)))).toBe('38 photos · 4 left out: still need you');
    expect(COPY.exportSummary(42, exportLeftOutText([]))).toBe('42 photos · every photo in this project');
    expect(exportLeftOutText(photos('need-you', 1))).toBe('1 left out: still needs you');
    // Reasons read in the order the groups are listed, whatever order the photos came in.
    expect(exportLeftOutText([...photos('on-another-device', 1), ...photos('rejected', 2), ...photos('need-you', 4)]))
      .toBe('7 left out: 4 still need you, 2 rejected, 1 on another device');
    expect(exportLeftOutText(photos('unchanged', 37))).toBe('37 left out: unchanged since the last export');
    expect(exportLeftOutText(photos('not-chosen', 39))).toBe('39 left out');
    expect(Object.values(COPY.groups).map(group => COPY.groupHeading(group, 3)))
      .toEqual(['Need you · 3', 'Ready, not kept · 3', 'No look · 3', 'Rejected · 3', 'On another device · 3',
        'Unchanged since the last export · 3', 'Not chosen · 3']);
    expect(COPY.unfinished(3)).toBe('3 photos in this export are not finished. They go out as they are now.');
    expect(COPY.unfinished(1)).toBe('1 photo in this export is not finished. It goes out as it is now.');
    expect([COPY.exportAnyway, COPY.leaveOut(3), COPY.leaveOut(1)]).toEqual(['Export Anyway', 'Leave Those 3 Out', 'Leave It Out']);
    expect(COPY.summary(164, COPY.destinations.zip)).toBe('164 files · ZIP');
    expect(COPY.summary(1, COPY.destinations.downloads)).toBe('1 file · Downloads');
    expect(COPY.destinations.folder).toBe('Folder');
    expect(COPY.stopped(80, 164)).toBe('Stopped after 80 of 164 photos.');
    expect(COPY.unconfirmed).toBe('The app could not confirm this export. These files were sent before it lost track.');
    expect(COPY.unhashed(2)).toBe('2 files could not be listed.');
    expect(COPY.unhashed(1)).toBe('1 file could not be listed.');
    expect(COPY.noFiles).toBe('No files were sent in this export.');
    expect(COPY.more(364)).toBe('and 364 more');
    expect(COPY.notInIt(36)).toBe('36 photos were not in it.');
    expect(COPY.notInIt(1)).toBe('1 photo was not in it.');
    expect(COPY.deviceOnly).toBe('This list is kept on this device only.');
    expect(COPY.gone).toBe('No longer in the project');
    expect(COPY.nameNotKept).toBe('(name not kept)');
  });

  it('writes the time of an export as "17 Dec, 14:05" and adds the year once it is another year', () => {
    const at = new Date(2026, 11, 17, 14, 5).getTime();
    expect(COPY.when(at, new Date(2026, 11, 20).getTime())).toBe('17 Dec, 14:05');
    expect(COPY.title(COPY.when(at, at))).toBe('Last export · 17 Dec, 14:05');
    expect(COPY.when(new Date(2026, 0, 3, 9, 7).getTime(), at)).toBe('3 Jan, 09:07');
    expect(COPY.when(at, new Date(2027, 0, 2).getTime())).toBe('17 Dec 2026, 14:05');
    expect(COPY.title(COPY.when(Number.NaN))).toBe('Last export');
  });

  it('uses no word the project screens never show', () => {
    const strings = everyString();
    expect(strings.length).toBeGreaterThan(40);
    for (const text of strings) {
      for (const word of BANNED) {
        expect(new RegExp(`\\b${word}(?:s|ed|ing)?\\b`, 'i').test(text), `"${word}" in "${text}"`).toBe(false);
      }
      expect(/%|per ?cent/i.test(text), `a per cent in "${text}"`).toBe(false);
      expect(/\bcheck/i.test(text.replace(/Spot check/g, '')), `"check" in "${text}"`).toBe(false);
    }
  });

  it('reaches every entry of the copy, so a new string cannot skip the word list', () => {
    const called = new Set(['show', 'hide', 'exportSummary', 'leftOut', 'leftOutReasons', 'groups', 'groupHeading', 'unfinished', 'exportAnyway', 'leaveOut', 'when', 'title',
      'destinations', 'summary', 'stopped', 'unconfirmed', 'unhashed', 'noFiles', 'find', 'noMatch', 'listLabel', 'columns', 'gone', 'nameNotKept', 'more', 'notInIt',
      'deviceOnly', 'done']);
    expect(Object.keys(COPY).filter(key => !called.has(key))).toEqual([]);
  });
});
