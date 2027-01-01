/**
 * Whether a wish leaves size and place of a thing to the app. Only one that asks for a plain new ground and for nothing more does: every word of it has
 * to be known here, but for one, the name of the thing. That one goes along into the box, and there whoever writes the program has to give it as the
 * name as well (`open: 'mug'`, programBox/kit/setAnew.ts). A wish that is held back gets its thing where and as large as it was; one that is misread
 * gets a picture that nobody asked for. So in doubt it is no.
 */
import type { ProgramBoxResult } from '@/lib/automation/programBox/programBox';

const words = (...all: readonly string[]): ReadonlySet<string> => new Set(all.join(' ').split(' '));
/** In English, German, Spanish and French, as in each list here. */
const ARTICLES = words('the this that these those our my its their your a an', 'der die das den dem des dieser diese dieses diesen unser unsere unseren mein meine meinen ein eine einen einem', 'el la los las este esta nuestro nuestra mi un una', 'le les l une ce cet cette notre nos mon ma');
const IT = words('it them both', 'es ihn sie', 'lo ponla ponlo ponlos ponlas', '');
/** What is done to it, who asks, and politeness. */
const ASKS = words('put place set show lay get have give make can could would you i we want need like to please thanks thank hi hello kindly for shop store website site catalog catalogue online', 'stell stelle stellen setz setze setzen leg lege legen zeig zeige zeigen pack packe mach mache machen kannst könntest können könnten du ich wir möchte möchten brauche brauchen hätte gern haben bitte danke hallo vielen dank für gegen durch zu onlineshop webshop laden webseite katalog', 'pon ponga poner coloca coloque colocar muestra mostrar haz puedes podrías puede podría quiero queremos necesito necesitamos me gustaría por favor gracias hola muchas para tienda web página catálogo a', 'mets mettez mettre pose posez poser placez placer montre montrez peux pouvez pourrais pourriez tu vous je nous voudrais voudrions veux s il te plaît svp stp merci bonjour pour par boutique d');
/** These go with the ground alone: “change the background”, but not “turn the chair”. */
const CHANGES = words('turn change swap replace', 'ändere ändern ersetze tausche', 'cambia cambie cambiar', 'change changez changer remplace remplacez remplacer');
const ON = words('on onto', 'auf vor', 'sobre', 'sur'), GROUND = words('background backdrop ground back-ground back-drop backgrounds', 'hintergrund untergrund grund', 'fondo', 'fond');
/** With a color or without one this alone is a new ground. */
const PLAIN = words('plain simple solid uniform neutral seamless', 'schlicht einfach einfarbig einheitlich neutral', 'liso lisa simple uniforme neutro neutra', 'uni simple uniforme neutre');
const SHADE = words('clean pure even bright light dark pale soft warm cool deep off flat matte new nice studio pastel color colour colored coloured in of', 'rein sauber hell dunkel dunkl glatt neu blass zart warm kühl matt ganz farbe', 'limpio limpia claro clara oscuro oscura suave cálido nuevo nueva puro puro plano pastel de color en', 'propre clair claire foncé foncée pâle doux chaud nouveau pur pastel mat couleur');
const COLOR = words('white off-white black gray grey silver beige cream ivory sand tan brown red burgundy coral salmon orange peach apricot yellow mustard gold green olive sage mint teal turquoise aqua blue navy purple violet lilac lavender pink rose mauve taupe charcoal terracotta', 'weiß weiss schwarz grau beigen beigem beiger creme cremefarben elfenbein braun rot gelb grün salbei türkis blau lila violett flieder rosa anthrazit', 'blanco blanca negro negra gris plateado crema marfil arena marrón rojo roja naranja amarillo mostaza dorado verde oliva salvia menta turquesa azul morado violeta lavanda rosado', 'blanc blanche noir noire grise argent crème ivoire sable marron rouge corail jaune moutarde doré vert verte sauge menthe bleu bleue lilas lavande');
/** A soft shadow below it is what it gets anyway. */
const SHADOW = words('shadow', 'schatten', 'sombra', 'ombre'), OF_SHADOW = words('with soft light gentle subtle natural small slight below under underneath beneath it', 'mit weichem weicher leichtem leichter sanftem zartem natürlichem darunter', 'con suave ligera natural sutil debajo', 'avec douce légère naturelle discrète dessous'), AND = words('and', 'und', 'y', 'et');
/** What was there before, in the words behind it. */
const INSTEAD = /(?<![\p{L}])(?:instead of|statt|anstelle|anstatt|en lugar de|en vez de|à la place d|au lieu d)(?![\p{L}]).*$/iu;
/** How a thing is to be, to lie or to stay, or a thing of its own to do: none of them is a name, whoever says so. */
const ASKS_MORE = new RegExp(`^(?:${[
  'as|than|but|or|not|no|dont|without|only|just|simply|same|still|exactly|exact|unchanged|untouched|more|less|much|many|lots|plenty|bit|slightly|very|too|also|then|while|so|where|how|if|when|why|what|is|are|be|at|from|into|by|over|up|down|away|far|close|near|next|beside|between|behind|above|around|round|together|apart|alone|again|back|other|else|every|everything|all|some|two|three|half|third|quarter|full|double|twice|times',
  'siz\\w+|resiz\\w+|scale\\w*|large\\w*|big\\w*|small\\w*|tiny|little|huge|tall\\w*|wide\\w*|high\\w*|low\\w*|long\\w*|short\\w*|brighter|darker|lighter|warmer|cooler|sharper|softer|modest|compact|airy|air|minimal|padding|margin\\w*|space|room|breathing|border|percent|px|pixels?|proportion\\w*|composition|position\\w*|placed|placement|spot|cent(?:er|re)\\w*|middle|corner|edge\\w*|left|right|top|bottom|upper|side|align\\w*|straight\\w*|upright|level|rotat\\w*|tilt\\w*|flip\\w*|mirror\\w*|mov\\w*|shift\\w*|keep\\w*|kept|leav\\w*|stay\\w*|remain\\w*|hold\\w*|fill\\w*|crop\\w*|zoom\\w*|enlarg\\w*|shr[iu]nk\\w*|stretch\\w*|tak\\w*|remov\\w*|eras\\w*|blur\\w*|add\\w*|writ\\w*|text|words?|name|headline|title|price|badge|square|portrait|landscape|story|post|banner|format|collage|row|grid|transparent|should|must|respect|touch\\w*|framed|framing|ready|solely|exclusively|amazon|ebay|etsy|shopify|instagram|facebook|pinterest|tiktok|marketplace',
  'so|wie|als|oder|aber|nicht|kein\\w*|ohne|nur|bloß|lediglich|ausschließlich|etwas|mehr|weniger|viel|sehr|noch|auch|dann|sonst|alles|ist|sind|groß\\w*|gross\\w*|größer\\w*|klein\\w*|höher|tiefer|näher|breiter|heller|dunkler|mittig|zentriert|mitte|links|rechts|oben|unten|gleich\\w*|größe|platz|rand|abstand|lass\\w*|bleib\\w*|behalt\\w*|dreh\\w*|verschieb\\w*|neben|hinter|über|unter|zwischen|genau\\w*|entfern\\w*|schrift',
  'más|menos|no|o|pero|sin|solo|sólo|solamente|únicamente|mism[oa]s?|igual|es|está|tamaño|centrad[oa]s?|centro|izquierda|derecha|arriba|abajo|margen|espacio|aire|muev\\w*|deja\\w*|mant\\w*|poco|mucho|grandes?|pequeñ[oa]s?|cerca|lejos|junto|encima|detrás|como|donde|que|quita\\w*|texto|nombre',
  'plus|moins|ou|mais|ne|pas|sans|seulement|uniquement|simplement|juste|même|mêmes|est|taille|centr\\w*|gauche|droite|haut|bas|marge|espace|place|garde\\w*|laisse\\w*|bouge\\w*|reste\\w*|peu|grand\\w*|petit\\w*|près|loin|comme|où|qui|dessus|derrière|rien|au|enlève\\w*|texte|nom',
].join('|')})$`, 'iu');
const ENDING = /e[mnrs]?$/u;

