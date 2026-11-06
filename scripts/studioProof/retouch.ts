import { REVIEWER_SCRIPT, REVIEWER_CSS } from './reviewer';
import { RETOUCH_COPY } from './retouchCopy';

// Keep the published reviewer source unchanged; only schema 3 uses these hooks.
export const RETOUCH_CSS = REVIEWER_CSS + `
#retouch-viewport{max-width:100%;max-height:65vh;overflow:auto}#retouch-viewport.native #zoom-image{max-width:none;max-height:none;width:auto;height:auto}#retouch-area{position:relative;display:block;line-height:0;touch-action:pan-x pan-y;width:fit-content;margin:12px auto}#retouch-area.marking{touch-action:none}#retouch-area img{margin:0;width:auto;height:auto;max-width:100%;max-height:60vh;object-fit:fill}#retouch-overlay{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}#retouch-controls{line-height:1.5;max-width:960px}#retouch-controls label{display:block;margin:6px 0}#retouch-controls input{width:8em;max-width:100%;background:#161618;color:#ececf0;border:1px solid #80818c;padding:6px}#retouch-controls button{margin:4px}#retouch-controls textarea{min-height:64px}#retouch-message{min-height:1.5em}
`;
const EXTRA = String.raw`
let activeItem = null;
let pending = null;
const area = document.createElement('div'); area.id = 'retouch-area';
const viewport = document.createElement('div'); viewport.id='retouch-viewport'; zoomImage.before(viewport); viewport.append(area); area.append(zoomImage);
const markToggle = text('button',rc.mark); markToggle.type='button'; viewport.before(markToggle); markToggle.addEventListener('click',()=>{const marking=area.classList.toggle('marking'); markToggle.textContent=marking?rc.pan:rc.mark;});
const zoomToggle = text('button',rc.native); zoomToggle.type='button'; viewport.before(zoomToggle); zoomToggle.addEventListener('click',()=>{const native=viewport.classList.toggle('native'); zoomToggle.textContent=native?rc.fit:rc.native; paintRegions(false);});
const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.id = 'retouch-overlay'; area.append(svg);
const controls = document.createElement('section'); controls.id = 'retouch-controls';
controls.innerHTML = rc.instructions;
viewport.after(controls);
const message = controls.querySelector('#retouch-message');
const list = controls.querySelector('#region-list');
const draftInstruction = controls.querySelector('#region-instruction');
draftInstruction.addEventListener('input', changed);
function discardDraft() { if ((pending || draftInstruction.value) && !window.confirm(rc.discardDraft)) return false; pending=null; draftInstruction.value=''; return true; }
function regionBounds(item) { return item.bounds.map(x => Math.floor(x * 1000)); }
function validRegion(r, item) {
  const b = regionBounds(item);
  return typeof r.id === 'string' && /^[a-f0-9]{32}$/.test(r.id) && [r.left,r.top,r.right,r.bottom].every(Number.isSafeInteger) && r.left >= 0 && r.top >= 0 && r.right <= item.width*1000 && r.bottom <= item.height*1000 && r.right > b[0] && r.bottom > b[1] && r.left < item.bounds[2]*1000 && r.top < item.bounds[3]*1000 && r.left < r.right && r.top < r.bottom && typeof r.instruction === 'string' && !!r.instruction.trim() && r.instruction.length <= 500 && new TextEncoder().encode(r.instruction).length <= 2000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(r.instruction);
}
function validRegions(row, item) {
  if (!Array.isArray(row.regions) || row.regions.length > 4 || (row.decision !== 'revise' && row.regions.length)) return false;
  const ids = new Set();
  for (const r of row.regions) { keys(r, ['id','left','top','right','bottom','instruction']); if (!validRegion(r,item) || ids.has(r.id)) return false; ids.add(r.id); }
  return true;
}
function paintRegions(rebuild = true) {
  if (!activeItem) return;
  const row = records.get(activeItem.id); const item = activeItem;
  svg.setAttribute('viewBox', '0 0 ' + item.width + ' ' + item.height);
  svg.replaceChildren(); if (rebuild) list.replaceChildren();
  row.regions.forEach((r, index) => {
    const rect = document.createElementNS('http://www.w3.org/2000/svg','rect');
    for (const [k,v] of Object.entries({x:r.left/1000,y:r.top/1000,width:(r.right-r.left)/1000,height:(r.bottom-r.top)/1000})) rect.setAttribute(k,String(v));
    rect.setAttribute('fill','rgba(0,0,0,.1)'); rect.setAttribute('stroke','#ff3434'); rect.setAttribute('stroke-width',String(Math.max(item.width,item.height)/250)); svg.append(rect);
    const number = document.createElementNS('http://www.w3.org/2000/svg','text'); const fontSize=16*item.width/(zoomImage.getBoundingClientRect().width || item.width); number.setAttribute('font-size',String(fontSize)); number.setAttribute('x',String(Math.min(item.width-fontSize,r.left/1000))); number.setAttribute('y',String(Math.min(item.height,Math.max(fontSize,r.top/1000)))); number.setAttribute('fill','red'); number.setAttribute('stroke','white'); number.setAttribute('paint-order','stroke'); number.setAttribute('stroke-width','3'); number.textContent=String(index+1); svg.append(number);
    if (!rebuild) return;
    const field = document.createElement('fieldset'); field.style.display='block';
    const heading = text('h3',rc.region + (index + 1)); field.append(heading);
    for (const key of ['left','top','right','bottom']) {
      const label = text('label', key[0].toUpperCase()+key.slice(1)+rc.previewPixels);
      const input = document.createElement('input'); input.type='number'; input.step='0.001'; input.value=String(r[key]/1000); input.setAttribute('aria-label',key+rc.regionField+(index+1));
      input.addEventListener('change',()=>{ const n=Number(input.value)*1000; if (input.value === '' || !Number.isFinite(n)) { input.value=String(r[key]/1000); message.textContent=rc.invalidBounds; return; } const next={...r,[key]:Math.round(n)}; if (!validRegion(next,item)) { message.textContent=rc.invalidBounds; input.value=String(r[key]/1000); return; } Object.assign(r,next); input.value=String(r[key]/1000); changed(); paintRegions(false); });
      label.append(input); field.append(label);
    }
    const label=text('label',rc.regionInstruction+(index+1)); const note=document.createElement('textarea'); note.maxLength=500; note.value=r.instruction; label.append(note); field.append(label);
    note.addEventListener('change',()=>{const next={...r,instruction:note.value}; if (!validRegion(next,item)) {message.textContent=rc.invalidInstruction; note.value=r.instruction; return;} r.instruction=note.value; changed();});
    const remove=text('button',rc.remove+(index+1)); remove.type='button'; remove.addEventListener('click',()=>{row.regions.splice(index,1);changed();paintRegions();controls.querySelector('#region-add').focus();}); field.append(remove); list.append(field);
  });
  if (pending) { const r=document.createElementNS('http://www.w3.org/2000/svg','rect'); for (const [k,v] of Object.entries({x:pending[0]/1000,y:pending[1]/1000,width:(pending[2]-pending[0])/1000,height:(pending[3]-pending[1])/1000})) r.setAttribute(k,String(v)); r.setAttribute('fill','rgba(255,0,0,.12)'); r.setAttribute('stroke','red'); r.setAttribute('stroke-width','3'); r.setAttribute('stroke-dasharray','8 5'); svg.append(r); }
  controls.querySelector('#region-add').disabled = row.decision !== 'revise' || row.regions.length >= 4;
}
function addRegion(box) {
  if (!activeItem) return; const row=records.get(activeItem.id), b=regionBounds(activeItem);
  if (row.decision !== 'revise' || row.regions.length >= 4 || [...records.values()].reduce((n,r)=>n+r.regions.length,0)>=128) {message.textContent=rc.limit; return;}
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)), n=>n.toString(16).padStart(2,'0')).join('');
  const instruction=controls.querySelector('#region-instruction').value;
  const r={id,left:box?.[0] ?? b[0],top:box?.[1] ?? b[1],right:box?.[2] ?? b[2],bottom:box?.[3] ?? b[3],instruction};
  if (!validRegion(r,activeItem)) {message.textContent=rc.invalidDraw; return;}
  row.regions.push(r);pending=null;controls.querySelector('#region-instruction').value='';changed();paintRegions();message.textContent=rc.added;
}
controls.querySelector('#region-add').addEventListener('click',()=>addRegion(pending));
let start = null;
function point(e) { const box=zoomImage.getBoundingClientRect(); return [Math.max(0,Math.min(activeItem.width*1000,Math.round((e.clientX-box.left)/box.width*activeItem.width*1000))),Math.max(0,Math.min(activeItem.height*1000,Math.round((e.clientY-box.top)/box.height*activeItem.height*1000)))]; }
area.addEventListener('pointerdown',e=>{if (!area.classList.contains('marking') || !activeItem || records.get(activeItem.id).decision !== 'revise') return; start=point(e); area.setPointerCapture(e.pointerId);});
zoomImage.draggable=false;
window.addEventListener('resize',()=>paintRegions(false));
area.addEventListener('pointermove',e=>{if (!start) return; paintRegions(false); const end=point(e); const rect=document.createElementNS('http://www.w3.org/2000/svg','rect'); for (const [k,v] of Object.entries({x:Math.min(start[0],end[0])/1000,y:Math.min(start[1],end[1])/1000,width:Math.abs(start[0]-end[0])/1000,height:Math.abs(start[1]-end[1])/1000})) rect.setAttribute(k,String(v)); rect.setAttribute('fill','rgba(255,0,0,.15)');rect.setAttribute('stroke','red');rect.setAttribute('stroke-width','3');svg.append(rect);});
area.addEventListener('pointercancel',()=>{start=null;paintRegions(false);});
area.addEventListener('pointerup',e=>{if (!start) return; const end=point(e), box=[Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.max(start[0],end[0]),Math.max(start[1],end[1])]; start=null; if (!validRegion({id:'0'.repeat(32),left:box[0],top:box[1],right:box[2],bottom:box[3],instruction:'draft'},activeItem)) {paintRegions(false);message.textContent=rc.invalidDraw;return;} pending=box; changed(); paintRegions(false); message.textContent=rc.draft; controls.querySelector('#region-instruction').focus();});
`;
export function retouchScript(): string {
  const hooks = [
    "decision: 'undecided', note: '' }", 'dialog.showModal();',
    'records.get(item.id).decision = state;', 'schemaVersion: 1, kind:', 'value.schemaVersion !== 1',
    "keys(row, ['id', 'previewSha256', 'decision', 'note']);",
    'loaded.set(row.id, { id: row.id, previewSha256: row.previewSha256, decision: row.decision, note: row.note });',
    'return loaded;', 'progress(true);\nfor (const id',
    "document.getElementById('close-zoom').addEventListener('click', () => dialog.close());",
  ];
  if (hooks.some(hook => REVIEWER_SCRIPT.split(hook).length !== 2) || REVIEWER_SCRIPT.split('c.zoom').length !== 3) throw new Error('retouch-reviewer-hook-mismatch');
  const copy = JSON.stringify(RETOUCH_COPY).replace(/[<>&\u2028\u2029]/gu, char => '\\u' + char.charCodeAt(0).toString(16).padStart(4, '0'));
  return 'const rc = ' + copy + ';\n' + REVIEWER_SCRIPT
    .replaceAll('c.zoom', 'rc.zoom')
    .replace("decision: 'undecided', note: '' }", "decision: 'undecided', note: '', regions: [] }")
    .replace("document.getElementById('close-zoom').addEventListener('click', () => dialog.close());", "document.getElementById('close-zoom').addEventListener('click', () => { if (discardDraft()) dialog.close(); }); dialog.addEventListener('cancel', event => { if (!discardDraft()) event.preventDefault(); });")
    .replace('dialog.showModal();', `activeItem = item; area.classList.remove('marking'); markToggle.textContent=rc.mark; viewport.classList.remove('native'); zoomToggle.textContent=rc.native; message.textContent=rc.preview + item.width + ' × ' + item.height + rc.previewExplanation; paintRegions(); dialog.showModal(); paintRegions(false);`)
    .replace('records.get(item.id).decision = state;', `const row = records.get(item.id); if (state !== 'revise' && row.regions.length && !window.confirm(rc.discard)) { radio.checked = false; card.querySelector('input[value="' + row.decision + '"]').checked = true; return; } if (state !== 'revise') row.regions = []; row.decision = state;`)
    .replace('schemaVersion: 1, kind:', 'schemaVersion: 2, kind:')
    .replace('value.schemaVersion !== 1', 'value.schemaVersion !== 2')
    .replace("keys(row, ['id', 'previewSha256', 'decision', 'note']);", "keys(row, ['id', 'previewSha256', 'decision', 'note', 'regions']);")
    .replace('loaded.set(row.id, { id: row.id, previewSha256: row.previewSha256, decision: row.decision, note: row.note });', `const item = data.items.find(item => item.id === row.id); if (!validRegions(row, item)) throw new Error('regions'); loaded.set(row.id, { id: row.id, previewSha256: row.previewSha256, decision: row.decision, note: row.note, regions: row.regions });`)
    .replace('return loaded;', "if ([...loaded.values()].reduce((n,r)=>n+r.regions.length,0)>128) throw new Error('regions'); return loaded;")
    .replace('progress(true);\nfor (const id', EXTRA + '\nprogress(true);\nfor (const id');
}
