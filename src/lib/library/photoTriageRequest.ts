import type { PhotoTriageRequest } from '@/lib/library/projectPhotoTriage';

/** Recognize evidence questions before Ask's single-photo compiler or optional engine routing. */
export function parsePhotoTriageRequest(text: string): PhotoTriageRequest | null {
  const words = text.toLowerCase();
  const question = /\b(?:which|find|flag|show|identify|check|pick|select|group)\b/u.test(words)
    || /^(?:are|is|do|does) (?:any|some|all|there any)\b/u.test(words.trim());
  if (question && /\b(?:closed eyes?|eyes? (?:closed|shut)|blinks?|blinking)\b/u.test(words)) return { kind: 'eyes' };
  if ((question || /^duplicates?[.!?]*$/u.test(words.trim())) && /\b(?:duplicates?|near[- ]duplicates?|similar (?:photos|shots))\b/u.test(words)) return { kind: 'duplicates' };
  const best = words.match(/\b(?:best|top)\s+(\d{1,4})\b/u) ?? words.match(/\b(?:pick|choose|select|rank)\s+(\d{1,4})\s+(?:best\s+)?(?:portraits?|photos?|shots?|pictures?)\b/u);
  if (best) return { kind: 'best', count: Math.max(1, Math.min(1000, Number(best[1]))), portraits: /\bportraits?\b/u.test(words) };
  // "Make my photo look the best it can" is a wish for one photo: only words that choose among several ask for the best of them.
  if ((/\brank\b/u.test(words) || question && /\bbest\b/u.test(words) || /\bbest (?:of (?:the|my|these|this|our) )?(?:photos?|shots?|portraits?|ones?)\b/u.test(words)) && /\b(?:photos?|shots?|portraits?|project)\b/u.test(words)
    && !/\b(?:make|get|edit|fix) (?:it|this|(?:the|this|my) (?:photo|picture|image|shot))\b/u.test(words)) return { kind: 'best', count: 5, portraits: /\bportraits?\b/u.test(words) };
  const blur = /\b(?:blurry|blurred|soft focus|out of focus)\b/u.test(words), exposure = /\b(?:badly exposed|overexposed|underexposed|poorly exposed|exposure issues?)\b/u.test(words);
  if (question && (blur || exposure)) return { kind: blur && exposure ? 'blur-exposure' : blur ? 'blur' : 'exposure' };
  // "Too dark" is read against the set, so it is asked only of photos: "which part is too dark?" is about one photo.
  if (question && /\b(?:ones?|photos?|images?|pictures?|shots?|any of (?:these|them)|products?|any)\b/u.test(words)) {
    if (/\b(?:too (?:dark|dim)|darker|darkest|under-?lit)\b/u.test(words)) return { kind: 'dark' };
    if (/\b(?:too (?:bright|light)|brighter|brightest|over-?lit|washed out|blown out)\b/u.test(words)) return { kind: 'bright' };
  }
  if (/\b(?:flag|find|which|show|check)\b/u.test(words) && /\b(?:need(?:s)? (?:fixing|work|attention)|quality|technical issues?|bad photos?)\b/u.test(words)) return { kind: 'issues' };
  return null;
}
