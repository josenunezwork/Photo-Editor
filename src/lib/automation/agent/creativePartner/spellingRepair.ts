import { readEverydayAskWordsV1 } from './askEverydayWords';

export interface AskSpellingRepairV1 {
  readonly from: string;
  readonly to: string;
}

export interface AskSpellingRepairResultV1 {
  readonly text: string;
  readonly repairs: readonly AskSpellingRepairV1[];
}

const COMPILER_REPAIR_TARGETS_RAW = [
  'warm', 'warmer', 'warmth', 'warming', 'warmed', 'yellow', 'yellows', 'orange', 'oranges',
  'cool', 'cooler', 'cooling', 'colder', 'cold', 'blue', 'blues', 'bluer',
  'bright', 'brighter', 'brighten', 'brightness', 'lighter', 'lighten', 'overexpose',
  'dark', 'darker', 'darken', 'underexpose',
  'exposure', 'temperature', 'contrast', 'contrasty', 'flatter',
  'vivid', 'vivider', 'vibrant', 'vibrance', 'colorful', 'colourful',
  'saturated', 'saturation', 'desaturate', 'desaturated', 'monochrome', 'grayscale', 'greyscale',
  'muted', 'richer', 'clarity', 'cleaner', 'natural',
  'blurry', 'blurrier', 'soften', 'sharpen', 'sharper', 'sharp', 'sharpness', 'crisper', 'crisp', 'crispen',
  'punchier', 'punchy', 'punch',
  'moody', 'moodier', 'vintage', 'retro', 'cinematic', 'filmic', 'softer', 'gentler', 'harsh',
  'dreamy', 'sepia', 'grain', 'grainy', 'vignette',
  'shadows', 'highlights', 'glare', 'glaring', 'dynamic', 'clouds',
  'golden', 'sunset', 'winter', 'autumn', 'pastel', 'night', 'airy',
  'analog', 'analogue', 'appetizing', 'appetising', 'mouthwatering', 'delicious',
  'magenta', 'magentas', 'green', 'greens', 'greener', 'lusher', 'reds', 'redder', 'cyans', 'deeper', 'deepen',
  'recover', 'recovered', 'colour', 'color', 'colours', 'colors', 'muddy', 'washed', 'faded', 'matte', 'invert', 'negative',
  'little', 'slightly', 'touch', 'subtle', 'subtly', 'subtler', 'gently',
  'increase', 'decrease', 'reduce', 'lower', 'raise', 'boost', 'higher', 'stronger', 'weaker', 'extra',
  'further', 'revert', 'reverse', 'scratch', 'original', 'double', 'halve', 'twice',
  'enhance', 'improve', 'better', 'professional', 'balance', 'correct', 'lighting',
  'background', 'foreground', 'subject', 'white', 'whiter', 'black', 'blacks', 'whites', 'stand', 'straighten',
  'square', 'crop', 'noisy',
] as const;

// Marked pure, so a worker that reads no words does not carry the list.
const COMPILER_REPAIR_TARGETS = /* @__PURE__ */ Object.freeze(/* @__PURE__ */ Array.from(/* @__PURE__ */ new Set(COMPILER_REPAIR_TARGETS_RAW)));

