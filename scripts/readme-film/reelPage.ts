// Draws every picture of a clip. It runs in a page that reel.ts opens, as one function that gets everything it needs in
// `score`: it may use nothing from outside itself.
import type { Caption, Enter, Scene } from './cut';

export interface Score {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  /** Which pictures to draw: `count` of them from number `first` on, every `step`th. */
  readonly first: number;
  readonly count: number;
  readonly step: number;
  /** Only the contact sheet is wanted. */
  readonly sheetOnly: boolean;
  /** The app's page in CSS pixels. */
  readonly page: { readonly width: number; readonly height: number };
  readonly scenes: readonly (Omit<Scene, 'pictures'> & { readonly pictures: readonly { readonly at: number; readonly file: number }[] })[];
  readonly captions: readonly Caption[];
  /** SVG markup by the name a caption gives. */
  readonly icons: Readonly<Record<string, string>>;
  readonly enterSeconds: Readonly<Record<Enter, number>>;
  /** The app as a window on a soft backdrop. */
  readonly backdrop: boolean;
  /** The windows stand side by side on one desk and the camera moves over it; else the window stands still and the view changes in it. */
  readonly travels: boolean;
  /** Raw pixels with clear round corners for a .webp; else JPEG. */
  readonly raw: boolean;
  readonly sheet: { readonly count: number; readonly columns: number };
}

/** What reel.ts gives the page. Pictures go both ways as base64. */
interface Line {
  readonly readPicture: (file: number) => Promise<string>;
  /** Picture `number` of the clip, or the contact sheet when it is null. */
  readonly givePicture: (number: number | null, data: string) => Promise<void>;
}

