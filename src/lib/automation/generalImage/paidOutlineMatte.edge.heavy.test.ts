import { describe, expect, it } from 'vitest';
import { cpuBudgetMs, measureBestCpuMs } from '@/test/cpuBudget';
import { localMethodWorkingSource } from './methodLocalSubject';
import { edgeFromPhoto } from './paidOutlineMatte';
import {
  admitEdge, admittedAlpha, EASILY_WORSE, edgeCases, edgeCoverage, edgeOutline, edgePhoto, EDGE_SCENES, EDGE_SHAPES, lightLines, median, plainEdge, sentCopy, softened,
} from './paidOutlineEdge.testFixture';

describe('the edge of an admitted outline, at full size', () => {
  it('leaves under a quarter of the edge error of a 2048 px photo outlined at 512 px, and worsens none of the 20 cases', () => {
    const cases = edgeCases(2048, 512), before = median(cases.map(c => c.before)), after = median(cases.map(c => c.after));
    console.info('median edge error', { before: before.toFixed(2), after: after.toFixed(2) },
      Object.fromEntries(cases.filter(c => EASILY_WORSE.includes(c.name)).map(c => [c.name, `${c.before.toFixed(2)} to ${c.after.toFixed(2)}`])));
    expect(cases.length).toBe(20);
    expect(cases.filter(c => EASILY_WORSE.includes(c.name)).length).toBe(3);
    for (const c of cases) expect(c.after, c.name).toBeLessThanOrEqual(c.before);
    expect(after).toBeLessThan(0.25 * before);
  }, 180_000);

  it('adds no light line or speck inside the product on white, for exact and softer outlines at three canvas sizes', () => {
    const size = 1024, coverage = edgeCoverage(EDGE_SHAPES.box!, size), added: string[] = [];
    let cases = 0;
    for (const name of ['dark product, light grey sweep', 'dark product, contact shadow', 'blue product, beige sweep']) {
      const photo = edgePhoto(coverage, size, EDGE_SCENES[name]!);
      for (const cells of [256, 341, 512]) {
        let outline = edgeOutline(coverage, size, cells, cells);
        for (let blurs = 0; blurs < 3; blurs++, outline = softened(outline, cells)) {
          const before = lightLines(photo, coverage, plainEdge(outline, cells, size, size)), after = lightLines(photo, coverage, admittedAlpha(admitEdge(photo, outline, cells)));
          cases++;
          if (after > before) added.push(`${name}, ${cells}, softened ${blurs} times: ${before} to ${after}`);
        }
      }
    }
    expect(cases).toBe(27);
    expect(added).toEqual([]);
  }, 180_000);

  it('takes under half a second on a 4 megapixel photo with a long edge', () => {
    const size = 2048, cells = 1024, coverage = edgeCoverage(EDGE_SHAPES['handle and slots']!, size);
    const photo = edgePhoto(coverage, size, EDGE_SCENES['dark product, contact shadow']!);
    const outline = edgeOutline(coverage, size, cells, cells), plain = plainEdge(outline, cells, size, size);
    const sent = sentCopy(photo, cells, cells), working = localMethodWorkingSource(photo);
    const ms = measureBestCpuMs(() => {
      expect(edgeFromPhoto(photo, sent, { x: 0, y: 0, width: cells, height: cells }, outline, plain, working)).not.toBe(plain);
    }, { runs: 5 });
    console.info('edge step, ms', Math.round(ms));
    // On a Mac with many jobs it took 0.32 to 0.37 s. The nightly's hosted runner is slower and gets twice the time.
    expect(ms).toBeLessThan(cpuBudgetMs(500, 2));
  }, 180_000);

  it('leaves a 1000 px photo on a 1024 px canvas byte for byte as it was', () => {
    const coverage = edgeCoverage(EDGE_SHAPES.box!, 1000), photo = edgePhoto(coverage, 1000, EDGE_SCENES['blue product, beige sweep']!);
    const outline = edgeOutline(coverage, 1000, 1024, 1024);
    expect(admittedAlpha(admitEdge(photo, outline, 1024))).toEqual(plainEdge(outline, 1024, 1000, 1000));
  }, 180_000);
});