const VALID_NON_TARGET_VOCABULARY = [
  // Conversational fillers, grammar words, and look names that are already valid words.
  'please', 'pleased', 'thanks', 'thank', 'would', 'could', 'should', 'about', 'after', 'again',
  'alone', 'along', 'already', 'always', 'another', 'anything', 'areas', 'around', 'before',
  'behind', 'below', 'between', 'beyond', 'both', 'bring', 'bringing', 'brought', 'change',
  'changed', 'changes', 'changing', 'check', 'choice', 'choose', 'clear', 'cleared', 'clearing',
  'clean', 'cleaned', 'cleaning', 'close', 'closer', 'colorize', 'colourise', 'complete', 'completely',
  'convert', 'converting', 'corners', 'count', 'cover', 'create', 'crops', 'current', 'darks', 'detail',
  'details', 'different', 'direction', 'draft', 'drafts', 'edges', 'effect', 'effects', 'either',
  'empty', 'enough', 'entire', 'entirely', 'every', 'everywhere', 'everything', 'exact', 'exactly',
  'except', 'fades', 'fading', 'false', 'fewer', 'field', 'fields', 'first', 'fourth', 'fifth',
  'focus', 'focused', 'following', 'found', 'fresh', 'front', 'fully', 'going', 'globally', 'great',
  'group', 'heavy', 'heavier', 'image', 'images', 'including', 'inside', 'instead', 'justly', 'andes',
  'keeps', 'keeping', 'known', 'large', 'larger', 'later', 'leave', 'leaving', 'level', 'levels',
  'light', 'lights', 'lightly', 'likely', 'limit', 'limits', 'lines', 'local', 'locally', 'looks',
  'looked', 'looking', 'makes', 'making', 'match', 'matched', 'maybe', 'means', 'meant', 'medium',
  'midtones', 'might', 'minor', 'major', 'model', 'modern', 'mostly', 'moved', 'moves', 'moving',
  'nearly', 'needs', 'needed', 'never', 'newer', 'night', 'nights', 'normal', 'nothing', 'other',
  'others', 'other', 'outside', 'overall', 'parts', 'paste', 'pasted', 'photo', 'photos', 'picture',
  'pictures', 'pixel', 'pixels', 'place', 'placed', 'places', 'plain', 'point', 'points', 'power',
  'preset', 'presets', 'pretty', 'prior', 'print', 'printed', 'quick', 'quickly', 'quiet', 'quite',
  'range', 'ranges', 'rather', 'ready', 'really', 'reason', 'recent', 'region', 'regions', 'right',
  'rough', 'round', 'saved', 'saves', 'saving', 'scale', 'scaled', 'scene', 'scenes', 'scope',
  'second', 'select', 'selected', 'selection', 'sense', 'series', 'seven', 'several', 'shade',
  'shaded', 'shades', 'shadow', 'shape', 'shaped', 'shapes', 'share', 'shared', 'sheet', 'shift',
  'shifted', 'shine', 'shiny', 'shining', 'short', 'shorter', 'shown', 'shows', 'sight', 'simple',
  'simply', 'since', 'single', 'small', 'smaller', 'smart', 'solid', 'space', 'spaces', 'split',
  'stage', 'start', 'started', 'starting', 'state', 'stated', 'still', 'stock', 'store', 'stores',
  'storm', 'stormy', 'story', 'strong', 'strongly', 'studio', 'style', 'styles', 'sunny', 'super',
  'sweet', 'switch', 'switched', 'table', 'taken', 'takes', 'taking', 'taste', 'their', 'there',
  'these', 'thick', 'thicker', 'thing', 'things', 'think', 'third', 'those', 'three', 'through',
  'tight', 'tighter', 'times', 'tints', 'tinted', 'tinting', 'today', 'together', 'toned', 'tones',
  'toning', 'total', 'totally', 'toward', 'towards', 'trace', 'track', 'tried', 'truly', 'trust',
  'turn', 'turned', 'turning', 'under', 'until', 'upper', 'upside', 'using', 'usual', 'usually',
  'valid', 'value', 'values', 'video', 'views', 'voice', 'water', 'watch', 'weight', 'where',
  'which', 'while', 'whole', 'wider', 'widest', 'width', 'within', 'without', 'words', 'works',
  'worked', 'working', 'world', 'worse', 'worst', 'worth', 'write', 'wrong', 'young',
  // Photography, subject, look, tool, and engine terms that have distinct meanings and must not be coerced.
  'flare', 'flares', 'bleach', 'bypass', 'atmosphere', 'nostalgic', 'luminous', 'editorial',
  'dramatic', 'painterly', 'painting', 'paint', 'painted', 'sketch', 'cartoon', 'anime', 'cyberpunk',
  'kodak', 'portra', 'ektar', 'velvia', 'polaroid', 'cinema', 'halide', 'silver', 'chrome',
  'smooth', 'smoother', 'whiten', 'teeth', 'blemish', 'blemishes', 'watermark', 'powerline',
  'wires', 'signs', 'distraction', 'distractions', 'horizon', 'rotate', 'rotated', 'resize', 'resized',
  'upscale', 'downscale', 'resolution', 'export', 'border', 'borders', 'frame', 'framed', 'caption',
  'title', 'remove', 'removed', 'erase', 'erased', 'delete', 'deleted', 'replace', 'replaced',
  'protect', 'protected', 'preserve', 'preserved', 'unchanged', 'untouched', 'person', 'people',
  'portrait', 'portraits', 'product', 'products', 'sneaker', 'sneakers', 'bottle', 'bottles',
  'puppy', 'puppies', 'kitten', 'kittens', 'animal', 'animals', 'foliage', 'leaves', 'plants',
  'grass', 'trees', 'cloud', 'cloudy', 'misty', 'foggy', 'dusty', 'rustic', 'classic', 'puncher',
  'balloon', 'balloons', 'unicorn', 'canvas', 'layer', 'layers', 'masks', 'filter', 'filters',
  'curve', 'curves', 'posterize', 'threshold', 'pixelate', 'emboss', 'unsharp', 'denoise', 'noise',
  'median', 'gaussian', 'motion', 'radial', 'linear', 'mirror', 'flipped', 'cropped',
  'cropping', 'listing', 'listings', 'website', 'online', 'blurs', 'blurred', 'blurring', 'grains',
  'grained', 'glows', 'glowing', 'glowed', 'sharply', 'warmly', 'coolly', 'darkly', 'brightly',
  'softly', 'harshly', 'deeply', 'richly', 'purely', 'vibrantly', 'deepened', 'crush', 'crushed',
  'tame', 'tamed', 'calm', 'calmed', 'blown', 'open', 'opened', 'brightened', 'lightened',
  'darkened', 'softened', 'sharpened', 'underexposed', 'overexposed', 'darkness', 'coolness', 'squared', 'squares',
  'block', 'blocks', 'blocky', 'blockiness', 'jpeg', 'jpegs', 'jpg', 'jpgs',
  'artifact', 'artifacts', 'artefact', 'artefacts', 'compression',
  'pixelated', 'pixellated', 'pixelation', 'pixellation', 'deblock', 'unpixelate',
  // Words of a story around the wish. "The glaze", "a rainy day" and "a letter" are no typos of glare, grainy and better.
  'glaze', 'rainy', 'brainy', 'torch', 'pouch', 'tower', 'flower', 'holder', 'older', 'winner', 'letter', 'butter', 'batter', 'bitter', 'matter',
  'strand', 'train', 'brain', 'drain', 'slack', 'knight', 'eight', 'lightning', 'fighting', 'fairy', 'dairy', 'hairy', 'woody', 'buddy',
  'mower', 'praise', 'roost', 'boast', 'keeper', 'entrance', 'extras', 'platter', 'latte', 'shark', 'mashed', 'fellow', 'mellow', 'lunch', 'bunch', 'dream',
  'dreams', 'originals', 'reads', 'divider', 'tighten',
  'straight', 'upright', 'vertical', 'verticals', 'leaning', 'slanted', 'crooked', 'plumb',
  'building', 'buildings', 'walls', 'perspective', 'keystone', 'keystoning',
] as const;

