/** Original evergreen grocery artwork; the operator supplies their licensed local font. */
import path from 'node:path';
import { LIMITS } from './core.mjs';
import { readBounded, safeDirectory, publish, publishJson, encodePng } from './files.mjs';
import { inspectFont } from './font.mjs';
import { createRenderer, composeField } from './render.mjs';

export async function example(fontFile, out) {
  const fontBytes = await readBounded(fontFile, LIMITS.fontBytes); const font = inspectFont(fontBytes);
  const width = 1200, height = 800, pixels = Buffer.alloc(width * height * 4);
  const color = hex => [1,3,5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const fill = (x0, y0, w, h, hex) => {
    const rgb = color(hex);
    for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const p = (y * width + x) * 4; for (let c = 0; c < 3; c++) pixels[p + c] = rgb[c]; pixels[p + 3] = 255; }
  };
  const ellipse = (cx, cy, rx, ry, hex) => {
    const rgb = color(hex);
    for (let y = Math.max(0, Math.floor(cy - ry - 1)); y <= Math.min(height - 1, Math.ceil(cy + ry + 1)); y++) for (let x = Math.max(0, Math.floor(cx - rx - 1)); x <= Math.min(width - 1, Math.ceil(cx + rx + 1)); x++) {
      const d = Math.sqrt(((x + 0.5 - cx) / rx) ** 2 + ((y + 0.5 - cy) / ry) ** 2), a = Math.max(0, Math.min(1, (1 - d) * Math.min(rx, ry) + 0.5));
      const p = (y * width + x) * 4; for (let c = 0; c < 3; c++) pixels[p + c] = Math.round(rgb[c] * a + pixels[p + c] * (1 - a));
    }
  };
  fill(0, 0, width, height, '#f4f0e5'); fill(0, 0, width, 142, '#123e32'); fill(0, 644, width, 156, '#e3dfcf');
  fill(72, 181, 58, 4, '#c36938'); fill(72, 608, 700, 2, '#c4c9b9');
  ellipse(1012, 389, 151, 212, '#e5bc73'); ellipse(1000, 444, 101, 107, '#c95c35'); ellipse(1039, 425, 67, 86, '#de7646');
  ellipse(998, 333, 48, 17, '#38664c'); ellipse(1038, 311, 18, 39, '#678b50');
  ellipse(935, 519, 60, 26, '#224f3d'); ellipse(1010, 552, 80, 21, '#224f3d');
  ellipse(86, 68, 14, 24, '#d7cfa9'); ellipse(109, 62, 17, 12, '#8ba77b');
  const renderer = await createRenderer(fontBytes);
  try {
    const labels = [
      ['EVERGREEN', { x:148,y:34,width:600,height:53,fontSize:30,color:'#f4f0e5',padding:4 }],
      ['DAILY MARKET', { x:148,y:84,width:600,height:38,fontSize:16,color:'#d1d9c9',padding:4 }],
      ['GOOD FOOD. CLOSE TO HOME.', { x:72,y:677,width:700,height:48,fontSize:23,color:'#123e32',padding:4 }],
      ['Fresh picks for your neighbourhood', { x:72,y:725,width:750,height:42,fontSize:20,color:'#465b4c',padding:4 }],
    ];
    for (const [text, slot] of labels) { font.coverage(text); const { mask, proof } = await renderer.field(text, slot); composeField(pixels, width, height, slot, mask, proof); }
  } finally { await renderer.close(); }
  const template = { version:1,name:'Evergreen Market — local offer card',width,height,background:'background.png',font:'font.ttf',slots:[
    { field:'store',x:72,y:210,width:700,height:76,padding:8,fontSize:40,color:'#123e32' },
    { field:'offer',x:72,y:304,width:700,height:82,padding:8,fontSize:44,color:'#465b4c' },
    { field:'price',x:72,y:414,width:700,height:170,padding:8,fontSize:112,color:'#123e32' },
  ],prohibited:[{x:0,y:0,width:1200,height:142},{x:840,y:150,width:360,height:470},{x:0,y:644,width:1200,height:156}] };
  const dir = await safeDirectory(out, true);
  await publish(dir, 'background.png', encodePng(width, height, pixels)); await publish(dir, 'font.ttf', fontBytes); await publishJson(dir, 'template.json', template);
  await publish(dir, 'rows.csv', Buffer.from('id,store,offer,price\r\n001,Marché du Canal,"Fresh finds, every day",$12.50\r\n002,Café Central,"Weekend special — save 20%","€08,90"\r\n003,Northside Market,"Local favourites",£9.95\r\n'));
  return { directory: dir, template: path.join(dir, 'template.json'), csv: path.join(dir, 'rows.csv'), note:'Original sample artwork. Review and prepare before approving; font remains locally supplied.' };
}
