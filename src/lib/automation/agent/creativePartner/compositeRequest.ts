import { readPlacedWish } from '@/lib/command/steps/plainWish';

// On-device Ask adjusts global or masked tone and colour and can synthesize grounded floor/contact
// shadows under isolated products; scene-compositing requests (matching elements to a scene,
// casting directional wall/scene shadows, or blending/defringing cut-out edges) need the image
// engine and must never be split so a single noun like "colour" turns into a whole-photo slider.

const COMPOSITE_MATCH_RE = new RegExp(
  [
    // Matching or harmonising named elements or their lighting/colour to a scene or background.
    '\\b(?:match|matching)\\b[^.!?;]{0,120}\\b(?:to|with)\\s+(?:the\\s+|this\\s+|that\\s+)?(?:[\\w\'-]+\\s+){0,4}(?:lighting|light|colou?rs?|tone|tones|scene|room|hall|warehouse|studio|background|backdrop|environment|surroundings|ambient|floor|wall)\\b',
    '\\b(?:match|matching)\\s+(?:the\\s+|this\\s+|these\\s+|those\\s+|their\\s+|its\\s+)?(?:[\\w\'-]+\\s+){0,5}(?:lighting|light|colou?rs?|tone|tones|brightness|white\\s+balance|temperature)\\s+(?:to|with)\\b',
    '\\b(?:harmonise|harmonize|harmonising|harmonizing)\\b',
    // Blending or integrating elements into a scene/background, or making a composite look real.
    '\\b(?:blend|blending|integrate|integrating)\\b[^.!?;]{0,100}\\b(?:into|with)\\s+(?:the\\s+|this\\s+|that\\s+)?(?:[\\w\'-]+\\s+){0,3}(?:scene|photo|photograph|image|background|backdrop|room|hall|warehouse|environment|surroundings|lighting)\\b',
    '\\b(?:composite|composited|photoshopped|pasted|cut[- ]?outs?)\\b[^.!?;]{0,120}\\b(?:real|realistic|natural|belong|match|blend|lighting|colou?rs?|shadows?|edges?)\\b',
    '\\bmake\\s+(?:this|it|them|the\\s+composite|the\\s+photo|the\\s+photograph|the\\s+image)\\s+look\\s+like\\s+one\\s+(?:real\\s+|single\\s+)?(?:photo|photograph|image|shot|scene)\\b',
  ].join('|'),
  'iu',
);

const GROUNDED_PRODUCT_SHADOW_RE = /^(?:please\s+)?(?:add|put|give(?:\s+(?:it|the\s+(?:product|subject|item)))?|create|render)\s+(?:a\s+|an\s+|some\s+)?(?:(?:soft|subtle|natural|gentle|light|strong|darker)\s+)?(?:(?:floor|ground|contact|drop|underneath)\s+)?shadow(?:\s+(?:underneath|under(?:\s+(?:it|the\s+(?:product|subject|item)))?|beneath(?:\s+(?:it|the\s+(?:product|subject|item)))?|on\s+the\s+(?:floor|ground)))?[.!?]*$/iu;

const COMPOSITE_SHADOW_ACTION_RE = new RegExp(
  [
    // Casting or painting directional/scene shadows (distinct from tone edits and standalone grounded floor shadows).
    '\\b(?:add|adding|create|creating|put|putting|paint|painting|draw|drawing|generate|generating|render|rendering|cast|casting|drop|dropping|give|giving)\\s+(?:(?:a|an|some|the|soft|subtle|natural|realistic|gentle|dark|dramatic|long|sunset|directional|floor|ground|contact|cast|drop)\\s+){0,4}shadows?\\b',
    '\\b(?:contact|floor|ground)\\s+shadows?\\b',
    '\\bground\\s+(?:the\\s+|these\\s+|those\\s+|every\\s+|all\\s+)?(?:[\\w\'-]+\\s+){0,6}(?:with\\s+shadows?|on\\s+the\\s+(?:floor|ground))\\b',
  ].join('|'),
  'iu',
);

const COMPOSITE_SHADOW_PLACEMENT_RE = /\bshadows?\s+(?:(?:across|against|onto|on)\s+the\s+(?:floor|ground|table|surface|wall)|under(?:neath)?|beneath|behind)\b/iu;
const TONE_SHADOW_EDIT_RE = /\b(?:lift|brighten|lighten|open(?:\s+up)?|deepen|darken|crush|recover|boost|raise|reduce|bring\s+up|pull\s+up|soften)\s+(?:the\s+|those\s+|these\s+)?shadows?\b/iu;

const COMPOSITE_EDGE_RE = new RegExp(
  [
    // Blending, softening, feathering, or defringing cut-out/subject edges (never matches "darken the edges" vignette).
    '\\b(?:soften|softening|blend|blending|feather|feathering|defringe|defringing|smooth|smoothing|clean(?:\\s+up)?|cleaning(?:\\s+up)?|fix|fixing|remove|removing|hide|hiding|melt|melting)\\s+(?:(?:the|their|its|all|any|those|these)\\s+)?(?:(?:hard|sharp|harsh|rough|jagged|pasted|cut[- ]?out|bright|white|dark|fringe[d]?|halo(?:ed)?|subject|object|locker|person|people|mask|alpha)\\s+)*edges?\\b',
    '\\b(?:cut[- ]?out|pasted|jagged|fringe[d]?)\\s+edges?\\b',
    '\\b(?:defringe|defringing|edge\\s+halos?|colou?r\\s+fring(?:e|ing))\\b',
  ].join('|'),
  'iu',
);

/**
 * True when the clause or request asks to composite or integrate elements into a scene — matching elements'
 * lighting or colour to a scene, casting directional/scene shadows, or softening/blending cut-out edges.
 * Tone edits to existing shadows and standalone grounded floor/contact product shadows are excluded.
 */
export function isCompositeIntegrationRequestV1(text: string): boolean {
  if (typeof text !== 'string') return false;
  const cleaned = text.trim().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ');
  if (!cleaned || cleaned.length > 2000) return false;
  if (GROUNDED_PRODUCT_SHADOW_RE.test(cleaned)) return false;
  // "Make the shadow under the chair brighter": that shadow is there already.
  if (cleaned.split(', ').every(part => readPlacedWish(part) !== null)) return false;
  const hasShadowComposite = COMPOSITE_SHADOW_ACTION_RE.test(cleaned)
    || (COMPOSITE_SHADOW_PLACEMENT_RE.test(cleaned) && !TONE_SHADOW_EDIT_RE.test(cleaned));
  return COMPOSITE_MATCH_RE.test(cleaned)
    || hasShadowComposite
    || COMPOSITE_EDGE_RE.test(cleaned);
}