/**
 * Ordinary English words that lie one or two typing errors from a repair target and mean something else, found by running
 * a whole dictionary through the repair. After adding a target, look for its neighbours the same way.
 */
const REAL_WORDS_NEAR_TARGETS = (''
  + 'abetter aflutter aigrette alack alacks alacrity alighting analogies analogize analogous analogy appeasing appraising apprising apprizing aright arise '
  + 'armed armer arming arranges awarding backs balancer barker bashed beaker beater bedcover bedder beeper begetter bellow bellows belter bester bette '
  + 'betted betters bettor bigoting blackish blank blanks blare blaring blearier blearing blight blighting bloodier blower bluds blusher blushers bolden '
  + 'bolder boots bourrier bower braise brightener brighteners broodier bunchier bunchy burrier burry cajoling calamity calder calve careener caroling '
  + 'caroming cashed catalogue celerity centrist chariness charity charming choler choosing christen cinematize civid clack clacks clans clarify clatter '
  + 'clatters clattery cleaners cleanser cleansers clearer clearers cleaver cleavers clods clouts clues coaler coaling cobbling cockling coddling coder '
  + 'codling codlings coiler coiling colander collider colluder colon colons colored coloring colorist coloured condoler condoling consoler consoling '
  + 'contours contract contrail cooer cooing cooker cooking cookings coolers cooper cooping corder couch coupling cower cowling cowlings creamy creds '
  + 'criminal crimp crimper crimpers crippler crips crispers crisps crispy criss crooking crooning croup crunchier danker darer darner darter dashed '
  + 'decease deceased deceases deduce deemer degrease degreased degreaser degreases delirious deranges dialogue disprove divid dividers doable dolour '
  + 'dolours doodling doody dower dreamt dreary drooling dwarfing dynamics dynamism dynamist dynamite educe eighteen embodier estranger exposers faced '
  + 'fader faked famed fared farmed farmer farming farmings farther fated fatter faved faxed fazed felicitous fellows fetter fight fighter fighters '
  + 'fightings filmi flack flacks flaring flatten flattener flattens flattery flaunter flightier flightily flighting flitter flitters floatier flues '
  + 'flurried flurries flurry flusher flushers flutter flutters fluttery folder fooler fooling footling foozling fraise freighter fright frighten frightens '
  + 'gardener gashed gearing gearings genteeler gentiles gentry getter gladding glade glamming glancing glassing glazing glazings gleaming gleaner gleaners '
  + 'gleaning gloaming gloating glorying glower gluer glues gnarling goodlier goody gradin grail grange grangers granges granny gratin greed greedier '
  + 'greeds greek greeks greenery greenish greet greeter greeters greets groin guarding gulden gusher halva hardness harken harmed harmer harming harper '
  + 'hashed helve highlighter highlighters hilarity hinter hither holden hoody hunch improper improvise inert insert inter invent inver invest jaded '
  + 'kinematic kinematics knighting knightly lacks laded larker lashed lasher latter laughter leaker leaner legating ligating lighters lightness lightnings '
  + 'limiting linter littler littles livid lofter loner loser lover lowed lowers lowery luster luted magnetos malicious marker marsh mated matted mattes '
  + 'matts maturate maturated maturates maturation maturations mellows meted metro mightier mintage mintages minter mivid molarity molder moldier moldy '
  + 'monodies monody moods moonier moony motte munch mured murther mused musher muter mutes mutex negating negation netter nigher noodling often ofter '
  + 'olden oleander orangery orangish originate outed outrange outranges paise parker parlance passel pastels paster pastes pastil patchier paunch '
  + 'paunchier paunchy peachier peeper perverse petter pinch pinter pitchier platters plighter plighting plower plusher plushier poetizing polarity polder '
  + 'pooler pooling pouchier preen preener preeners preens processional processionals professions punching pusher radder reader rearming receiver reckoner '
  + 'recoiler recolored reconvened reconvert reconverted reconvey recorder recovery recreate redds reeder reeds rehearse relative religious remover '
  + 'removers render rends repro reprover resaturated resolver retry reverb reverent reveres reverie reveries reverted reverter revet revolver ricer riches '
  + 'ridder righting rightness rodder rootling rouble rower rudder ruddy rusher salutation salve sashed satiated satiation saturating scarp scarper '
  + 'scarpers schooler schooling scold scolder scolders scooping scooting scowling scratchy screener scrimper scrounger sedative seduce sepias septa setter '
  + 'shadiness shadower shadowy shagreen shakiness shallows shaper shard sharer sharpener sharpeners shortness shrapnels shuttler sifter sighter sighters '
  + 'sighting sightings sightly sinter situated situation slacks slattern slighter slighting slightness slower slurries slurry slushier smartness softener '
  + 'solder sorter sower spareness splatter spooling sprightly springer spurrier squire stands stank starkness stooling straights strander stranger '
  + 'strangers strangler stringed stringer stringers stringier stroller subset subtitle sutler swarm swarmed swarmer swarmers swarming swartness swashed '
  + 'temperate tightens tightness tinter tooler tooling toolings tootling touchy tough traverse trice tweaker tweakier twine uncovered unsaturated unset '
  + 'uprightness usher valance valanced valances valiance valve vantage vantages vcivid vcvid vdivid vdvid viiid vilvid vimid vimvid virginal vixid vixvid '
  + 'vlivid vlvid vmivid vmvid vouch vower vxivid vxvid waded waiter waker wanter warbling warded warder warding warier waring warmers warned warner '
  + 'warning warnings warped warper warping warred warring warted washer wasted weaner wearer wearying weaver weeper weighting wetter whamming wharfing '
  + 'whiles whine whiner whines whistler whistles whiteish whitener whither whittles wight wighting wincer winder winer winger winier winker winters '
  + 'wintery wintrier wished witter woodier woodsier wormed wormer worming wrangles wright writer writes xivid yellowish '
).trim().split(' ');

