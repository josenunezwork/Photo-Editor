/** Prove active Latin substitutions impossible; unsupported shaping is held, never approximated. */
import { requireThat, requireContent } from './core.mjs';

export function substitutionGuard(table, glyphCount) {
  if (!table) return () => {};
  const b = table;
  let budget = 1_000_000;
  const charge = n => { budget -= n; requireThat(budget >= 0, 'GSUB work limit exceeded'); };
  const range = (at, size) => { charge(size + 1); requireThat(Number.isInteger(at) && at >= 0 && at + size <= b.length, 'Invalid GSUB bounds'); };
  const u16 = at => { range(at, 2); return b.readUInt16BE(at); };
  const u32 = at => { range(at, 4); return b.readUInt32BE(at); };
  requireThat(u32(0) === 0x00010000, 'Unsupported GSUB version');
  const offset16 = at => { const n = u16(at); requireThat(n > 0, 'Invalid GSUB offset'); return n; };
  const scriptList = offset16(4), featureList = offset16(6), lookupList = offset16(8);
  const boundedCount = at => { const n = u16(at); requireThat(n <= 4096, 'GSUB count limit'); return n; };
  const scriptCount = boundedCount(scriptList), featureCount = boundedCount(featureList), lookupCount = boundedCount(lookupList);
  range(scriptList + 2, scriptCount * 6); range(featureList + 2, featureCount * 6); range(lookupList + 2, lookupCount * 2);
  const roots = new Set(), scripts = new Set();
  for (let i = 0; i < scriptCount; i++) {
    const p = scriptList + 2 + i * 6, tag = b.toString('ascii', p, p + 4);
    requireThat(!scripts.has(tag), 'Duplicate GSUB script'); scripts.add(tag);
    if (tag !== 'latn' && tag !== 'DFLT' && tag !== 'dflt') continue;
    const script = scriptList + offset16(p + 4), languages = boundedCount(script + 2); range(script + 4, languages * 6);
    let langOffset = u16(script); const languageTags = new Set();
    for (let j = 0; j < languages; j++) { const q = script + 4 + j * 6; const languageTag = b.toString('ascii', q, q + 4); requireThat(!languageTags.has(languageTag), 'Duplicate GSUB language'); languageTags.add(languageTag); if (languageTag === 'ENG ') langOffset = offset16(q + 4); }
    if (!langOffset) continue;
    const lang = script + langOffset; requireThat(u16(lang) === 0, 'Unsupported GSUB lookup order');
    const count = boundedCount(lang + 4), features = [u16(lang + 2)]; range(lang + 6, count * 2);
    for (let j = 0; j < count; j++) features.push(u16(lang + 6 + j * 2));
    for (const index of features) {
      if (index === 0xffff) continue;
      requireThat(index < featureCount, 'Invalid GSUB feature');
      const feature = featureList + offset16(featureList + 2 + index * 6 + 4), n = boundedCount(feature + 2); range(feature + 4, n * 2);
      for (let j = 0; j < n; j++) { const lookup = u16(feature + 4 + j * 2); requireThat(lookup < lookupCount, 'Invalid GSUB lookup'); roots.add(lookup); }
    }
  }
  const coverage = at => {
    const format = u16(at), n = boundedCount(at + 2), ids = [];
    requireThat(format === 1 || format === 2, 'Unsupported GSUB coverage'); range(at + 4, n * (format === 1 ? 2 : 6));
    for (let i = 0; i < n; i++) {
      if (format === 1) ids.push(u16(at + 4 + i * 2));
      else {
        const p = at + 4 + i * 6, start = u16(p), end = u16(p + 2);
        requireThat(start <= end && end < glyphCount && u16(p + 4) === ids.length, 'Invalid GSUB coverage range');
        charge(end - start + 1); for (let g = start; g <= end; g++) ids.push(g);
      }
    }
    requireThat(ids.every((g, i) => g < glyphCount && (!i || g > ids[i - 1])), 'Invalid GSUB coverage glyphs'); return ids;
  };
  return glyphs => {
    budget = 1_000_000;
    const used = new Set(glyphs), disjoint = ids => !ids.some(g => used.has(g));
    const impossible = (type, at, depth = 0) => {
      requireThat(depth < 8, 'GSUB extension limit'); const format = u16(at);
      if (type === 7) { requireThat(format === 1 && u16(at + 2) !== 7, 'Invalid GSUB extension'); requireThat(u32(at + 4) > 0, 'Invalid GSUB extension offset'); return impossible(u16(at + 2), at + u32(at + 4), depth + 1); }
      if (type === 4 && format === 1) {
        const heads = coverage(at + offset16(at + 2)), count = boundedCount(at + 4); requireThat(count === heads.length, 'Invalid GSUB ligature sets'); range(at + 6, count * 2);
        for (let i = 0; i < count; i++) {
          const set = at + offset16(at + 6 + i * 2), n = boundedCount(set); range(set + 2, n * 2);
          for (let j = 0; j < n; j++) {
            const lig = set + offset16(set + 2 + j * 2), components = boundedCount(lig + 2); requireThat(components >= 2 && u16(lig) < glyphCount, 'Invalid GSUB ligature'); range(lig + 4, (components - 1) * 2);
            const inputs = [heads[i]]; for (let k = 0; k < components - 1; k++) inputs.push(u16(lig + 4 + k * 2));
            requireThat(inputs.every(g => g < glyphCount), 'Invalid GSUB component glyph');
            if (inputs.every(g => used.has(g))) return false;
          }
        }
        return true;
      }
      if ((type === 5 || type === 6) && format === 3) {
        const groups = []; let p = at + 2;
        const records = (start, n, inputCount) => { range(start, n * 4); for (let i = 0; i < n; i++) requireThat(u16(start + i * 4) < inputCount && u16(start + i * 4 + 2) < lookupCount, 'Invalid GSUB context record'); };
        if (type === 5) {
          const n = boundedCount(p), substitutions = boundedCount(p + 2); requireThat(n > 0, 'Invalid GSUB context'); range(p + 4, n * 2 + substitutions * 4);
          for (let i = 0; i < n; i++) groups.push(coverage(at + offset16(p + 4 + i * 2)));
          records(p + 4 + n * 2, substitutions, n);
        } else {
          let inputCount = 0;
          for (let group = 0; group < 3; group++) { const n = boundedCount(p); if (group === 1) { requireThat(n > 0, 'Invalid GSUB input context'); inputCount = n; } p += 2; range(p, n * 2); for (let i = 0; i < n; i++) groups.push(coverage(at + offset16(p + i * 2))); p += n * 2; }
          const n = boundedCount(p); records(p + 2, n, inputCount);
        }
        return groups.some(disjoint);
      }
      if ([1,2,3,5,6,8].includes(type) && [1,2].includes(format)) return disjoint(coverage(at + offset16(at + 2)));
      return false;
    };
    for (const index of roots) {
      const at = lookupList + offset16(lookupList + 2 + index * 2), type = u16(at), flags = u16(at + 2), count = boundedCount(at + 4); range(at + 6, count * 2 + (flags & 0x10 ? 2 : 0));
      for (let i = 0; i < count; i++) requireContent(impossible(type, at + offset16(at + 6 + i * 2)), 'unsupported-font-shaping: possible Latin glyph substitution');
    }
  };
}