/** German words for a color or a shade end by their noun, and light and dark ones are one word. */
const bare = (word: string): readonly string[] => { const own = [word, word.replace(ENDING, '')]; return [...own, ...own.map((one) => one.replace(/^(?:hell|dunkel|zart|pastell)-?(?=\p{L}{3})/u, ''))]; };
const isIn = (word: string, set: ReadonlySet<string>): boolean => bare(word).some((one) => set.has(one));

/** “Cut out the shoe and put it on white”: a new ground needs the cut anyway. */
const CUT_FIRST = /^((?:please )?)cut (?:out )?((?:the|this|that|our|my) [\p{L} -]+?)(?: out)?,? and (?:put|place|set) it (?=on)/iu;

/** The words that name the thing, from “the” on; none where it has no name there; null where more is asked for than a plain ground. */
function namedOnAGround(said: string): readonly string[] | null {
  const sentence = said.replace(CUT_FIRST, '$1put $2 '), hasHex = /#[\da-f]{6}\b/iu.test(sentence), all = sentence.replaceAll(/#[\da-f]{6}\b/giu, ' ').replace(INSTEAD, (old) => (old.split(' ').length <= 7 && !/\d/u.test(old) ? ' ' : old)).toLowerCase().replaceAll(/['’]|-(?=(?:vous|tu|moi|nous|la|le|les)(?![\p{L}-]))/gu, ' ').split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  if (all.some((word) => /\d/u.test(word))) return null;
  const shadow = all.findIndex((word) => SHADOW.has(word)), isOfShadow = (n: number): boolean => shadow >= 0 && Math.abs(n - shadow) <= 4 && (n === shadow || OF_SHADOW.has(all[n]!) || AND.has(all[n]!));
  const isShade = (word: string): boolean => [PLAIN, SHADE, COLOR].some((set) => isIn(word, set)), isSmall = (word: string): boolean => [ARTICLES, IT, ASKS].some((set) => set.has(word)), isKnown = (word: string): boolean => isSmall(word) || [CHANGES, ON, GROUND].some((set) => set.has(word)) || isShade(word);
  const left = all.flatMap((word, n) => (isOfShadow(n) || (isKnown(word) && !AND.has(word)) ? [] : [n])), [name] = left, start = all.findIndex((word) => ON.has(word) || GROUND.has(word));
  if (start < 0 || left.length > 1 || (name !== undefined && (name > start || ASKS_MORE.test(all[name]!)))) return null;
  // “The white mug”: what stands between belongs to the name. A word without “the” may be anything: “nothing”, “untouched”.
  let from = name; while (from !== undefined && from > 0 && !ARTICLES.has(all[from]!)) { from -= 1; if (!ARTICLES.has(all[from]!) && !isShade(all[from]!)) return null; }
  if (from !== undefined && !ARTICLES.has(all[from]!)) return null;
  const it = all.findIndex((word, n) => IT.has(word) && !isOfShadow(n)), about = from ?? (it < 0 ? null : it), end = name ?? it;
  // “Clean the mug”, “turn it”, “the mug flat on white”: words of a ground that are said of the thing.
  if (about !== null && (!all.slice(0, about).every(isSmall) || all.some((word) => CHANGES.has(word)) || isShade(all[end + 1] ?? ''))) return null;
  if (all.some((word, n) => ON.has(word) && n > 0 && isShade(all[n - 1]!))) return null;
  // “The mug in white” is another wish: without its own word a ground is what comes behind “on”.
  const ground = all.slice(GROUND.has(all[start]!) ? 0 : start), hasGround = all.some((word) => GROUND.has(word));
  if (!hasHex && !(hasGround ? all : ground).some((word) => isIn(word, COLOR)) && !(hasGround && all.some((word) => isIn(word, PLAIN)))) return null;
  return from === undefined ? [] : all.slice(from, name! + 1);
}
const IS_POLITE = /^(?:(?:please|thanks|thank you|hi|hello|many thanks|bitte|danke|hallo|vielen dank|por favor|(?:muchas )?gracias|hola|merci|bonjour|svp|stp)[ ,.!]*)+$/iu;