const VALID_VOCABULARY: ReadonlySet<string> = new Set([
  ...COMPILER_REPAIR_TARGETS,
  ...VALID_NON_TARGET_VOCABULARY,
  ...REAL_WORDS_NEAR_TARGETS,
]);

/** "Make it a couch warmer": nothing is a couch and warmer, so here, and only here, "couch" is "touch" typed wrong. */
const COUCH_FOR_TOUCH_RE = /* @__PURE__ */ new RegExp(`(?<=\\b(?:it|this|that|them) a )couch(?= (?:${COMPILER_REPAIR_TARGETS.join('|')})\\b)`, 'giu');

/** Bounded Damerau-Levenshtein (optimal string alignment) distance; stops early when a row exceeds `limit`. */
export function boundedEditDistanceV1(a: string, b: string, limit: number): number {
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (Math.abs(n - m) > limit) return limit + 1;
  let prev2 = new Uint16Array(m + 1);
  let prev = new Uint16Array(m + 1);
  let curr = new Uint16Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    curr[0] = i;
    let rowMin = curr[0];
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j += 1) {
      const cb = b.charCodeAt(j - 1);
      const cost = ca === cb ? 0 : 1;
      const del = prev[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev[j - 1]! + cost;
      let best = del < ins ? (del < sub ? del : sub) : (ins < sub ? ins : sub);
      if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
        const trans = prev2[j - 2]! + 1;
        if (trans < best) best = trans;
      }
      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }
    if (rowMin > limit) return limit + 1;
    const tmp = prev2;
    prev2 = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[m]!;
}

