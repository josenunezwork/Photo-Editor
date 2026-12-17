// Runs one sequence on one build and checks the rules that are always true after every step.
/* global __laneCheck */
import { AskPage } from './askPage.mjs';
import { PRODUCT_BOXES } from './photos.mjs';
import { PLAIN_REQUESTS, geometryOf, keptAsDrafted, lookTwice, sameAfterSaving } from './askSequence.ts';

/** What Ask says when it will not do a request, and the answers that are right to refuse. */
const REFUSED = /can[’']t|cannot|could ?n[’']t|could not|weren[’']t applied|failed/iu;
const HONEST = /already|too small|nothing (?:to|left)|no room/iu;
/** Requests that leave a white background white: Ask keeps their looks to the product. Joined with "and" too. */
const KEEPS_WHITE = /^(?:(?:brighten|darken|sharpen) it|make it (?:warmer|cooler)|warmer|cooler|reduce noise|crop to (?:square|4:5)|crop tighter|rotate it 3 degrees|straighten it|a bit (?:more|less)|undo that)(?: and (?:(?:brighten|darken|sharpen) it|make it (?:warmer|cooler)|crop to (?:square|4:5)|rotate it 3 degrees))*$/u;

/** Returns `{ failures, ms }`. `shot` is where to save a picture of the first failure. */
export async function runSequence(browser, url, { photo, steps }, { shot, log } = {}) {
  const started = Date.now(), failures = [];
  let page, at = 0;
  /** `states[n]` is the photo with n History steps; `made[n]` names what made step n. Null where it was not seen. */
  let states = [], made = [], asked = '';
  /** The photo opened on pure white, and every request since keeps that white. */
  let white = false, keepsWhite = true;

  const fail = async (rule, about, detail) => {
    failures.push({ rule, about, detail, step: at });
    log?.(`   FAULT ${rule} (${about}): ${detail}`);
    if (shot && failures.length === 1) await page?.page.screenshot({ path: shot }).catch(() => undefined);
  };
  const same = (a, b) => a.pixels === b.pixels && a.masks === b.masks;
  const settle = async (step) => {
    if (!(await page.settle())) await fail('still busy', step.split(' ')[0], `"${(await page.look()).status || 'Stop'}" stayed on after "${step}"`);
    return page.look();
  };
  const differs = async (a, b) => { const d = await page.compare(a.id, b.id); return d.size ?? `up to ${d.most}/255, ${d.mean.toFixed(2)} on average${d.masks ? `, masks ${d.masks}/255` : ''} (masks ${a.masks || 'none'} and ${b.masks || 'none'})`; };

  /** After a step that may add History: remembers the photo at its depth. */
  const remember = async (look, by) => {
    const now = await page.shoot(), before = states.length - 1;
    states.length = Math.min(states.length, look.depth + (look.depth > before ? 0 : 1));
    while (states.length < look.depth) { states.push(null); made[states.length - 1] = by; }
    states[look.depth] = now;
    if (look.depth > before) made[look.depth] = by;
    return now;
  };
  /** After a step that must not touch the photo. */
  const untouched = async (look, depth, step) => {
    const now = await page.shoot(), was = states[depth];
    if (look.depth !== depth || (was && !same(now, was))) {
      await fail('changed without Keep', step, `History ${depth} to ${look.depth}; ${was ? await differs(was, now) : ''}`);
      await remember(look, step);
    }
  };
  /** One Undo (by -1) or Redo (by 1), by key, checked against the photo as it was at that step. */
  const walk = async (by) => {
    const from = (await page.look()).depth, to = from + by, name = by < 0 ? 'Undo' : 'Redo', step = made[by < 0 ? from : to] ?? '';
    await page.key(by < 0 ? 'Meta+z' : 'Meta+Shift+z');
    if (!(await page.wait((depth) => __laneCheck.look().depth === depth, to))) {
      await fail(`${name} is blocked`, step, `${name} of "${step}" did nothing: History stayed at ${(await page.look()).depth}, not ${to}`);
      return false;
    }
    return landed(to, name, step);
  };
  const landed = async (to, name, step) => {
    await settle(name);
    const was = states[to];
    let now = await page.shoot();
    if (was && !same(now, was)) { await page.settle(1_000, 3_000); now = await page.shoot(); }
    if (was && !same(now, was)) await fail(`${name} gives other pixels`, step, await differs(was, now));
    states[to] = now;
    return true;
  };

  const keep = async (step) => {
    const before = await page.look();
    if (!before.bar) return;
    if (!before.keepReady) {
      if (!/nothing to keep/iu.test(before.status)) { await fail('draft cannot be kept', asked, `Keep is off; the bar says "${before.status}"`); return; }
      // "Nothing to keep" is only true of a draft that looks like the photo.
      const shown = await page.shootDraft(), photo = states[before.depth];
      const d = shown !== null && photo ? await page.compare(shown, photo.id) : null;
      if (d && !keptAsDrafted(d)) await fail('draft cannot be kept', asked, `Keep says nothing changed; the draft is ${d.size ?? `${d.mean.toFixed(1)}/255 on average`} from the photo`);
      return;
    }
    const draft = await page.shootDraft(), racing = /at (\d+)$/u.exec(step), unkept = states[before.depth];
    if (draft !== null && unkept) { const d = await page.compare(draft, unkept.id); if (!d.size && d.most <= 1) await fail('Keep offers no change', asked, 'the draft is the photo, yet Keep is on'); }
    // A look on a photo with its own mask must leave what the mask hides hidden, in the draft and in the kept photo. A blur softens the edge, as on any cutout.
    const hides = !racing && !before.draft.some((operation) => operation.kind === 'gaussian-blur') && before.layers[0]?.startsWith('raster+mask') && geometryOf(before.draft) === '[]' && unkept;
    if (hides && draft !== null) { const most = await page.alpha(draft, unkept.id); if (most > 1) await fail('the mask no longer hides the same part', asked, `the draft is up to ${most}/255 more or less see-through`); }
    const opacity = racing ? await page.keepWhile(Number(racing[1])) : undefined;
    if (!racing && !(await page.press(/^Keep/u))) { await fail('draft cannot be kept', asked, 'Keep could not be pressed'); return; }
    const look = await settle(step), kept = !look.bar && look.depth > before.depth, was = states[before.depth];
    if (racing) {
      if (opacity !== null && !look.layers.some((layer) => layer.includes(`@${opacity}`))) await fail('change during Keep is lost', asked, `opacity ${opacity} was taken, then gone: ${look.layers.join(' ')}`);
      // Keep and the change were two steps: what was here before them is gone, and the photo between them was not seen.
      if (look.depth > before.depth + 1) states.length = before.depth + 1;
      await remember(look, step);
    } else if (kept) {
      const now = await remember(look, `Keep: ${asked}`);
      if (!look.kept) await fail('Keep landed but Ask says otherwise', asked, `"${look.reply}"`);
      if (look.depth !== before.depth + 1) await fail('Keep is not one step', asked, `History ${before.depth} to ${look.depth}`);
      if (draft !== null) {
        // The draft a person sees (inside the crop frame when Ask draws one) is the kept photo: framed the same, and alike.
        const d = await page.compare(draft, now.id);
        if (d.size) await fail('the draft is framed unlike the kept photo', asked, `the draft a person sees is ${d.size.replace(' and ', ', the kept photo ')}`);
        else if (!keptAsDrafted(d)) await fail('kept photo is not the draft', asked, `${d.mean.toFixed(1)}/255 on average`);
        // A look held by a mask lies where the draft showed it, through a crop or a turn too.
        if (!d.size && d.far > 0.01 && geometryOf(before.draft) !== '[]' && look.layers.some((layer) => layer.startsWith('adjustment+mask'))) {
          await fail('a masked look moves', asked, `${(d.far * 100).toFixed(1)}% of the kept photo is more than 32/255 from the draft`);
        }
      }
      if (white && keepsWhite) {
        for (const [shot, which] of [[draft, 'draft'], [now.id, 'kept photo']]) {
          const corner = shot === null ? null : await page.corners(shot);
          if (corner && corner.min < 250) await fail('white background changes', asked, `a corner of the ${which} is ${corner.rgb.join(',')}, not 255,255,255`);
        }
        // A look kept to a white product changes all of it: a mask that took some of its faces for background leaves them.
        const box = PRODUCT_BOXES[photo];
        if (box && unkept && geometryOf(before.draft) === '[]') {
          const share = await page.changed(unkept.id, now.id, box);
          if (share !== null && share > 0.03 && share < 0.95) await fail('a look changes part of the white product', asked, `${(share * 100).toFixed(0)}% of the product changed`);
        }
      }
      if (hides) { const most = await page.alpha(now.id, unkept.id); if (most > 1) await fail('the mask no longer hides the same part', asked, `the kept photo is up to ${most}/255 more or less see-through`); }
      if (lookTwice(look.layers) && !lookTwice(before.layers)) await fail('look applied twice', asked, look.layers.join(' '));
    } else {
      await fail('Keep refused a ready draft', asked, `"${look.status || look.reply}"`);
      await untouched(look, before.depth, `refused Keep: ${asked}`);
      if (was && look.depth !== before.depth) await remember(look, step);
    }
    const saved = await page.autosave();
    if (!saved.ok) await fail('autosave fails', `after ${kept ? '' : 'refused '}Keep: ${asked}`, `recovery copy not written for ${saved.failed?.join(', ') || 'this photo'}`);
  };

  const request = async (words) => {
    const before = await page.look();
    const sent = await page.send(words);
    if (sent === 'locked') { await fail('Ask is locked', '', 'it asks to continue from this photo, and that button is off'); return; }
    if (sent === 'ignored') { await fail('request is not taken', words, 'Ask never answered'); return; }
    const look = await settle(words);
    if (/^undo/u.test(words) && look.depth === before.depth - 1) { await landed(look.depth, 'Undo', made[before.depth]); return; }
    await untouched(look, before.depth, words);
    const refused = !look.bar || REFUSED.test(look.reply);
    if (look.bar && !refused) asked = words;
    // Ask rightly refuses a photo made see-through by hand, so that refusal says nothing about either build.
    const seeThrough = before.layers.some((layer) => layer.includes('@'));
    if (refused && !seeThrough && PLAIN_REQUESTS.includes(words) && !HONEST.test(look.reply)) await fail('request refused', words, `"${look.reply}"`);
  };

  const stored = async (step) => {
    const before = await page.look(), now = await page.shoot();
    if (step === 'Reload') {
      const saved = await page.autosave();
      if (!saved.ok) { await fail('autosave fails', 'before Reload', 'recovery copy not written'); return; }
      if (saved.saved === 0) return;
    }
    const found = step === 'Reload' ? await page.reload(now.id) : await page.reopen(now.id);
    if (!found) await fail(`${step} loses the photo`, '', step === 'Reload' ? 'no recovery copy was offered' : 'no project file was saved');
    else if (!sameAfterSaving(found)) await fail(`${step} gives another photo`, '', found.size ?? `up to ${found.most}/255, masks ${found.masks}/255`);
    if (step !== 'Reload') { await untouched(await page.look(), before.depth, step); return; }
    states = []; made = []; asked = '';
    await remember(await page.look(), step);
  };

  const run = async (step) => {
    const [verb, value] = step.split(' '), before = await page.look();
    const words = /^[^A-Z]/u.test(step) ? step : verb === 'Twice' || verb === 'Stop' ? step.slice(verb.length + 1) : null;
    if (words !== null ? !KEEPS_WHITE.test(words) : verb === 'Opacity' || verb === 'Mask') keepsWhite = false;
    if (/^[^A-Z]/u.test(step)) return request(step);
    // The same words again before the first answer.
    if (verb === 'Twice') { await page.send(step.slice(6)); return request(step.slice(6)); }
    if (verb === 'Keep') return keep(step);
    if (verb === 'Reload' || verb === 'Reopen') return stored(step);
    if (verb === 'Undo' || verb === 'Redo') {
      const by = verb === 'Undo' ? -1 : 1;
      if (!before.bar) return (by < 0 ? before.depth : before.redo) > 0 ? void await walk(by) : undefined;
      // With a draft up these keys may act on the draft or on History; either is fine if the photo matches its step.
      await page.key(by < 0 ? 'Meta+z' : 'Meta+Shift+z');
      const look = await settle(step);
      if (look.depth === before.depth + by) await landed(look.depth, verb, made[by < 0 ? before.depth : look.depth] ?? '');
      else await untouched(look, before.depth, `${verb} over a draft`);
      return undefined;
    }
    if (['Opacity', 'Rotate', 'Flip', 'Crop', 'Mask'].includes(verb)) {
      const [, what, amount] = /^(.*?)(?: (\d+))?$/u.exec(step);
      const why = await (step === 'Mask paint' ? page.paintMask() : page.edit(what, Number(amount)));
      if (why) await fail('the sequence is wrong', step, `"${step}" cannot be done: ${why}`);
      const look = await settle(step);
      await remember(look, verb);
      return undefined;
    }
    if (verb === 'Strength') {
      if (!(await page.strength(Number(value)))) return undefined;
      const look = await settle(step);
      if (look.bar && before.draft.length > 0 && geometryOf(look.draft) !== geometryOf(before.draft)) await fail('Strength moves the crop', asked, `${geometryOf(before.draft)} became ${geometryOf(look.draft)}`);
      return untouched(look, before.depth, verb);
    }
    if (verb === 'Discard') await page.press(/^Discard/u);
    if (verb === 'Escape') await page.key('Escape');
    if (verb === 'Stop') {
      await page.send(step.slice(5));
      await page.page.getByRole('button', { name: 'Stop', exact: true }).first().click({ timeout: 150 }).catch(() => undefined);
    }
    const look = await settle(step);
    if (verb === 'Discard' && before.bar && look.bar) await fail('Discard leaves the draft', asked, look.status);
    return untouched(look, before.depth, verb);
  };

  try {
    page = await AskPage.open(browser, url, { photoName: photo });
    states = [await page.shoot()];
    white = (await page.corners(states[0].id)).min >= 254;
    let heard = 0;
    const errors = async () => { for (const message of page.errors.slice(heard)) await fail('page error', message.replace(/\d+/gu, 'N'), message); heard = page.errors.length; };
    for (const step of steps) {
      at += 1;
      log?.(`   ${at}. ${step}`);
      await run(step);
      await errors();
      log?.(`      ${JSON.stringify(await page.look())}`);
    }
    // Rule 3: all the way back to the photo as it was opened, then all the way forward again.
    at += 1;
    if ((await page.look()).bar) { await page.press(/^Discard/u); await settle('Discard'); }
    while ((await page.look()).depth > 0 && await walk(-1));
    while ((await page.look()).redo > 0 && await walk(1));
    await errors();
  } catch (error) {
    await fail('the page stopped answering', steps[at - 1]?.split(' ')[0] ?? 'opening', String(error.message ?? error).split('\n')[0].slice(0, 200));
  } finally {
    await page?.close();
  }
  return { failures, ms: Date.now() - started };
}