/** What the box is told of an open wish: the words that name its thing, none where it has no name there. Null: size and place stay. */
export function leavesPlaceOpen(wish: string): readonly string[] | null {
  const sentences = wish.replaceAll(/[“”"]/gu, ' ').split(/\n+|(?<=[.!?])\s+/u).map((one) => one.trim()).filter((one) => one && !IS_POLITE.test(one)).map(namedOnAGround), named = sentences.filter((one) => one?.length);
  return !sentences.length || sentences.includes(null) || named.length > 1 ? null : named[0] ?? [];
}

/** Whether these words want a thing back as large or where it was: the picture is made from the photo then, and not from what was set anew. */
const OLD_WAY = /(?<!\p{L})(?:keep|same|as|back|before|original|undo|restore|gleich\p{L}*|wie|vorher|behalt\p{L}*|mism[oa]|igual|antes|mantén|même|garde\p{L}*|avant)(?!\p{L})/iu, SIZE_OR_PLACE = /(?<!\p{L})(?:siz\p{L}*|large|big|small|place|position|where|größe|groß|klein|stelle|platz|tamaño|sitio|lugar|posición|taille|grande?)(?!\p{L})/iu;
export const asksForItsOldPlace = (wanted: string): boolean => OLD_WAY.test(wanted) && SIZE_OR_PLACE.test(wanted);

const SEEN = 0.03, MOVED = 0.02;
/** For the person, in one line: what was done to a thing beyond their words, and how to have it back. Null when nothing was. */
export function setAnewSaid(results: readonly ProgramBoxResult[]): string | null {
  const set = results.flatMap((one) => (one.kind === 'picture' ? one.laid?.flatMap(({ anew }) => anew ?? []) ?? [] : []))[0], isLarger = set !== undefined && set.larger >= 1 + SEEN;
  return isLarger || (set && set.moved >= MOVED) ? `On the new ground it is ${isLarger ? 'larger and ' : ''}in the middle now. To have that back, say “keep its size and place”.` : null;
}
