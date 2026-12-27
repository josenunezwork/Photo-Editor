/**
 * Pure browser- and Node-safe scene building blocks shared by `removeScene.ts` and `moveScene.ts`:
 * product photo outlines/holes, deterministic PRNG, smoothstep ramp, and the framed wall sign cutout.
 */

export interface SceneThingSpec {
  readonly photo: string;
  readonly outline: readonly (readonly [number, number])[];
  readonly hole?: readonly (readonly [number, number])[];
  /** Pale product on pale backdrop: keep polygon directly without chroma culling. */
  readonly alone?: boolean;
}

/** Outlines traced by eye in native pixels of each product photo; `hole` is what shows through a handle or top strap. */
export const SCENE_THINGS = {
  mug: {
    photo: 'clay-mug',
    outline: [[301, 320], [335, 283], [380, 268], [440, 262], [510, 260], [580, 262], [640, 272], [690, 290], [716, 312], [723, 345], [745, 366], [790, 361], [830, 367], [860, 386], [882, 418], [890, 460], [884, 515], [865, 560], [830, 603], [780, 640], [740, 665], [715, 690], [697, 708], [690, 735], [665, 765], [620, 790], [560, 803], [500, 806], [440, 800], [390, 785], [350, 757], [326, 720], [315, 660], [308, 560], [303, 440]],
    hole: [[722, 450], [745, 422], [785, 411], [820, 417], [845, 440], [852, 475], [845, 520], [820, 560], [790, 590], [750, 612], [715, 625], [711, 600], [716, 540]],
  },
  shoe: {
    photo: 'coral-shoe',
    outline: [[658, 1118], [672, 1080], [740, 1020], [850, 952], [955, 885], [965, 835], [1030, 775], [1130, 640], [1165, 580], [1230, 490], [1285, 464], [1340, 480], [1380, 525], [1392, 570], [1450, 572], [1520, 510], [1545, 440], [1585, 424], [1630, 440], [1668, 495], [1710, 560], [1745, 640], [1770, 710], [1815, 740], [1843, 795], [1838, 850], [1790, 905], [1700, 950], [1580, 990], [1480, 1040], [1380, 1110], [1270, 1175], [1100, 1225], [930, 1245], [790, 1232], [700, 1190], [664, 1150]],
  },
  bag: {
    photo: 'navy-backpack',
    outline: [[752, 190], [765, 150], [795, 108], [840, 91], [872, 103], [889, 140], [890, 203], [945, 224], [985, 280], [1000, 370], [1030, 480], [1055, 620], [1060, 780], [1052, 825], [1003, 852], [1000, 888], [940, 925], [880, 943], [820, 938], [700, 912], [560, 882], [505, 855], [492, 810], [490, 540], [508, 510], [512, 400], [530, 300], [580, 240], [660, 210]],
    hole: [[790, 188], [805, 150], [835, 113], [862, 120], [874, 150], [862, 196], [820, 192]],
  },
  flask: {
    photo: 'steel-bottle',
    outline: [[398, 345], [430, 327], [512, 322], [590, 326], [626, 345], [626, 425], [611, 440], [611, 510], [645, 545], [664, 600], [661, 900], [656, 1200], [640, 1235], [590, 1258], [520, 1267], [440, 1258], [385, 1230], [370, 1195], [366, 900], [361, 600], [378, 548], [412, 512], [412, 440], [398, 425]],
  },
  vase: {
    photo: 'ribbed-vase',
    alone: true,
    outline: [[391, 345], [430, 326], [512, 321], [600, 326], [634, 345], [640, 440], [668, 550], [680, 680], [684, 900], [684, 1160], [670, 1235], [636, 1285], [580, 1307], [510, 1312], [440, 1306], [390, 1282], [355, 1230], [343, 1160], [343, 900], [345, 680], [360, 550], [386, 440]],
  },
  cup: {
    photo: 'cat-mug',
    outline: [[456, 780], [500, 735], [620, 700], [800, 690], [980, 690], [1160, 705], [1270, 735], [1325, 780], [1335, 850], [1390, 875], [1470, 885], [1570, 940], [1625, 1030], [1643, 1130], [1620, 1260], [1560, 1360], [1470, 1430], [1360, 1510], [1320, 1590], [1280, 1660], [1180, 1740], [1060, 1785], [920, 1794], [770, 1785], [620, 1740], [520, 1690], [480, 1610], [465, 1450], [460, 1100]],
    hole: [[1320, 1010], [1370, 985], [1450, 985], [1520, 1020], [1560, 1080], [1565, 1170], [1540, 1260], [1480, 1330], [1390, 1400], [1312, 1432], [1312, 1300], [1318, 1150]],
  },
} as const satisfies Record<string, SceneThingSpec>;

export type SceneThingName = keyof typeof SCENE_THINGS;

/** Always the same numbers for the same seed. */
export function randomFrom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (Math.imul(state ^ (state >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    const t = Math.imul(state ^ (state >>> 13), 0x297a2d39);
    return ((t ^ (t >>> 16)) >>> 0) / 4294967296;
  };
}

export const ramp = (v: number): number => {
  const t = Math.min(1, Math.max(0, v));
  return t * t * (3 - 2 * t);
};

/** Framed sign cutout in premultiplied linear RGBA (`grain` adds slight sensor grain when non-zero). */
export function makeSignCutout(grain = 0): { readonly width: number; readonly height: number; readonly data: Float32Array; readonly solid: number } {
  const width = 640, height = 420, data = new Float32Array(width * height * 4), rand = grain ? randomFrom(101) : null;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const rim = Math.min(x, y, width - 1 - x, height - 1 - y);
    const isLine = y > 96 && y < height - 96 && Math.floor((y - 96) / 38) % 2 === 0 && x > 82 && x < (y < 210 ? 558 : 420);
    const g = rand ? (rand() - 0.5) * grain : 0;
    const base = rim < 18 ? [0.025, 0.026, 0.03] : rim < 24 ? [0.16, 0.15, 0.14] : isLine ? [0.035, 0.036, 0.042] : [0.73, 0.71, 0.65];
    data.set([Math.max(0, base[0]! + g), Math.max(0, base[1]! + g), Math.max(0, base[2]! + g), 1], (y * width + x) * 4);
  }
  return { width, height, data, solid: 1 };
}
