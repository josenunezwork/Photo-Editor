/**
 * The ready shapes' names and the words people search for them by. Small on purpose: Search Commands lists them at
 * start-up, while the drawings (`readyShapes.ts`) load with the Shape tool's menu. The drawing table is keyed by
 * `ReadyShapeKey`, so a shape added here without a drawing, or the other way round, fails to compile.
 */
export const READY_SHAPE_GROUPS = ['Hearts and stars', 'Bubbles', 'Arrows', 'Badges and tags', 'Signs', 'Frames'] as const;
export type ReadyShapeGroup = (typeof READY_SHAPE_GROUPS)[number];

export const READY_SHAPE_NAMES = {
  heart: ['Heart', 'Hearts and stars', 'heart love valentine'],
  star: ['Star', 'Hearts and stars', 'star five point rating'],
  sparkle: ['Sparkle', 'Hearts and stars', 'sparkle twinkle shine four point star'],
  'star-six': ['Six-point star', 'Hearts and stars', 'six point star hexagram'],
  speech: ['Speech bubble', 'Bubbles', 'speech bubble balloon callout talk comic'],
  'speech-round': ['Round speech bubble', 'Bubbles', 'round oval speech bubble balloon talk comic'],
  thought: ['Thought bubble', 'Bubbles', 'thought bubble think cloud comic'],
  shout: ['Shout bubble', 'Bubbles', 'shout bubble yell explosion comic'],
  arrow: ['Block arrow', 'Arrows', 'block arrow right straight thick'],
  'arrow-bent': ['Bent arrow', 'Arrows', 'bent arrow turn corner'],
  'arrow-curved': ['Curved arrow', 'Arrows', 'curved arrow curve arc'],
  'arrow-both': ['Two-way arrow', 'Arrows', 'two way double arrow both ends'],
  'arrow-circle': ['Circle arrow', 'Arrows', 'circle arrow round refresh repeat loop'],
  chevron: ['Chevron', 'Arrows', 'chevron next forward'],
  burst: ['Burst', 'Badges and tags', 'burst starburst sale explosion'],
  rosette: ['Rosette', 'Badges and tags', 'rosette seal badge medal award'],
  ribbon: ['Ribbon', 'Badges and tags', 'ribbon banner'],
  tag: ['Tag', 'Badges and tags', 'tag price label'],
  flag: ['Flag', 'Badges and tags', 'flag pennant'],
  check: ['Check mark', 'Signs', 'check mark tick yes done'],
  cross: ['Cross mark', 'Signs', 'cross mark x no wrong'],
  plus: ['Plus', 'Signs', 'plus add'],
  pin: ['Map pin', 'Signs', 'map pin location marker place'],
  moon: ['Moon', 'Signs', 'moon crescent night'],
  drop: ['Drop', 'Signs', 'drop water rain tear droplet'],
  cloud: ['Cloud', 'Signs', 'cloud weather'],
  sun: ['Sun', 'Signs', 'sun sunshine weather'],
  leaf: ['Leaf', 'Signs', 'leaf plant nature'],
  arch: ['Arch', 'Frames', 'arch frame window'],
  oval: ['Oval', 'Frames', 'oval frame portrait'],
  pill: ['Pill', 'Frames', 'pill capsule button frame'],
  ticket: ['Ticket', 'Frames', 'ticket coupon voucher frame'],
  film: ['Film frame', 'Frames', 'film frame strip negative'],
  stamp: ['Stamp', 'Frames', 'stamp postage frame'],
} as const satisfies Readonly<Record<string, readonly [name: string, group: ReadyShapeGroup, words: string]>>;

export type ReadyShapeKey = keyof typeof READY_SHAPE_NAMES;

export const READY_SHAPE_KEYS = Object.keys(READY_SHAPE_NAMES) as ReadyShapeKey[];
