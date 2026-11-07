import { geometry, validMarks, type Box, type Point } from './geometry';
import type { Frame, Framing, Selection, Choice, Photo, Row } from './contract';
import type { View } from './presentation';
import type { COPY } from './copy';
const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const data: View = JSON.parse(el('data').textContent!);
const copy: typeof COPY = JSON.parse(el('copy').textContent!);
const select = el<HTMLSelectElement>('item'), photo = el<HTMLImageElement>('photo'), viewport = el('viewport'), area = el('area');
const svg = el('overlay'), controls = el('controls');
let index = 0, regionIndex = 0, targetIndex = 0, native = false, displayed: 'original' | 'actual' | 'center' = data.mode === 'prepare' ? 'original' : 'actual';
let drawMode: 'rect' | 'focus' = 'rect', start: Point | null = null, draft: Box | null = null, loaded = false;
let frames: Frame[] = data.photos.map(p => ({ id: p.id, sourceSha256: p.sha256, width: p.width, height: p.height,
  orientation: 1, regions: [], focus: null, margin: 0, grant: false, scope: '' }));
let choices: Choice[] = (data.rows ?? []).map(r => ({ id: r.id, sha256: r.sha256, decision: r.status === 'held' ? 'held' : 'undecided', fit: false, native: false, note: '' }));
const currentRow = (): Row | undefined => data.rows?.[index];
const currentPhoto = (): Photo => data.mode === 'prepare' ? data.photos[index]! : data.photos.find(p => p.id === currentRow()!.photo)!;
const currentFrame = (): Frame => data.mode === 'prepare' ? frames[index]! : data.framing!.photos.find(p => p.id === currentPhoto().id)!;
const dims = (w: number, h: number): string => `${w} × ${h} px`;
const message = (s: string): void => { el('message').textContent = s; };
const text = <K extends keyof HTMLElementTagNameMap>(tag: K, value: string): HTMLElementTagNameMap[K] => { const e = document.createElement(tag); e.textContent = value; return e; };
function button(label: string, id: string, action: () => void, parent: HTMLElement = controls): HTMLButtonElement {
  const b = text('button', label); b.id = id; b.type = 'button'; b.onclick = action; parent.append(b); return b;
}
function field(label: string, input: HTMLElement): void { const l = text('label', label + ' '); l.append(input); controls.append(l); }
function exact(v: unknown, keys: string[]): asserts v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.keys(v).sort().join('|') !== [...keys].sort().join('|')) throw Error('schema');
}
function changed(): void { currentFrame().grant = false; const grant = el<HTMLInputElement>('grant'); if (grant) grant.checked = false; message(copy.revoked); paint(); targets(); }
function invalidate(): void { message(copy.invalidDraw); }
function adjust(dx: number, dy: number): void {
  const f = currentFrame(), r = f.regions[regionIndex]; if (!r) return;
  const mode = el<HTMLSelectElement>('adjust').value, n = { ...r };
  if (mode === 'move') { n.left += dx; n.right += dx; n.top += dy; n.bottom += dy; }
  else if (mode === 'left' || mode === 'right') n[mode] += dx;
  else if (mode === 'top' || mode === 'bottom') n[mode] += dy;
  const next = f.regions.map((v, i) => i === regionIndex ? n : v);
  if (!validMarks(currentPhoto(), { ...f, regions: next }, true)) { invalidate(); return; }
  f.regions = next; changed();
}
function regionOptions(): void {
  const list = el<HTMLSelectElement>('regions'); if (!list) return;
  list.replaceChildren(); currentFrame().regions.forEach((_, i) => list.add(new Option(`${copy.region} ${i + 1}`, String(i))));
  regionIndex = Math.max(0, Math.min(regionIndex, currentFrame().regions.length - 1)); list.value = String(regionIndex);
  el<HTMLButtonElement>('add').disabled = currentFrame().regions.length >= 4 || !loaded;
}
function targets(): void {
  const host = el('targets'); if (!host || data.mode !== 'prepare') return; host.replaceChildren();
  const f = currentFrame(), p = currentPhoto();
  for (const t of data.targets) {
    const g = p.status === 'held' ? { status: 'held', reason: p.reason } : !f.grant ? { status: 'held', reason: copy.noGrant } : geometry(p, t, f);
    host.append(text('p', `${t.name} · ${dims(t.width, t.height)} · ${g.status === 'ready' ? copy.ready : copy.held + ': ' + ('reason' in g ? g.reason : '')}`));
  }
}
function buildControls(): void {
  controls.replaceChildren(); const p = currentPhoto(), f = currentFrame();
  controls.append(text('h2', p.name)); const size = text('p', dims(p.width, p.height)); size.id = 'sourceSize'; controls.append(size);
  if (p.status === 'held') { controls.append(text('p', copy.heldPhoto + ' ' + p.reason)); return; }
  if (data.mode === 'prepare') {
    const modes = document.createElement('div'); modes.className = 'toolbar'; controls.append(modes);
    button(copy.draw, 'draw', () => { drawMode = 'rect'; message(copy.keyboard); }, modes);
    button(copy.focus, 'focus', () => { drawMode = 'focus'; message('Tap the desired focal point on the photo.'); }, modes);
    button(copy.clearFocus, 'clearFocus', () => { f.focus = null; changed(); }, modes);
    const scope = document.createElement('textarea'); scope.id = 'scope'; scope.placeholder = copy.scopePlaceholder; scope.maxLength = 500; scope.value = f.scope;
    scope.oninput = () => { f.scope = scope.value; changed(); }; field(copy.scope, scope);
    const region = document.createElement('select'); region.id = 'regions'; region.setAttribute('aria-label', copy.region); region.onchange = () => { regionIndex = Number(region.value); paint(); };
    const tuning = document.createElement('details'); tuning.id = 'tuning'; tuning.open = window.innerWidth > 700; tuning.append(text('summary', copy.mode)); controls.append(tuning);
    const row = document.createElement('div'); row.className = 'toolbar'; tuning.append(row); row.append(region);
    button(copy.add, 'add', () => { if (f.regions.length >= 4) return; f.regions.push({ left: 0, top: 0, right: p.width, bottom: p.height }); regionIndex = f.regions.length - 1; changed(); regionOptions(); }, row);
    button(copy.remove, 'remove', () => { f.regions.splice(regionIndex, 1); changed(); regionOptions(); }, row);
    const position = text('p', ''); position.id = 'position'; tuning.append(position);
    const adjustMode = document.createElement('select'); adjustMode.id = 'adjust';
    for (const [key, label] of [['move', copy.move], ['left', copy.left], ['top', copy.top], ['right', copy.right], ['bottom', copy.bottom]]) adjustMode.add(new Option(label, key));
    const nudge = document.createElement('div'); nudge.id = 'nudge'; nudge.className = 'toolbar'; tuning.append(nudge); nudge.append(adjustMode);
    const step = document.createElement('select'); step.id = 'step'; step.setAttribute('aria-label', 'Native pixel step'); step.add(new Option('1 px', '1')); step.add(new Option('10 px', '10')); nudge.append(step);
    for (const [label, dx, dy] of [['←', -1, 0], ['↑', 0, -1], ['↓', 0, 1], ['→', 1, 0]] as const) button(label, 'nudge' + label, () => adjust(dx * Number(step.value), dy * Number(step.value)), nudge);
    const margin = document.createElement('input'); margin.id = 'margin'; margin.type = 'number'; margin.min = '0'; margin.max = '8192'; margin.step = '1'; margin.value = String(f.margin);
    margin.onchange = () => { const v = Number(margin.value); if (!margin.value || !Number.isInteger(v) || v < 0 || v > 8192) { margin.value = String(f.margin); invalidate(); return; } f.margin = v; changed(); }; field(copy.margin, margin);
    const grant = document.createElement('input'); grant.type = 'checkbox'; grant.id = 'grant'; grant.checked = f.grant;
    grant.onchange = () => { if (grant.checked && (!loaded || !f.scope.trim() || !validMarks(p, f))) { grant.checked = false; message(copy.missing); return; } f.grant = grant.checked; message(grant.checked ? copy.granted : copy.noGrant); targets(); }; field(copy.grant, grant);
    const target = document.createElement('select'); target.id = 'target'; target.setAttribute('aria-label', copy.target);
    data.targets.forEach((t, i) => target.add(new Option(`${t.name} · ${dims(t.width, t.height)}`, String(i)))); target.value = String(targetIndex); target.onchange = () => { targetIndex = Number(target.value); paint(); }; field(copy.target, target);
    const instructions = text('p', copy.keyboard); instructions.id = 'keyboard'; tuning.append(instructions);
    const status = document.createElement('div'); status.id = 'targets'; controls.append(status); regionOptions(); targets();
  } else {
    const r = currentRow()!, choice = choices[index]!;
    controls.append(text('p', `${r.target.name} · ${dims(r.target.width, r.target.height)} · ${r.status}`));
    controls.append(text('p', f.scope));
    if (r.status === 'held') { controls.append(text('p', r.reason!)); return; }
    controls.append(text('p', copy.fitNative));
    const note = document.createElement('textarea'); note.id = 'note'; note.placeholder = copy.note; note.maxLength = 500; note.value = choice.note; note.oninput = () => { choice.note = note.value; }; field(copy.reason, note);
    const row = document.createElement('div'); row.className = 'toolbar'; controls.append(row);
    button(copy.selected, 'selectOutput', () => { if (!loaded || !choice.fit || !choice.native) { message(copy.fitNative); return; } choice.decision = 'selected'; reviewStatus(); }, row);
    button(copy.rejected, 'rejectOutput', () => { if (!choice.note.trim()) { message(copy.incomplete); note.focus(); return; } choice.decision = 'rejected'; reviewStatus(); }, row);
    button(copy.undecided, 'undecide', () => { choice.decision = 'undecided'; reviewStatus(); }, row);
    const status = text('p', ''); status.id = 'reviewStatus'; controls.append(status); reviewStatus();
  }
}
function reviewStatus(): void {
  const choice = choices[index]!; if (el('reviewStatus')) el('reviewStatus').textContent = `${choice.decision} · Fit ${choice.fit ? '✓' : '—'} · Native ${choice.native ? '✓' : '—'}`;
  if (el('selectOutput')) el<HTMLButtonElement>('selectOutput').disabled = !loaded || !choice.fit || !choice.native;
}
function fitImage(): void {
  if (!loaded) return;
  const factor = native ? 1 : Math.min(1, (viewport.clientWidth - 4) / photo.naturalWidth, (viewport.clientHeight - 4) / photo.naturalHeight);
  photo.style.width = `${photo.naturalWidth * factor}px`; photo.style.height = `${photo.naturalHeight * factor}px`; photo.style.maxWidth = 'none';
  viewport.style.alignItems = native ? 'flex-start' : 'center'; viewport.style.justifyContent = native ? 'flex-start' : 'center';
  el('nativeState').textContent = native ? '1 image px = 1 CSS px · Scroll to inspect' : 'Whole image fitted to view';
  if (data.mode === 'review' && displayed === 'actual' && currentRow()!.status === 'ready') { if (native) choices[index]!.native = true; else choices[index]!.fit = true; reviewStatus(); }
  paint();
}
function paint(): void {
  svg.replaceChildren(); if (!loaded || displayed !== 'original') return;
  const p = currentPhoto(), f = currentFrame(); svg.setAttribute('viewBox', `0 0 ${p.width} ${p.height}`);
  const draw = (r: Box, stroke: string, dashed = false): void => {
    const n = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    for (const [key, val] of Object.entries({ x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top })) n.setAttribute(key, String(val));
    n.setAttribute('fill', 'none'); n.setAttribute('stroke', stroke); n.setAttribute('stroke-width', '2'); n.setAttribute('vector-effect', 'non-scaling-stroke'); if (dashed) n.setAttribute('stroke-dasharray', '6 4'); svg.append(n);
  };
  const result = data.mode === 'prepare' ? geometry(p, data.targets[targetIndex]!, f) : currentRow()!;
  if (result.status === 'ready' && result.centered && result.crop) { draw(result.centered, '#a6a6b0', true); draw(result.crop, '#34d399', true); }
  f.regions.forEach((r, i) => draw(r, i === regionIndex ? '#ffcf66' : '#7aa8ff'));
  if (draft) draw(draft, '#ffffff', true);
  if (f.focus) { const n = document.createElementNS('http://www.w3.org/2000/svg', 'circle'); n.setAttribute('cx', String(f.focus.x)); n.setAttribute('cy', String(f.focus.y)); n.setAttribute('r', String(5 * p.width / photo.clientWidth)); n.setAttribute('fill', '#ffcf66'); svg.append(n); }
  const r = f.regions[regionIndex]; if (el('position')) el('position').textContent = r ? `[${r.left}, ${r.top}) → [${r.right}, ${r.bottom}) native px` : 'No protection drawn';
}
function show(): void {
  loaded = false; select.value = String(index); start = null; draft = null; photo.removeAttribute('src'); svg.replaceChildren();
  const p = currentPhoto(), r = currentRow();
  if (data.mode === 'review' && r?.status === 'held') displayed = 'original';
  buildControls(); el('caption').textContent = `${p.name} · ${p.status === 'held' ? copy.held : dims(p.width, p.height)}${r ? ' · ' + r.target.name : ''}`;
  for (const id of ['original', 'actual', 'center']) el<HTMLButtonElement>(id).hidden = data.mode === 'prepare';
  el<HTMLButtonElement>('actual').disabled = r?.status !== 'ready'; el<HTMLButtonElement>('center').disabled = r?.status !== 'ready';
  area.style.touchAction = data.mode === 'review' ? 'pan-x pan-y' : 'none';
  if (displayed === 'original' && p.status === 'admitted') el('caption').textContent += ' · ' + copy.legend;
  if (r?.crop) el('caption').textContent += ' · ' + dims(r.crop.right - r.crop.left, r.crop.bottom - r.crop.top) + ' → ' + dims(r.target.width, r.target.height);
  const file = displayed === 'original' ? p.preview : displayed === 'center' ? `proof/${r!.id}-center.png` : r!.file;
  photo.alt = `${p.name} · ${displayed}`;
  photo.onload = () => {
    const expected = displayed === 'original' ? p : r!.target;
    if (photo.naturalWidth !== expected.width || photo.naturalHeight !== expected.height) { message(copy.invalid); return; }
    loaded = true; fitImage(); regionOptions();
  };
  photo.onerror = () => { loaded = false; message('Image could not be loaded. This view cannot be approved.'); };
  if (file) photo.src = file; else message(copy.heldPhoto);
}
const entries = data.mode === 'prepare' ? data.photos.map(p => p.name) : data.rows!.map(r => `${data.photos.find(p => p.id === r.photo)!.name} · ${r.target.name} · ${dims(r.target.width, r.target.height)} · ${r.status}`);
entries.forEach((name, i) => select.add(new Option(`${i + 1}/${entries.length} · ${name}`, String(i))));
function navigate(n: number): void { index = Math.max(0, Math.min(entries.length - 1, n)); regionIndex = 0; native = false; displayed = data.mode === 'prepare' ? 'original' : 'actual'; message(''); show(); }
select.onchange = () => navigate(Number(select.value)); el('previous').onclick = () => navigate(index - 1); el('next').onclick = () => navigate(index + 1);
el('fit').onclick = () => { native = false; fitImage(); }; el('native').onclick = () => { native = true; fitImage(); };
for (const [id, value] of [['original', 'original'], ['actual', 'actual'], ['center', 'center']] as const) el(id).onclick = () => { displayed = value; show(); };
function point(e: PointerEvent): Point {
  const r = photo.getBoundingClientRect(), p = currentPhoto();
  return { x: Math.max(0, Math.min(p.width, (e.clientX - r.left) / r.width * p.width)), y: Math.max(0, Math.min(p.height, (e.clientY - r.top) / r.height * p.height)) };
}
function drawBox(a: Point, b: Point): Box { return { left: Math.floor(Math.min(a.x, b.x)), top: Math.floor(Math.min(a.y, b.y)), right: Math.ceil(Math.max(a.x, b.x)), bottom: Math.ceil(Math.max(a.y, b.y)) }; }
area.onpointerdown = e => {
  if (data.mode !== 'prepare' || !loaded || e.button !== 0) return; const f = currentFrame();
  if (drawMode === 'focus') { const p = point(e); p.x = Math.min(currentPhoto().width - 0.001, Math.round(p.x * 1000) / 1000); p.y = Math.min(currentPhoto().height - 0.001, Math.round(p.y * 1000) / 1000); f.focus = p; changed(); return; }
  if (f.regions.length >= 4) { message('Remove a rectangle before adding another. Maximum four.'); return; }
  e.preventDefault(); area.focus(); start = point(e); area.setPointerCapture(e.pointerId);
};
area.onpointermove = e => { if (start) { draft = drawBox(start, point(e)); paint(); } };
area.onpointerup = e => { if (!start) return; const box = drawBox(start, point(e)), f = currentFrame(); start = null; draft = null;
  if (!validMarks(currentPhoto(), { ...f, regions: [...f.regions, box] }, true)) { invalidate(); paint(); return; }
  f.regions.push(box); regionIndex = f.regions.length - 1; changed(); regionOptions(); };
