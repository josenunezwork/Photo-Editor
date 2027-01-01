import { expect, it } from 'vitest';

import { treatsAlike } from './askAlike';

it.each([
  'photos.same()', "photos.same({ground: '#ffffff', size: 'square'}).sheet({columns: 2}).save('all.jpg');", 'photos.each((one) => one.light(0.3)).save({name: (row) => row.name})', "await photos.each('lighter')", 'photos.each(async (one) => { const cup = await one.find("the cup"); return cup.light(0.2); })',
  'photos.forEach((one) => one.light(0.3).save())', 'for (const one of photos) one.light(0.3).save()', 'for (const photo of photos) { const lit = photo.light(0.3); lit.save(); }',
  "for (const one of await photos.facts) console.log(one.name, one.width + 'x' + one.height, 'fills', one.fills.toFixed(2), one.kind)", "open('mug.jpg').light(0.3).save() // photos[1] would be another", "say('two photos')",
])('goes on where each photo is treated by itself: %s', (line) => { expect(treatsAlike(line)).toBe(true); });

it.each([
  'photos[0].light(0.3).save()', 'const n = 1; photos[n].light(0.3).save()', 'photos.slice(1).each((one) => one.light(0.3))', 'photos.each((one, n) => one.light(n / 10))', 'photos.each((...all) => all[0].light(all[1]))', 'photos.each(function (one) { return one.light(arguments[1]); })', 'photos.each(work)',
  'photos.same().each((one, n) => one.light(n / 10))', 'photos.each((one) => one.light(0.3))[1].save()', 'const [, two] = photos.same(); two.save()', "photos.sheet({labels: ['$4', '$6']}).save()", "photos.sheet({'labels': ['$4', '$6']}).save()", 'photos.sheet({...how}).save()', 'photos.save({name: (row, n) => String(n)})',
  'let n = 0; for (const one of photos) { n += 1; if (n === 2) one.light(0.3).save(); }', 'let n = 0; photos.each((one) => one.light(n++ / 10))', 'for (const one of photos) { one.light(0.3).save(); break; }', 'for (const one of photos) { Math.n = (Math.n ?? 0) + 1; one.light(Math.n / 10).save(); }', 'for (const one of photos) one.light(photos.indexOf(one) / 10).save()', 'for (const [n, one] of photos.entries()) one.light(n / 10).save()',
  'for (const one of photos) { var n = (n ?? 0) + 1; n === 2 && one.light(0.3).save(); }',
  'for (const one of (await photos.facts).slice(1)) console.log(one.name)', 'for (const one of await photos.facts) photos[1].light(one.brightness).save()', 'let n = 0; for (const one of await photos.facts) console.log(n++, one.name)', 'for (const one of await photos.odd) console.log(one.name)',
  'for (const name of files) open(name).light(0.3).save()', 'photo.light(0.3).save()', 'photos.length', 'photos.each((one) => one.light(', "photos.same({ground: '#ffffff'}); photos.each((one) => one.light(0.3))",
])('stops at anything else: %s', (line) => { expect(treatsAlike(line)).toBe(false); });
