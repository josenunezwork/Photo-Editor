/**
 * What the draft of the guide for front 4 says and the kit does not do yet. Each sentence waits here with a program that needs it: a test expects
 * that program to stop, and fails on the day it runs. Then the sentence moves into `chainPage4.ts`, at the place that `at` names, and leaves this list.
 */
export interface Waiting { readonly says: string; readonly at: string; readonly needs: string; /** What the program says today. */ readonly stops: RegExp; /** Runs over three measured photos. */ readonly isSet?: true }

const CORNERS = '[[70, 70], [130, 70], [130, 120], [70, 120]]', whole = 'found[1]';
export const WAITING: readonly Waiting[] = [
  { at: 'recolor', says: ', or a picture: a fabric, a pattern', needs: `${whole}.recolor('green.png')`, stops: /is not a color here/u },
  { at: 'erase', says: "`.imagine('a wooden table', {keep})` paints what the words say; it costs money.", needs: `${whole}.imagine('a wooden table')`, stops: /no “imagine”/u },
  { at: 'text', says: ' or shares `[x, y]`', needs: "const one = await photo.text('Sale', {at: [0.5, 0.85], keep: []}); if (px.difference(await photo, one).box.top < 120) throw new Error('The words do not lie where at says.'); say('They do.')", stops: /at is 'top'|do not lie where/u },
  { at: 'print', says: '`fills` in place of `size`', needs: `photo.print('green.png', ${CORNERS}, {on: 'flat', fills: 0.5})`, stops: /not fills/u },
  { at: 'move', says: '`.flip()` mirrored; shadows go along', needs: `${whole}.flip()`, stops: /mirrors the whole photo/u },
  { at: 'match', says: '`tint` in place of `color`', needs: `${whole}.match('green.png', {tint: 0.5})`, stops: /not tint/u },
  { at: 'together', says: '`const page = newFile([2000, 1600])`', needs: 'const page = newFile([200, 160]); page.add(await photo, {left: 0, top: 0}); open(page.draw())', stops: /width must be a number/u },
  { at: 'together', says: '`page.add(picture, {at, fills, shadow, opacity}); open(page)`', needs: 'const page = newFile({width: 200, height: 160}); page.add(await photo, {at: [0.5, 0.5], fills: 0.5, shadow: 0.5, opacity: 0.5}); open(page)', stops: /a picture is wanted/u },
  { at: 'layered file, a list', says: "`layers('sheet.psd').all.forEach(…)` without `await`", needs: "layers('a.psd').all.forEach((layer) => open(layer).save(layer.name + '.png'))", stops: /await layers/u },
  { at: 'set', says: "another set's usual goes in whole: `photos.slice(-6).same(await photos.slice(0, -6).usual)`", needs: 'photos.slice(-1).same(await photos.slice(0, -1).usual)', stops: /not for some of them/u, isSet: true },
  { at: 'set', says: "`photos.odd('light')`", needs: "await photos.odd('light')", stops: /odd looks at/u },
  { at: 'Lines and your own code', says: '- The five main colors as squares under the photo, and `columns` of `together`', stops: /a whole photo with its ground|reading 'colors'/u, needs: [
    'const colors = (await photo.facts).colors.slice(0, 5).map((one) => one.color);',
    "const strip = together(colors.map((color) => px.canvas(300, 300, color)), {labels: colors, ground: '#ffffff'});",
    "together([photo, strip], {columns: 1}).say('Below the photo are its five main colors: ' + colors.join(', ') + '.')",
  ].join('\n') },
];