export async function drawPictures(score: Score): Promise<void> {
  const { width: W, height: H, fps, first, count, step, page, scenes, captions, travels } = score;
  const { readPicture, givePicture } = globalThis as unknown as Line;
  // The type library does not know these yet.
  const fromBase64 = (text: string): Uint8Array<ArrayBuffer> => (Uint8Array as unknown as { fromBase64: (text: string) => Uint8Array<ArrayBuffer> }).fromBase64(text);
  const toBase64 = (bytes: ArrayBuffer): string => (new Uint8Array(bytes) as unknown as { toBase64: () => string }).toBase64();
  const k = W / 1280; // one unit of type and line, so that a clip looks the same at every size
  const MELT = 0.1;
  const GLIDE = 0.85;
  /** From one window's left edge to the next one's, in page points: neighbours stay out of sight. */
  const DESK = 1500;
  const RADIUS = score.backdrop ? 15 : 14;
  /** Where the frame stands on the opening's picture when it unfolds, in shares of that picture, and the lake's width in it. */
  const UNFOLD = { x: 190 / 1280, y: 120 / 800, width: 900 / 1280, height: 560 / 800, photo: { x: 190 / 1280, y: 100 / 800, width: 1000 / 1280 } };
  /** Where the app shows a 3:2 photo that fits, in page points. */
  const PHOTO = { x: 108, y: 168.4, width: 824 };

  type Context = OffscreenCanvasRenderingContext2D;
  interface Camera { readonly x: number; readonly y: number; readonly width: number }
  interface Box { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly radius: number }
  /** What is seen of a scene, and where the whole of its picture lies; in pixels of the clip. */
  interface Place { readonly seen: Box; readonly picture: { readonly x: number; readonly y: number; readonly width: number } }
  type Part = (typeof scenes)[number];

  const clamp = (value: number): number => Math.min(1, Math.max(0, value));
  const lerp = (a: number, b: number, u: number): number => a + (b - a) * u;
  const ease = (u: number): number => { const v = clamp(u); return v * v * v * (v * (v * 6 - 15) + 10); };
  const leap = (u: number): number => { const v = clamp(u) - 1; return 1 + 2.4 * v * v * v + 1.4 * v * v; };
  const lastAt = <T>(list: readonly T[], at: (entry: T) => number, t: number): number => { let index = -1; while (index + 1 < list.length && at(list[index + 1]!) <= t + 1e-4) index += 1; return index; };

  // The camera, in page points.

  const inset = score.backdrop ? Math.round(W * 0.045) : 0;
  const rest: Camera = { x: page.width / 2, y: page.height / 2, width: (page.width * W) / (W - 2 * inset) };
  const windowAtRest: Box = { x: inset, y: (H - ((W - 2 * inset) * page.height) / page.width) / 2, width: W - 2 * inset, height: ((W - 2 * inset) * page.height) / page.width, radius: (RADIUS * (W - 2 * inset)) / page.width };
  /** A view fills the picture when the camera travels, else the window. */
  const aim = (view: Part['shots'][number]['view']): Camera => {
    if (travels) return view === null ? rest : { x: view.x + view.width / 2, y: view.y + (view.width * H) / W / 2, width: view.width };
    const width = Math.min(view?.width ?? page.width, page.width);
    const height = (width * page.height) / page.width;
    const x = Math.min(Math.max(view?.x ?? 0, 0), page.width - width);
    const y = Math.min(Math.max(view?.y ?? 0, 0), page.height - height);
    return { x: x + width / 2, y: y + height / 2, width };
  };
  const blend = (a: Camera, b: Camera, u: number): Camera => ({ x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), width: Math.exp(lerp(Math.log(a.width), Math.log(b.width), u)) });
  const look = (scene: Part, index: number, t: number): Camera => {
    const shot = scene.shots[index]!;
    const to = aim(shot.view);
    const u = index > 0 && shot.glide ? ease((t - shot.at) / GLIDE) : 1;
    return u >= 1 ? to : blend(look(scene, index - 1, t), to, u);
  };
  const cameraAt = (scene: Part, t: number): Camera => look(scene, Math.max(0, lastAt(scene.shots, (shot) => shot.at, t)), t);
  const placeOf = (scene: Part, camera: Camera): Place => {
    if (!travels) {
      const { x, y, width } = windowAtRest;
      const scale = width / camera.width;
      return { seen: windowAtRest, picture: { x: x - (camera.x - camera.width / 2) * scale, y: y - (camera.y - (camera.width * page.height) / page.width / 2) * scale, width: page.width * scale } };
    }
    const scale = W / camera.width;
    // The opening's picture is as large as all that the camera sees at rest.
    const own = scene.full ? { x: rest.x - rest.width / 2, y: rest.y - (rest.width * H) / W / 2, width: rest.width, height: (rest.width * H) / W, radius: 24 } : { x: 0, y: 0, ...page, radius: RADIUS };
    const x = (own.x - camera.x) * scale + W / 2;
    const y = (own.y - camera.y) * scale + H / 2;
    return { seen: { x, y, width: own.width * scale, height: own.height * scale, radius: own.radius * scale }, picture: { x, y, width: own.width * scale } };
  };

  // Pictures, loaded a little ahead.

  const loading = new Map<number, Promise<ImageBitmap>>();
  const load = (file: number): Promise<ImageBitmap> => {
    let bitmap = loading.get(file);
    if (!bitmap) {
      bitmap = readPicture(file).then((data) => createImageBitmap(new Blob([fromBase64(data)], { type: 'image/jpeg' }), { colorSpaceConversion: 'none' }));
      loading.set(file, bitmap);
    }
    return bitmap;
  };
  /** The scene that is on, and the one it comes in over. */
  const playing = (t: number): { readonly scene: Part; readonly index: number; readonly before: Part | null } => {
    const index = Math.max(0, lastAt(scenes, (scene) => scene.from, t));
    const scene = scenes[index]!;
    return { scene, index, before: index > 0 && t < scene.from + score.enterSeconds[scene.enter] ? scenes[index - 1]! : null };
  };
  /** The picture to show and, just after a skip, the one that melts away under it. */
  const shownAt = (scene: Part, t: number): { readonly file: number; readonly over: number | null; readonly melt: number } => {
    const index = Math.max(0, lastAt(scene.pictures, (picture) => picture.at, t));
    const skip = travels ? scene.skips[lastAt(scene.skips, (at) => at, t)] : undefined;
    if (skip === undefined || t >= skip + MELT) return { file: scene.pictures[index]!.file, over: null, melt: 1 };
    let old = index;
    while (old > 0 && scene.pictures[old]!.at >= skip - 1e-4) old -= 1;
    return { file: scene.pictures[index]!.file, over: scene.pictures[old]!.file, melt: ease((t - skip) / MELT) };
  };
  const needs = (n: number): number[] => {
    const t = n / fps;
    const { scene, before } = playing(t);
    return [scene, ...(before ? [before] : [])].flatMap((part) => { const { file, over } = shownAt(part, t); return over === null ? [file] : [file, over]; });
  };

  // The sharp scaler and the backdrop, on the graphics chip: drawImage would blur small type.

  const glass = new OffscreenCanvas(W, H);
  const gl = glass.getContext('webgl2', { antialias: false, alpha: true, premultipliedAlpha: true })!;
  const program = (source: string): { readonly use: () => void; readonly at: (name: string) => WebGLUniformLocation | null } => {
    const made = gl.createProgram();
    for (const [kind, text] of [[gl.VERTEX_SHADER, 'void main(){gl_Position=vec4(vec2((gl_VertexID<<1)&2,gl_VertexID&2)*2.-1.,0,1);}'], [gl.FRAGMENT_SHADER, `precision highp float;out vec4 color;uniform vec2 size;${source}`]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, `#version 300 es\n${text}`);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'A shader does not compile.');
      gl.attachShader(made, shader);
    }
    gl.linkProgram(made);
    return { use: () => { gl.useProgram(made); gl.uniform2f(gl.getUniformLocation(made, 'size'), W, H); }, at: (name) => gl.getUniformLocation(made, name) };
  };
  // Lanczos over two lobes, as wide as one pixel of the clip.
  const scaler = program(`uniform sampler2D picture;uniform vec3 lies;uniform float alpha;
    float lobe(float x){x=abs(x);if(x<1e-4)return 1.;if(x>=2.)return 0.;float p=3.14159265*x;return 2.*sin(p)*sin(p*.5)/(p*p);}
    void main(){
      vec2 whole=vec2(textureSize(picture,0));float scale=whole.x/lies.z;
      vec2 at=(vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)-lies.xy)*scale;
      if(any(lessThan(at,vec2(-scale)))||any(greaterThan(at,whole+scale))){color=vec4(0);return;}
      float wide=max(1.,scale);ivec2 first=ivec2(ceil(at-2.*wide-.5)),last=ivec2(floor(at+2.*wide-.5));
      vec3 sum=vec3(0);float all=0.;
      for(int y=first.y;y<=last.y;y++){float down=lobe((float(y)+.5-at.y)/wide);
        for(int x=first.x;x<=last.x;x++){float w=down*lobe((float(x)+.5-at.x)/wide);sum+=w*texelFetch(picture,clamp(ivec2(x,y),ivec2(0),ivec2(whole)-1),0).rgb;all+=w;}}
      color=vec4(clamp(sum/all,0.,1.),1.)*alpha;}`);
  // Graphite with a warm and a cool glow: the app's own colors. They wander as the camera travels; the grain keeps them free of steps.
  const desk = program(`uniform float along;
    float glow(vec2 p,vec2 at,vec2 r){float v=clamp(1.-length((p-at)/r)/.66,0.,1.);return v*v*(3.-2.*v);}
    void main(){
      vec2 p=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size;float way=.5-.5*cos(along*.42);
      vec3 c=vec3(19,20,24)/255.;
      c=mix(c,vec3(255,112,74)/255.,.46*glow(p,vec2(.06+.5*way,-.02),vec2(.95,.85)));
      c=mix(c,vec3(91,124,255)/255.,.36*glow(p,vec2(1.-.55*way,1.02),vec2(.9,.95)));
      c=mix(c,vec3(196,91,255)/255.,.22*glow(p,vec2(.94-.3*way,0.),vec2(.7,.75)));
      c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5)/170.;
      color=vec4(c,1.);}`);
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const textures = new Map<number, WebGLTexture>();
  const texture = async (file: number): Promise<WebGLTexture> => {
    let own = textures.get(file);
    if (own) return own;
    const bitmap = await load(file);
    own = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, own);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bitmap);
    for (const side of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, side, gl.NEAREST);
    textures.set(file, own);
    return own;
  };
  const wipe = (): void => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); };
  const drawDesk = (into: Context, along: number, alpha = 1): void => {
    wipe();
    desk.use();
    gl.uniform1f(desk.at('along'), along);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    into.globalAlpha = alpha;
    into.drawImage(glass, 0, 0);
    into.globalAlpha = 1;
  };

  const outline = (into: Context, { x, y, width, height, radius }: Box): void => { into.beginPath(); into.roundRect(x, y, width, height, radius); };
  const covers = ({ x, y, width, height, radius }: Box): boolean => { const r = radius * 0.3; return x <= -r && y <= -r && x + width >= W + r && y + height >= H + r; };
  /** One scene's picture in its place; `line` is the frame's own line while it unfolds. */
  const drawScene = (into: Context, scene: Part, shown: ReturnType<typeof shownAt>, own: ReadonlyMap<number, WebGLTexture>, { seen, picture }: Place, o: { readonly alpha?: number; readonly line?: number } = {}): void => {
    wipe();
    scaler.use();
    gl.uniform3f(scaler.at('lies'), picture.x, picture.y, picture.width);
    for (const [file, alpha] of [...(shown.over === null ? [] : [[shown.over, 1]] as const), [shown.file, shown.melt]] as const) {
      gl.bindTexture(gl.TEXTURE_2D, own.get(file)!);
      gl.uniform1f(scaler.at('alpha'), alpha);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    into.save();
    into.globalAlpha = o.alpha ?? 1;
    const size = seen.width / page.width;
    if (score.backdrop && !covers(seen)) {
      into.save();
      // Only round the window: under one that is still fading in, the shadow would darken the picture.
      outline(into, seen);
      into.rect(0, 0, W, H);
      into.clip('evenodd');
      into.shadowColor = 'rgba(0,0,0,.62)';
      into.shadowBlur = 64 * size;
      into.shadowOffsetY = 22 * size;
      into.fillStyle = '#1c1d1f';
      outline(into, seen);
      into.fill();
      into.restore();
    }
    into.save();
    if (seen.radius > 0) { outline(into, seen); into.clip(); }
    into.drawImage(glass, 0, 0);
    into.restore();
    if (score.backdrop && !scene.full) {
      const line = o.line ?? 0;
      into.strokeStyle = `rgba(255,255,255,${lerp(0.2, 1, line).toString()})`;
      into.lineWidth = lerp(1.1, 5, line) * k;
      outline(into, seen);
      into.stroke();
    }
    into.restore();
  };

  /** Everything but the caption. `t` says where the camera is; the pictures are those of `now`. */
  const drawAll = (into: Context, t: number, now: number, own: ReadonlyMap<number, WebGLTexture>): void => {
    const { scene, index, before } = playing(now);
    const u = before ? (t - scene.from) / score.enterSeconds[scene.enter] : 1;
    const camera = cameraAt(scene, t);
    if (!before) {
      if (score.backdrop) drawDesk(into, index); else into.clearRect(0, 0, W, H);
      drawScene(into, scene, shownAt(scene, now), own, placeOf(scene, camera));
      return;
    }
    const left = cameraAt(before, t);
    if (scene.enter === 'unfold') {
      const e = ease(u);
      const from = placeOf(before, left).seen;
      drawScene(into, before, shownAt(before, now), own, placeOf(before, left));
      drawDesk(into, lerp(index - 1, index, e), clamp(u * 1.7));
      // The lake lies in the app where it lay in the opening, then both come to rest.
      const scale = (from.width * UNFOLD.photo.width) / PHOTO.width;
      const start: Camera = { width: W / scale, x: PHOTO.x + (W / 2 - from.x - from.width * UNFOLD.photo.x) / scale, y: PHOTO.y + (H / 2 - from.y - from.height * UNFOLD.photo.y) / scale };
      const place = placeOf(scene, blend(start, camera, e));
      const frame: Box = { x: from.x + from.width * UNFOLD.x, y: from.y + from.height * UNFOLD.y, width: from.width * UNFOLD.width, height: from.height * UNFOLD.height, radius: 16 * k };
      const seen: Box = { x: lerp(frame.x, place.seen.x, e), y: lerp(frame.y, place.seen.y, e), width: lerp(frame.width, place.seen.width, e), height: lerp(frame.height, place.seen.height, e), radius: lerp(frame.radius, place.seen.radius, e) };
      drawScene(into, scene, shownAt(scene, now), own, { ...place, seen }, { alpha: clamp(u * 9), line: 1 - ease(u * 1.25) });
      return;
    }
    // Over the desk to the next window, a little higher on the way.
    const e = ease(u);
    const way = blend(left, { ...camera, x: camera.x + DESK }, e);
    const high = { ...way, width: way.width * (1 + 0.13 * Math.sin(Math.PI * e) ** 2) };
    drawDesk(into, lerp(index - 1, index, e));
    drawScene(into, before, shownAt(before, now), own, placeOf(before, high));
    drawScene(into, scene, shownAt(scene, now), own, placeOf(scene, { ...high, x: high.x - DESK }));
  };
  /** How far the picture moves from one frame to the next, in pixels. */
  const speedAt = (t: number): number => {
    const { scene, before } = playing(t);
    if (before && scene.enter === 'travel') { const v = (at: number) => ease((at - scene.from) / score.enterSeconds.travel); return (Math.abs(v(t + 0.5 / fps) - v(t - 0.5 / fps)) * DESK * W) / rest.width; }
    const [a, b] = [placeOf(scene, cameraAt(scene, t - 0.5 / fps)).picture, placeOf(scene, cameraAt(scene, t + 0.5 / fps)).picture];
    return Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y), Math.abs(b.x + b.width - a.x - a.width));
  };

  // Captions: a pill with the app's icon. While one follows the other the words change in it. Where cuts are hard, so are its.

  const FONT = `600 ${(26 * k).toString()}px -apple-system, "Helvetica Neue", Arial, sans-serif`;
  const icons = new Map<string, HTMLImageElement>();
  for (const [name, markup] of Object.entries(score.icons)) {
    const image = new Image();
    image.src = `data:image/svg+xml,${encodeURIComponent(markup.replaceAll('currentColor', '#ff9468').replace(/width="\d+" height="\d+"/, `width="${Math.round(27 * k).toString()}" height="${Math.round(27 * k).toString()}"`))}`;
    await image.decode();
    icons.set(name, image);
  }
  const drawWords = (into: Context, caption: Caption, left: number, middle: number): void => {
    let x = left;
    const icon = caption.icon === null ? undefined : icons.get(caption.icon);
    if (icon) { into.drawImage(icon, x, middle - 13.5 * k, 27 * k, 27 * k); x += 38 * k; }
    into.fillStyle = '#fff';
    into.fillText(caption.text, x, middle + 1 * k);
    if (caption.speed !== '') { x += into.measureText(caption.text).width + 12 * k; into.fillStyle = '#a9a9b0'; into.fillText(caption.speed, x, middle + 1 * k); }
  };
  const drawCaption = (into: Context, t: number): void => {
    const index = lastAt(captions, (caption) => caption.from, t);
    const caption = captions[index];
    if (!caption || t >= caption.to) return;
    into.save();
    into.font = FONT;
    into.letterSpacing = `${(-0.26 * k).toString()}px`;
    into.textBaseline = 'middle';
    const widthOf = (c: Caption): number => 48 * k + (c.icon === null ? 0 : 38 * k) + into.measureText(c.text).width + (c.speed === '' ? 0 : 12 * k + into.measureText(c.speed).width);
    const before = captions[index - 1];
    const next = captions[index + 1];
    const follows = travels && before !== undefined && caption.from - before.to < 0.05;
    const turn = follows ? ease((t - caption.from) / 0.34) : 1;
    const come = follows || !travels ? 1 : clamp((t - caption.from) / 0.42);
    const go = !travels || (next !== undefined && next.from - caption.to < 0.05) ? 1 : clamp((caption.to - t) / 0.18);
    const width = follows ? lerp(widthOf(before), widthOf(caption), turn) : widthOf(caption);
    const height = 56 * k;
    const middle = H - 74 * k + (1 - leap(come)) * 30 * k + (1 - go) * 8 * k;
    const pill: Box = { x: (W - width) / 2, y: middle - height / 2, width, height, radius: height / 2 };
    into.globalAlpha = clamp(come * 2.2) * go;
    into.save();
    into.shadowColor = 'rgba(0,0,0,.5)';
    into.shadowBlur = 26 * k;
    into.shadowOffsetY = 8 * k;
    into.fillStyle = 'rgba(16,17,20,.94)';
    outline(into, pill);
    into.fill();
    into.restore();
    into.strokeStyle = 'rgba(255,255,255,.18)';
    into.lineWidth = 1 * k;
    outline(into, pill);
    into.stroke();
    outline(into, pill);
    into.clip();
    const shift = follows && before.text !== caption.text ? 46 * k : 0;
    if (follows && turn < 1) { into.globalAlpha = (1 - turn) * go; drawWords(into, before, (W - widthOf(before)) / 2 + 24 * k, middle - shift * turn); }
    into.globalAlpha = clamp(come * 2.2) * turn * go;
    drawWords(into, caption, (W - widthOf(caption)) / 2 + 24 * k, middle + shift * (1 - turn));
    into.restore();
  };

  // One picture after another.

  const canvas = new OffscreenCanvas(W, H);
  const context = canvas.getContext('2d', { willReadFrequently: score.raw })!;
  const layer = new OffscreenCanvas(W, H);
  const under = layer.getContext('2d')!;
  // Many thin layers add up here, so it counts finer than a screen does.
  const exposure = new OffscreenCanvas(W, H);
  const film = exposure.getContext('2d', { colorType: 'float16' } as CanvasRenderingContext2DSettings)!;
  const cell = { width: 480, height: Math.round((480 * H) / W), gap: 6 };
  const rows = Math.ceil(score.sheet.count / score.sheet.columns);
  const sheet = new OffscreenCanvas(score.sheet.columns * (cell.width + cell.gap) - cell.gap, rows * (cell.height + cell.gap) - cell.gap);
  const board = sheet.getContext('2d')!;
  board.fillStyle = '#fff';
  board.fillRect(0, 0, sheet.width, sheet.height);
  board.imageSmoothingQuality = 'high';
  const sending = new Set<Promise<void>>();
  const AHEAD = 14;
  let moment = 0;
  for (let n = 0; n < count; n += 1) {
    const t = (first + n * step) / fps;
    const soon = Array.from({ length: Math.min(AHEAD, count - n) }, (_, ahead) => needs(first + (n + ahead) * step));
    soon.flat().forEach((file) => { void load(file); });
    const files = soon[0]!;
    const own = new Map<number, WebGLTexture>();
    for (const file of files) own.set(file, await texture(file));
    const blur = travels ? Math.min(28, Math.ceil(speedAt(t) / 4)) : 1;
    if (blur <= 1) drawAll(context, t, t, own);
    else {
      // A camera's shutter is open for half a frame: without that, fast moves stutter.
      for (let part = 0; part < blur; part += 1) {
        drawAll(under, t + ((part + 0.5) / blur - 0.5) * (0.5 / fps), t, own);
        film.globalAlpha = 1 / (part + 1);
        film.drawImage(layer, 0, 0);
      }
      context.drawImage(exposure, 0, 0);
    }
    drawCaption(context, t);
    if (score.raw && score.backdrop) {
      context.globalCompositeOperation = 'destination-in';
      outline(context, { x: 0, y: 0, width: W, height: H, radius: 16 * k });
      context.fill();
      context.globalCompositeOperation = 'source-over';
    }
    if (moment < score.sheet.count && n >= Math.floor(((moment + 0.5) * count) / score.sheet.count)) {
      const [x, y] = [(moment % score.sheet.columns) * (cell.width + cell.gap), Math.floor(moment / score.sheet.columns) * (cell.height + cell.gap)];
      board.drawImage(canvas, x, y, cell.width, cell.height);
      board.fillStyle = '#000b';
      board.fillRect(x, y, 58, 24);
      board.fillStyle = '#fff';
      board.font = '600 15px -apple-system, Arial, sans-serif';
      board.fillText(`${t.toFixed(1)} s`, x + 8, y + 17);
      moment += 1;
    }
    // The canvas is copied at the call, so the next picture is drawn while this one is still being packed.
    if (score.sheetOnly) continue;
    const packed = score.raw ? Promise.resolve(context.getImageData(0, 0, W, H).data.buffer) : canvas.convertToBlob({ type: 'image/jpeg', quality: 0.98 }).then((file) => file.arrayBuffer());
    const sent = packed.then((bytes) => givePicture(n, toBase64(bytes))).then(() => { sending.delete(sent); });
    sending.add(sent);
    if (sending.size >= 12) await Promise.race(sending);
    const kept = new Set(soon.flat());
    for (const [file, made] of textures) if (!kept.has(file)) { gl.deleteTexture(made); textures.delete(file); }
    for (const [file, bitmap] of loading) if (!kept.has(file)) { loading.delete(file); void bitmap.then((done) => { done.close(); }); }
  }
  await Promise.all(sending);
  await givePicture(null, toBase64(await (await sheet.convertToBlob({ type: 'image/jpeg', quality: 0.86 })).arrayBuffer()));
}