function findUniqueRepairTarget(word: string): string | null {
  if (word.length < 5 || VALID_VOCABULARY.has(word)) return null;
  const dist1: string[] = [];
  for (const target of COMPILER_REPAIR_TARGETS) {
    if (boundedEditDistanceV1(word, target, 1) === 1) {
      dist1.push(target);
      if (dist1.length > 2) return null;
    }
  }
  if (dist1.length === 1) return dist1[0]!;
  // A dropped "e" in a comparative ("warmr", "darkr", "coolr") is distance 1 from both base and base+"er".
  if (dist1.length === 2 && word.endsWith('r')) {
    const [a, b] = dist1[0]!.length < dist1[1]!.length ? [dist1[0]!, dist1[1]!] : [dist1[1]!, dist1[0]!];
    if (b === `${a}er`) return b;
  }
  if (word.length < 8) return null;

  const dist2: string[] = [];
  for (const target of COMPILER_REPAIR_TARGETS) {
    if (Math.abs(word.length - target.length) === 2 && (word.startsWith(target) || word.endsWith(target) || target.startsWith(word) || target.endsWith(word))) continue;
    if (boundedEditDistanceV1(word, target, 2) === 2) {
      dist2.push(target);
      if (dist2.length > 1) return null;
    }
  }
  return dist2.length === 1 ? dist2[0]! : null;
}

function matchCase(original: string, repaired: string): string {
  if (original === original.toUpperCase()) return repaired.toUpperCase();
  if (original[0] === original[0]?.toUpperCase() && original.slice(1) === original.slice(1).toLowerCase()) {
    return repaired.charAt(0).toUpperCase() + repaired.slice(1);
  }
  return repaired;
}

/** Chat shorthand and run-together words, read as what they stand for. Never reported as a spelling repair. */
const SHORTHAND: Readonly<Record<string, string>> = Object.freeze({
  u: 'you', ur: 'your', pls: 'please', plz: 'please', bg: 'background', alot: 'a lot', abit: 'a bit', alittle: 'a little',
  moer: 'more', mroe: 'more', sharpr: 'sharper', blak: 'black', wite: 'white', whit: 'white', blurr: 'blur', briter: 'brighter', mak: 'make', mkae: 'make', maek: 'make', squar: 'square', crp: 'crop', sharpn: 'sharpen', croped: 'cropped', drak: 'dark', teh: 'the',
  sorta: 'sort of', wanna: 'want to', thats: "that's", dont: "don't", doesnt: "doesn't", isnt: "isn't",
});
const SHORTHAND_RE = /* @__PURE__ */ new RegExp(`(?<![\\p{L}\\p{N}'’.-])(?:${Object.keys(SHORTHAND).join('|')})(?![\\p{L}\\p{N}'’-])`, 'giu');

/**
 * Repairs standalone misspellings over the compiler vocabulary: edit distance 1 for words of 5+ letters
 * and edit distance 2 for words of 8+ letters, only when a single vocabulary word matches and never for
 * words that are already valid vocabulary, nor for a real word that means something else.
 */
export function repairAskSpellingV1(text: string): AskSpellingRepairResultV1 {
  if (typeof text !== 'string' || text.length === 0 || text.length > 2000) {
    return { text: typeof text === 'string' ? text : '', repairs: Object.freeze([]) };
  }
  const repairs: AskSpellingRepairV1[] = [];
  const spelled = text.replace(SHORTHAND_RE, word => SHORTHAND[word.toLowerCase()]!).replace(COUCH_FOR_TOUCH_RE, token => {
    repairs.push(Object.freeze({ from: token, to: 'touch' }));
    return matchCase(token, 'touch');
  });
  // Typos are repaired before everyday wording is read, so "a bit blury" meets the rule for "a bit blurry".
  const repairedText = readEverydayAskWordsV1(spelled.replace(/(?<![a-zA-Z'-])[a-zA-Z]{5,}(?![a-zA-Z'-])/gu, token => {
    const lower = token.toLowerCase();
    const target = findUniqueRepairTarget(lower);
    if (!target) return token;
    repairs.push(Object.freeze({ from: token, to: target }));
    return matchCase(token, target);
  }));
  return {
    text: repairedText,
    repairs: Object.freeze(repairs),
  };
}