area.onpointercancel = () => { start = null; draft = null; paint(); };
area.onkeydown = e => {
  if (data.mode !== 'prepare' || !loaded) return; const d = e.shiftKey ? 10 : 1;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); adjust(e.key === 'ArrowLeft' ? -d : e.key === 'ArrowRight' ? d : 0, e.key === 'ArrowUp' ? -d : e.key === 'ArrowDown' ? d : 0); }
};
function returnValue(): Framing | Selection { return data.mode === 'prepare' ? { version: 1, kind: 'photo-crop-framing', job: data.binding, photos: frames }
  : { version: 1, kind: 'photo-crop-selection', render: data.binding, rows: choices }; }
function save(final: boolean): void {
  if (final && data.mode === 'review' && choices.some(c => c.decision === 'undecided' || (c.decision === 'selected' && (!c.fit || !c.native)) || (c.decision === 'rejected' && !c.note.trim()))) { message(copy.incomplete); return; }
  const blob = new Blob([JSON.stringify(returnValue(), null, 2) + '\n'], { type: 'application/json' }), url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = `${data.mode === 'prepare' ? 'framing' : 'selection'}${final ? '' : '-partial'}.json`; a.click(); URL.revokeObjectURL(url); message(copy.saved);
}
el('save').onclick = () => save(false); el('download').onclick = () => save(true);
el('load').onclick = () => el<HTMLInputElement>('loadFile').click();
el<HTMLInputElement>('loadFile').onchange = async () => {
  try {
    const file = el<HTMLInputElement>('loadFile').files?.[0]; if (!file || file.size > 4194304) throw Error('size');
    const value: unknown = JSON.parse(await file.text());
    if (data.mode === 'prepare') {
      exact(value, ['version', 'kind', 'job', 'photos']); if (value.version !== 1 || value.kind !== 'photo-crop-framing' || value.job !== data.binding || !Array.isArray(value.photos) || value.photos.length !== frames.length) throw Error('binding');
      const next = value.photos.map((v, i): Frame => {
        exact(v, ['id', 'sourceSha256', 'width', 'height', 'orientation', 'regions', 'focus', 'margin', 'grant', 'scope']); const p = data.photos[i]!;
        if (v.id !== p.id || v.sourceSha256 !== p.sha256 || v.width !== p.width || v.height !== p.height || v.orientation !== 1 || typeof v.grant !== 'boolean' || typeof v.scope !== 'string' || v.scope.length > 500 || !Array.isArray(v.regions)) throw Error('photo');
        for (const r of v.regions) exact(r, ['left', 'top', 'right', 'bottom']); if (v.focus !== null) exact(v.focus, ['x', 'y']);
        const f = v as unknown as Frame; if (!validMarks(p, f, true) || (f.grant && (p.status !== 'admitted' || !f.scope.trim() || !f.regions.length))) throw Error('marks'); return f;
      }); frames = next;
    } else {
      exact(value, ['version', 'kind', 'render', 'rows']); if (value.version !== 1 || value.kind !== 'photo-crop-selection' || value.render !== data.binding || !Array.isArray(value.rows) || value.rows.length !== choices.length) throw Error('binding');
      choices = value.rows.map((v, i): Choice => {
        exact(v, ['id', 'sha256', 'decision', 'fit', 'native', 'note']); const r = data.rows![i]!;
        if (v.id !== r.id || v.sha256 !== r.sha256 || typeof v.fit !== 'boolean' || typeof v.native !== 'boolean' || typeof v.note !== 'string' || v.note.length > 500 || (r.status === 'held' ? v.decision !== 'held' || v.fit || v.native : !['selected', 'rejected', 'undecided'].includes(String(v.decision))) || (v.decision === 'selected' && (!v.fit || !v.native)) || (v.decision === 'rejected' && !v.note.trim())) throw Error('choice'); return v as unknown as Choice;
      });
    }
    show(); message(copy.loaded);
  } catch { message(copy.invalid); }
  el<HTMLInputElement>('loadFile').value = '';
};
const contacts = el('contactList');
entries.forEach((name, i) => { const b = button(name, 'contact-' + i, () => { navigate(i); window.scrollTo(0, 0); }, contacts);
  const r = data.rows?.[i], p = data.mode === 'prepare' ? data.photos[i]! : data.photos.find(p => p.id === r!.photo)!;
  const file = data.mode === 'prepare' ? p.preview : r!.file; if (file) { const img = document.createElement('img'); img.loading = 'lazy'; img.src = file; img.alt = name; b.prepend(img); }
});
window.addEventListener('resize', fitImage); show();
