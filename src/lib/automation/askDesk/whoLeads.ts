/**
 * Who leads a wish on a Claude plan: what is hard the strongest model from its first program on, all else the usual one, which also goes on
 * when the strongest cannot be had. With an API key nobody asks this: only models with a price are asked there (askWay.ts).
 */
import { withoutLettering } from '@/lib/automation/askRoad/lettering';
import type { RoadJob } from '@/lib/automation/askRoad/road';
import { USED_UP, usedUpWords } from '@/lib/automation/askWay/usedUp';
import { gearOf } from '@/lib/automation/program/writerGears';
import { WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';

import { goesTheShortWay, hardKind } from './whoGoes';

/** Without accents, for `\b` knows only plain letters. English, German, Spanish and French, the commonest words of each. */
const plainly = (wish: string): string => wish.normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/gu, 'ss').replace(/[’‘]/gu, "'");
const anyOf = (...words: readonly string[]): RegExp => new RegExp(String.raw`\b(?:${words.join('|')})\b`, 'iu');
/** The one, and in the same clause the other. */
const both = (one: string, other: string, apart = 60): string => String.raw`(?:${one})\b[^.;!?]{0,${apart.toString()}}?\b(?:${other})`;

const COLOR = String.raw`(?:(?:dark|light|pale|hell|dunkel)[ -]?)?(?:black|white|gr[ae]y|silver|gold(?:en)?|red|orange|yellow|green|blue|navy|purple|pink|brown|beige|cream|terracott?a|schwarz|weiss|grau|silbern?|rot|gelb|grun|blau|turkis|lila|violett|rosa|braun|creme)(?:e[nrsm]?)?|(?:senf|wein|himmel|moos|oliv|marine)(?:rot|gelb|blau|grun)(?:e[nrsm]?)?|negr[oa]s?|blanc[oa]?s?|blanches?|gris(?:es)?|roj[oa]s?|naranja|amarill[oa]s?|verdes?|azul(?:es)?|morad[oa]s?|marron(?:es|s)?|dorad[oa]s?|plateado|noire?s?|rouges?|jaunes?|verte?s?|bleue?s?|violet(?:te)?s?|dore|argente`;
const GROUND = String.raw`(?:back-?ground|back-?drop|ground|hintergrund|untergrund|fondo|fond|arriere-plan)s?`, BORDER = String.raw`(?:border|frame|margin|edges?|rim|outline|rand|rahmen|kontur|borde|marco|marquito|bordure|cadre|contour)s?`;
const LETTERS = String.raw`(?:text|wording|words?|lettering|writing|title|headline|heading|caption|label|slogan|name|date|price|typo|inscription|schrift\w*|aufschrift|beschriftung|worte?|titel|uberschrift|etikett|datum|\w*preise?|namen?|texto|letras?|letrero|palabras?|titular|titulo|etiqueta|rotulo|nombre|fecha|precio|texte|lettres?|mots?|titre|etiquette|nom|prix)s?`, MARK = String.raw`(?:logo|badge|sticker|button|abzeichen|aufkleber|knopf|logotipo|insignia|pegatina|boton|pastille|autocollant|bouton)s?`;
const WRITE = String.raw`write|type|print|\w*schreib\w*|escrib\w*|ecri\w*`, GO_AWAY = String.raw`remov\w*|eras\w*|delet\w*|get rid of|away with|clean(?:ed)? up|(?:rub|wipe|paint) out|(?:lose|ditch|zap|scrub|hide|dump) (?:the|that|this|those|these|my|it)|get (?:\w+ ){1,6}out|(?:don'?t|do not) (?:want|need|like) (?:the|that|this|those|these)|doesn'?t belong|entfern\w*|\w*retusch\w*|losch\w*|weg(?!en\b)\w*|raus\w*|verschwind\w*|quit[ae]\w*|sac(?:a|ar|ad)(?:l[oa]s?)? (?:de|el|la|los|las|al)|fuera con|elimin\w*|borr(?:a|ar|e|en|alo|ala|arlo|arla)|desapar\w*|retoc\w*|enlev\w*|supprim\w*|retir\w*|effac\w*|retouch\w*|disparai\w*|gehort nicht|no quiero (?:el|la|los|las|es[eo]s?|esa)|veux (?:pas|plus) (?:de|le|la|les|ce\w*)|vire\w*|degage\w*|without|ohne|sin|sans(?![ -]serif)`;
const CHANGE = String.raw`chang\w*|replac\w*|swap|correct|fix|update|translate|reword|ander[net]?|ersetz\w*|tausch\w*|korrigier\w*|ubersetz\w*|cambi\w*|reemplaz\w*|sustitu\w*|corrig\w*|traduc\w*|remplac\w*|modifi\w*|tradui\w*`;
const ALL = String.raw`all|both|each|every|these|those|them|alle[ns]?|beiden?|jede[snmr]?|diese|tod[oa]s|ambas|ambos|cada|estas|estos|las (?:dos|tres|cuatro)|tou(?:te)?s|chaque|ces|les (?:deux|trois|quatre)|two|three|four|five|six|zwei|drei|vier|funf|sechs`;
const PUT = String.raw`put|place|set|stand|show|want|see|stell\w*|setz\w*|leg\w*|zeig\w*|pon\w*|coloc\w*|muestra\w*|quiero|met(?:s|tre|tez)|pose\w*|plac\w*|montr\w*`;
const PLACE = String.raw`(?:work|coffee)?table(?:top)?|desk|shelf|kitchen|(?:bath|bed|living|dining)?[ -]?room|garden|park|beach|sand|grass|forest|street|floor|sofa|bed|window(?:sill)?|scene|landscape|mountains?|rocks?|lake|counter|balcony|terrace|nightstand|\w*tisch|regal|kuche|\w*zimmer|garten|strand|wiese|wald|strasse|fussboden|fenster\w*|bett|szene|landschaft|fels\w*|\w*see|balkon|terrasse|mesa|mesilla|roca|lago|encimera|terraza|balcon|estante|cocina|habitacion|salon|jardin|parque|playa|arena|bosque|calle|suelo|ventana|cama|escena|paisaje|etagere|cuisine|chambre|parc|plage|sable|foret|rue|sol|fenetre|canape|lit|paysage|rocher|lac|comptoir`;
const MADE = String.raw`posters?|flyers?|leaflet|advert\w*|ad|banner|card|postcard|collage|brochure|invitation|sheet|menus?|infographic|catalog(?:ue)?s?|\w*plakat|\w*anzeige|\w*karte|broschure|einladung|aushang|katalog\w*|cartel|cart(?:a|ita)|catalogo|afiche|folleto|anuncio|tarjeta|postal|pancarta|invitacion|affiche|depliant|annonce|publicite|pub|banniere|carte`;
const SQUARE = 'square|quadrat\\w*|cuadrad[oa]|carree?', OTHER_SHAPE = 'tall|wide|vertical|horizontal|landscape|portrait|story|banner|hochkant|hochformat|quer\\w*|apaisad[oa]|en hauteur|large|verticale';
const MANY = String.raw`two|three|four|five|several|different|[2-9]|zwei|drei|vier|funf|mehrere|verschiedene\w*|dos|tres|cuatro|cinco|varios|varias|distint[oa]s|deux|trois|quatre|cinq|plusieurs|differente?s`;

/** Lettering that follows a thing, or looks as if it was printed on it. */
const FOLLOWS: readonly RegExp[] = [
  anyOf(both(`${LETTERS}|${WRITE}|logo`, String.raw`(?:a)?round (?:the|its|it)|along (?:the|its)|curv\w*|wrap\w*|follow\w*|(?:rund|rings) um|um (?:den|die|das|ein\w*)|herum|\w*entlang\w*|gebogen|alrededor|la vuelta|rodea\w*|siguiendo|curvad[oa]|autour|entoure\w*|le long|courbe`), 'umschreib\\w*', String.raw`schreib\w* (?:\w+ ){1,4}um(?! (?:den|die|das|ein))`, String.raw`in an? (?:curve|arc|circle)|im (?:bogen|kreis)|entlanglauf\w*|en (?:curva|arco|circulo|arc|arrondi|courbe|cercle)`),
  /“”[^.;!?]{0,60}\b(?:a?round|along|curv\w*|wrap\w*|herum|entlang\w*|alrededor|autour|le long)\b|\b(?:curve|wrap|run)\b[^.;!?]{0,20}“”/iu,
  anyOf(String.raw`(?:as if|like) (?:it (?:was|is|were|had been) )?(?:printed|painted|engraved|embroidered|stitched|stamped)`, String.raw`engrav\w*|embroider\w*|emboss\w*|gravier\w*|eingraviert|gestickt|\w*gedruckt|gepragt|grabad[oa]|bordad[oa]|estampad[oa]|graver|gravee?s?|brode[re]?`, String.raw`print (?:our|the|my|this|it|a)\b[^.;!?]{0,30} (?:on|onto) (?:the|its)`, both('drucke?|imprim\\w*', '(?:auf|en|sur) (?:den|die|das|el|la|le)', 30)),
];
/** What one program of the usual model seldom gets right. `hardKind` says no more than which way a wish goes; this says who leads it. */
const HARD: readonly RegExp[] = [
  // Something away, in the other languages too, or in another color by the verb alone.
  anyOf(GO_AWAY, String.raw`(?:um|ein)(?:ge)?farb\w*|recolou?r\w*|repaint\w*|repei(?:ns|gn)\w*|repint\w*`),
  // Lettering on a thing that is to say something else, or that follows the thing.
  anyOf(both(CHANGE, LETTERS, 25), both(LETTERS, CHANGE, 40), 'says?|saying|steht noch|noch steht|(?:todavia|aun) (?:dice|pone)|dit encore', String.raw`(?:should|must|has to|needs to) (?:now )?(?:say|read)`, both('statt|stattdessen|jetzt|nun', 'stehen|heissen|lauten'), String.raw`(?:debe|deberia|tiene que) (?:decir|diga|ponga)`, String.raw`(?:doit|devrait) (?:dire|indiquer|afficher)`),
  ...FOLLOWS,
  // A made thing with several parts, or a file with layers.
  anyOf(String.raw`(?:(?:its|their) own|separate|own) layers?`, 'layered|psd|photoshop|ebenen?|capas?|calques?', String.raw`collages?`, both(MADE, `${LETTERS}|${MARK}|offer|sale|off`, 160), both(`${LETTERS}|${MARK}`, MADE, 160), both(MADE, 'photos?|pics?|pictures|fotos?|\\w*bild\\w*', 80)),
  new RegExp(String.raw`\b(?:${CHANGE})\b[^.;!?]{0,20}“”[^.;!?]{0,20}“”|\b(?:${MADE})\b[^;!?]{0,160}“”|“”[^;!?]{0,160}\b(?:${MADE})\b`, 'iu'),
  // A repair.
  anyOf(String.raw`scratch\w*|dent(?:s|ed)?|stain(?:s|ed)?|creas\w*|wrinkl\w*|crack(?:s|ed)?|chip(?:ped)?|chips (?:on|in|off)|broken|torn|damag\w*|repair\w*|restor\w*|missing|scuff\w*|smudg\w*|dusty?(?! (?:${COLOR}|rose))|dirt|specks?|rust(?:y|ed)?`, String.raw`kratzer|delle|beule|fleck\w*|knick\w*|falten?|riss(?:e|en)?|sprung|kaputt\w*|\w*gebrochen\w*|\w*gesplittert\w*|fehl(?:t|en|ende\w*)|reparier\w*|ausbesser\w*|restaurier\w*|beschadig\w*|staub\w*|schmutz|rost\w*`, String.raw`aranazo\w*|rayon(?:es|azo)|abolla\w*|mancha\w*|arruga\w*|grietas?|rot[oa]s?(?! (?:la|el|esta?) (?:foto|imagen))|faltan?|repar\w*|restaur\w*|danad[oa]s?|polvo|suciedad|oxido`, String.raw`rayures?|eraflures?|bosses?|taches?|plis?|froisse\w*|fissures?|casse(?:es?|s)?|ebreche\w*|manqu\w*|abime\w*|poussieres?|rouille|dechir\w*|saletes?`),
  // Several that must match, or several made of one.
  anyOf(String.raw`belong together|side by side|next to each other|before and after|matching`, 'look alike', both(String.raw`same|match\w*`, ALL), both(ALL, String.raw`same|alike|match\w*`), String.raw`vorher (?:und |/ ?)?nachher|nebeneinander|einheitlich\w*|(?:zusammen|zueinander) ?passen|passen zu\w*`, both(ALL, String.raw`gleich\w*|selben?`), both(String.raw`gleich\w*|selben?`, ALL), String.raw`antes y despues|lado a lado|a juego`, both(ALL, String.raw`mism[oa]s?|iguales|combin\w*`), both(String.raw`mism[oa]s?|iguales`, ALL), String.raw`avant (?:et |/ ?)?apres|cote a cote|assorti\w*|vont ensemble|pareil\w*|identi\w*`, both(ALL, String.raw`memes?|pareil\w*`), both('memes?', ALL)),
  anyOf(`(?:${MANY}) (?:\\w+ )?(?:times|takes|options|versions?|variants?|variations|colou?rs|mal|varianten|versionen|farben|veces|versiones|variantes|colores|fois|couleurs)`, 'dreimal|zweimal', both(SQUARE, OTHER_SHAPE, 40)),
  // One look for the others, too.
  anyOf(both('first|ersten?|primer[oa]?|premiere?', String.raw`(?:the )?(?:others?|rest)|anderen?|ubrigen|rest|demas|otr[oa]s|autres`, 80)),
  // A thing in a scene, with its light and shadow, and things together as if photographed so.
  anyOf(`(?:on|onto|in|into|at|by|of|auf|an|vor|en|sobre|dans|sur) (?:an?|n?e|ein\\w*|ne[nr]?|una?|une) (?:\\w+ ){0,2}(?:${PLACE})`, both(PUT, `(?:on|onto|in|into|at|by|auf|in|im|ans?|vor|en|sobre|junto a|sur|dans|devant) (?:\\w+ ){0,3}(?:${PLACE})`, 50), String.raw`(?:together|both) (?:in|on) (?:one|a|the same) (?:picture|photo|image)|(?:in|as|like) one (?:picture|photo|image)|group (?:photo|picture|shot)`, String.raw`(?:in|auf) (?:ein|einem|einer) (?:bild|foto) zusammen|zusammen (?:in|auf) ein\w* (?:bild|foto)|gruppenbild`, String.raw`junt[oa]s en una (?:foto|imagen)`, String.raw`ensemble (?:sur|dans) une (?:photo|image)`, String.raw`light (?:comes|coming|falls|falling) from|(?:real|realistic|natural) shadows?|echte[rn]? schatten|sombra (?:real|natural)|ombre (?:reelle|naturelle|realiste)`),
];

const ON_COLOR = String.raw`(?:on|onto|behind|auf|hinter|sobre|detras|sur|derriere) (?:(?:an?|the|plain|pure|soft|solid|warm|clean|ein\w*|rein\w*|un|una|puro|liso|uni|pur) ){0,3}(?:${COLOR})`;
/** One part in another color, in any clause that names a thing and a color and is about no ground, border, lettering or mark. */
const IN_COLOR = anyOf(COLOR), OF_NO_THING = anyOf(GROUND, BORDER, LETTERS, MARK, WRITE, 'ich weiss', String.raw`(?:too|zu|demasiado|trop) (?:\w+ ){0,3}(?:${COLOR})`, ON_COLOR, 'the whites?|das weisse|los blancos|les blancs', String.raw`(?:${COLOR}) (?:\w+ )?(?:behind|dahinter|detras|derriere)`, 'sky|himmel|cielo|ciel|stripes?|duotone|transparen\\w*');
/** “red mug, white background” says which mug it is. */
const DESCRIBED = new RegExp(String.raw`^(?:(?:the|an?|my|our|der|die|das|ein\w*|mein\w*) )?(?:${COLOR}) [a-z]+[.,;]?$`, 'iu'), IS_GROUND = anyOf(GROUND);
const FILLERS = String.raw`a|an|the|in|to|and|it|make|please|very|big|small|top|bottom|left|right|more|bit|of|at|my|der|die|das|den|ein\w*|und|bitte|sehr|ganz|gross\w*|klein\w*|oben|unten|links|rechts|el|la|los|las|un\w*|y|en|por|favor|muy|mas|arriba|abajo|grande|le|les|et|en|tres|plus|haut|bas`;
const isPartInColor = (clause: string): boolean => IN_COLOR.test(clause) && !OF_NO_THING.test(clause) && /[a-z]{3}/iu.test(clause.replace(new RegExp(String.raw`\b(?:${COLOR}|${FILLERS})\b`, 'giu'), ' '));

const ASKS = String.raw`(?:please|just|only|can you|could you|and|then|bitte|nur|kannst du|und|dann|por favor|solo|y|luego|s'il (?:te|vous) plait|juste|seulement|et|puis)`, IT = String.raw`(?:(?:it|this|them|the \w+|that|es|das \w+|die \w+|den \w+|la \w+|el \w+|le \w+|les \w+|las \w+|los \w+) )?`;
const LIGHTER = String.raw`(?:bright|dark|light|warm|cool|small|bigg|larg|wid|tall|sharp)er|square|straight|(?:hell|dunkl|warm|klein|gross|scharf)er|quadratisch|gerade|mas (?:clar|oscur|calid|pequen|grande)\w*|cuadrad[oa]|plus (?:clair|sombre|chaud|petit|grand)e?|carree?`;
/** Begins as a crop, a size, a turn or a change of light does: small, whatever else such a clause says. */
const SMALL_ASK = new RegExp(String.raw`^\W*(?:${ASKS}\W+)*(?:crop\w*|trim|resize|scale|rotate|tilt|straighten|level|brighten|lighten|darken|turn ${IT}(?:a (?:little|bit|tiny)|by \d|slightly|clockwise)|make ${IT}(?:(?:a|tiny|little|bit|much|slightly) )*(?:${LIGHTER}|\d[\d .,x]*(?:px|pixels?|cm|mm|kb|mb))|schneid\w*|zuschneiden|beschneid\w*|dreh\w*|begradig\w*|verkleiner\w*|vergrosser\w*|aufhell\w*|abdunk\w*|mach\w* ${IT}(?:(?:ein|bisschen|etwas|viel) )*(?:${LIGHTER})|recort\w*|gira\w*|enderez\w*|aclar\w*|oscurec\w*|reduc\w*|hazl[oa] (?:un poco )?(?:${LIGHTER})|recadr\w*|rogn\w*|redress\w*|tourn\w*|eclairc\w*|assombr\w*|redui\w*|agrandi\w*|rends?[- ]\w+ (?:un peu )?(?:${LIGHTER}))\b`, 'iu');
const PLAIN_BORDER = '(?:border|frame|margin|rahmen|rand|marco|marquito|borde|cadre|bordure|bord)s?';
/** A border, the ground itself or the tint of the light has nothing behind it that must be made. */
const SOFT_AWAY = new RegExp(String.raw`\b(?:${GO_AWAY}|take(?: off| away)?|no|kein\w*)\s+(?:(?:the|its|any|a|all|den|die|das|der|el|la|los|las|le|les|un\w*|ein\w*|white|black|empty)\s+){0,3}(?:${PLAIN_BORDER}|${GROUND}|tint|cast|noise|space|farbstich|rauschen|tono|ruido|dominante|bruit)\b|\b(?:${PLAIN_BORDER}|${GROUND}|farbstich) (?:weg\w*|entfern\w*)\b|\b(?:without|ohne|sin|sans) (?:\w+ )?(?:shadows?|schatten|sombras?|ombres?)\b`, 'giu');
/** “just add a border” keeps nothing back, as “just the shoe” does. */
const JUST_DO = /^\W*(?:please )?(?:just|only) (?=(?:make|put|write|add|turn|change|give|move|set|use|save|convert|fix|remove|take)\b)/iu;
/** “so I can put text there later”: nothing of it is asked for now. */
const LATER = /\bso (?:that )?(?:i|we) can\b[^.;!?]*|\b(?:room|space|platz|espacio|sitio|place) (?:for|fur|para|pour)\b[^.;,!?]*|\b(?:sharp|big|large|good) enough for\b[^.;,!?]*/giu;
const NO_COLORS = /\bblack (?:and|&) white\b|\bschwarz-?weiss\b|\bblanco y negro\b|\bnoir et blanc\b/giu;
const CLAUSE = /(?<=[.,;!?])\s+|\s+(?=(?:and|then|but|und|dann|aber|y|luego|pero|et|puis|mais)\s)/u;
const QUOTED = /["“„«»][^"“”„«»]*["”“«»]|(?<![\p{L}\p{N}])['‘][^'‘’]*['’](?![\p{L}\p{N}])/gu;
/** The name of a file says nothing of what shall happen to it. */
const FILE_NAME = /[\p{L}\p{N}_()[\].-]+\.(?:jpe?g|png|webp|gif|heic|avif|tiff?|ps[db]|pdf|svg|csv|txt)\b/giu;
/** “do not remove anything”: what shall stay out of it. “I don't want the sticker” is another thing, so a verb for it has to follow. */
const NOT_ASKED = new RegExp(String.raw`\b(?:do not|don'?t|never|not|without|nothing|nichts?|kein\w*|ohne|no|nada|sin|ne|rien|sans)\b(?:\s+[\w']+){0,4}?\s+(?:zu )?(?:${CHANGE}|(?:remov|eras|delet|entfern|losch|elimin|enlev|supprim|retir|effac|retouch|retoc|borr|weg|freistell)\w*|quit(?:ar|es|en)|touch\w*|toc\w*|toqu\w*|anfass\w*)\b(?:\s+(?:anything|else|any of it|the \w+|nada|mas|rien|d'autre|sonst|etwas|was))*|\bn'(?:enlev|effac|en )\w*(?: rien| pas)?|\bpas de \w+(?: ni (?:de )?\w+)?`, 'giu');
const VERBS = String.raw`make|put|take|get|give|turn|change|replace|swap|add|set|show|let|fix|keep|leave|use|crop|cut|place|move|clean|mach\w*|nimm|setz\w*|stell\w*|leg\w*|geb\w*|gib|lass\w*|tausch\w*|farb\w*|schneid\w*|haz\w*|pon\w*|quit\w*|sac\w*|cambi\w*|dej\w*|met\w*|fai\w*|enlev\w*|chang\w*|ajout\w*|rempla\w*|laiss\w*|${GO_AWAY}`;
/** From here on a clause holds the words that are to stand on the picture. */
const WRITES = new RegExp(String.raw`^\W*(?:${ASKS}\W+)*(?:(?:${WRITE}|inscri\w*|marque)\b|(?:add|put|place|set|setz\w*|mach\w*|pon\w*|anad\w*|agreg\w*|ajout\w*|met\w*) (?:(?:the|a|this|den|einen|el|un|le|ce|les|las|die) )?(?:text\w*|words?|title|headline|caption|worte?|titel|uberschrift|palabras?|titulo|mots?|titre)\b|(?:text|title|headline|caption|titel|uberschrift|titulo|texto|titre|texte)\b\W*(?:\w+)?\s*:|(?:\w+ ){0,6}\w*schreiben$)`, 'iu');
/** With a place named, the words to write are at their end. */
const AT_PLACE = anyOf('top|bottom|across|under|above|over|behind|below|beside|next to|middle|corner|left|right|in the sky|on it', 'oben|unten|druber|drunter|unter|uber|neben|hinter|mitte|ecke|links|rechts|drauf', 'arriba|abajo|encima|debajo|centro|esquina|izquierda|derecha', 'en haut|en bas|dessus|dessous|au milieu|au centre|coin|gauche|droite');
const GOES_ON = new RegExp(String.raw`^(?:and|und|y|et) (?!(?:${VERBS}|${WRITE})\b)`, 'iu');

/** Words of a small wish: with one of them in it a clause can be one. */
const SMALL = anyOf(
  String.raw`\d+ ?(?:x|by|mal|por|sur|:) ?\d+|\d+ ?(?:px|pixels?|pixeles|kb|mb|cm|mm|dpi)|a[3-6]|jpe?g|png|webp|format\w*|sizes?|resiz\w*|crop\w*|square|story|landscape|portrait|upright|wide|tall|width|height|fill\w*|whole|zoom\w*|cent(?:er|re)\w*|centrad[oa]|half|rows?|mov(?:e|er|ed)|rename|quadrat\w*|(?:quer|hoch)(?:format|kant)|grosse|breit\w*|hoh?e|hoch|mittig|zuschneiden|cuadrad[oa]|formato|tamano|ancho|alto|vertical|horizontal|recort\w*|carree?|taille|large(?:ur)?|haut(?:eur)?|recadr\w*`, LIGHTER,
  String.raw`light\w*|bright\w*|contrast\w*|dark\w*|gloomy|warm\w*|cold|cool|punch|moody|glow|exposure|licht|dunkel\w*|hell\w*|kontrast\w*|aufhell\w*|kalt|luz|contraste|oscur[oa]s?|clar[oa]s?|calid[oa]s?|fri[oa]s?|lumiere|lumineu\w*|sombres?|claire?s?|chaude?s?|froide?s?`,
  String.raw`blur\w*|focus|unscharf\w*|verwischt|desenfo\w*|borros[oa]|flou\w*|nette?|straight\w*|crooked|wonky|tilted|leans?|level|horizon\w*|gerade\w*|schief|kippt|krumm|rect[oa]|torcid[oa]|endere\w*|droite?|penche|redress\w*|de travers`,
  String.raw`mirror\w*|flip\w*|spiegel\w*|espej\w*|miroir|stickers?|aufkleber|pegatina|autocollant|png|draw|label the|prices?|title|headline|lines?|preise?|titel|precios?|titulo|prix|titre|transparen\w*|logo\w*|badge|arrows?|pfeile?|flechas?|fleches?|duotone|${GROUND}|${PLAIN_BORDER}`, ON_COLOR);
/** Words that ask for nothing by themselves. */
const IDLE = anyOf(FILLERS, String.raw`(?:${COLOR})(?:ish)?|\d+|\w|is|are|was|be|this|that|these|those|them|its|our|your|me|i|we|you|he|she|they|so|as|if|with|for|from|on|onto|into|by|too|not|no|but|then|there|here|all|each|both|one|some|any|same|just|only|also|can|could|want|need|have|has|get|give|put|set|change|move|keep|leave|stays?|save|export|convert|looks?|seems?|little|slightly|tiny|thin|top|bottom|left|right|middle|corner|thick|plain|pure|solid|soft|simple|clean|nice|picture|photo|image|pic|file|shop|website|web|instagram|insta|post|thanks|thx|ok|around|round|behind|under|above|near|about|less|much|really|than|when|like|space|room|add|use|color(?:ed)?|colour`,
  String.raw`ist|sind|war|dies\w*|mein\w*|unser\w*|mir|mich|ich|wir|es|so|als|mit|fur|von|vom|auf|aufs|ins|in|im|am|an|aus|bei|zu|zum|zur|nicht|aber|dann|da|hier|alle|nur|noch|auch|mal|kann|konnen|will|brauch\w*|hatt\w*|habe?|hat|mach\w*|speicher\w*|lass\w*|bleib\w*|etwas|bisschen|wenig|dunn\w*|dick\w*|einfach\w*|rein\w*|glatt\w*|schon|bild\w*|foto\w*|datei|shop|drum|drumrum|herum|dahinter|hinter|unter|uber|mehr|weniger|viel|ab|soll\w*|richt\w*|stell\w*|setz\w*`,
  String.raw`es|esta|estan|este|estos|mi|nuestr[oa]|me|te|lo|se|que|con|para|de|del|al|no|pero|luego|aqui|todo|solo|tambien|puedes?|quiero|necesito|pon\w*|haz\w*|dej\w*|guard\w*|export\w*|algo|poco|fin[oa]|delgad[oa]|grues[oa]|lis[oa]|simple|bonit[oa]|imagen|foto\w*|archivo|tienda|web|alrededor|detras|debajo|encima|menos|mucho|gracias|porfa|como`,
  String.raw`est|sont|c'?est|ce|cet|cette|ces|mon|ma|notre|moi|je|on|que|qu|avec|pour|de|du|des|au|aux|pas|ne|mais|puis|ici|tout|juste|aussi|peux|veux|faut|met\w*|fai\w*|laiss\w*|enregistr\w*|export\w*|un|peu|fin|fine|epais|uni|simple|joli|image|photo|fichier|boutique|site|autour|derriere|sous|sur|dessus|moins|trop|merci|svp|stp|remet\w*`);
const isUnknown = (word: string): boolean => !IDLE.test(word) && !SMALL.test(word) && !/^[A-Z]{2,}$/u.test(word);
/** “lose the …”, “zap it”: an order in a word that is not known. */
const ORDER = /^\W*(?:(?:please|just|and|then|bitte|und|y|et|por favor) )*([a-z']+)[ -](?:the|that|this|those|these|my|our|it|them|den|die|das|der|dies\w*|mein\w*|mir|es|el|la|los|las|le|les|ce\w*|mi|mon|ma|moi)\b/iu;
/** Words that are not known: in a clause that names something small, the things it is about; in any other, fewer. */
const MOST_BESIDE = 6, MOST_ALONE = 4;
function isSmallClause(clause: string): boolean {
  const order = ORDER.exec(clause)?.[1], unknown = (clause.match(/[a-z\d']+/giu) ?? []).filter(isUnknown).length;
  return !(order && isUnknown(order)) && unknown <= (SMALL.test(clause) || clause.includes('“”') ? MOST_BESIDE : MOST_ALONE);
}
const QUESTION = /^\W*(?:which|what|how|is|are|does|welche|was|wie|ist|cual|como|quel\w*|comment|est-ce)\b/iu;

export type WishSize = 'hard' | 'small' | 'unsure';
/**
 * How much a wish asks of who writes it, from its words alone. The one place that says so: a better way, such as one word asked of a small model,
 * belongs in here. `small` only where nearly every word of it is known and asks for something small; `unsure`: neither that nor a hard kind, in whatever
 * language or wording.
 */
export function sizeOfWish(wish: string): WishSize {
  // Whether somebody's mark may go at all is said on the short way, by whoever is asked there.
  if (goesTheShortWay(wish)) return 'small';
  const words = plainly(withoutLettering(wish.replace(FILE_NAME, 'it')).replace(QUOTED, ' “” ')).replace(NOT_ASKED, ' ').replace(JUST_DO, '').replace(LATER, ' ').replace(NO_COLORS, 'duotone').replace(SOFT_AWAY, ' border ').replace(/\s+/gu, ' ').trim();
  const written: string[] = [], rest: string[] = [];
  let isText: boolean = false, isSmall: boolean = false;
  for (const clause of words.split(CLAUSE)) {
    const isOn: boolean = isText && GOES_ON.test(clause), writes: boolean = !isOn && WRITES.test(clause);
    isText = (isOn || writes) && !AT_PLACE.test(clause);
    if (isOn || writes) written.push(clause); else if (SMALL_ASK.test(clause)) isSmall = true; else rest.push(clause);
  }
  const left = rest.join(' ');
  if (hardKind(left) ?? (HARD.some((kind) => kind.test(left)) || rest.some((clause) => isPartInColor(clause) && !(IS_GROUND.test(left) && DESCRIBED.test(clause))) || written.some((one) => FOLLOWS.some((kind) => kind.test(one))))) return 'hard';
  if (QUESTION.test(left)) return 'small';
  return (isSmall || written.length > 0 || SMALL.test(left) || left.includes('“”')) && rest.every(isSmallClause) ? 'small' : 'unsure';
}
const MOST_OF_A_NOD = 5;
/** A small wish led by the strongest model costs a little of the plan, a hard one led by the usual one a wrong picture. */
/** `before`: what was asked last of the same picture. “A bit less” says nothing by itself, and is as hard as that was. */
export function isHardWish(wish: string, before?: string): boolean {
  const size = sizeOfWish(wish);
  return size === 'unsure' && before !== undefined && wish.trim().split(/\s+/u).length <= MOST_OF_A_NOD ? sizeOfWish(before) !== 'small' : size !== 'small';
}

/** Of one wish: once the strongest model gave no answer it is not asked again, on the short road or at the desk. */
export interface Strongest { readonly isGone: () => boolean; readonly onGone: (error: unknown) => void }
/** `tell` hears once that the usual model goes on, and why. */
export function openStrongest(tell: (words: string) => void): Strongest {
  let isGone = false;
  return { isGone: () => isGone, onGone: (error) => { if (isGone) return; isGone = true; tell(goesOnWords(error)); } };
}

/** The engine's door hands on only a sentence (chainClient.ts), and it is this one. */
const usedUpIn = (error: unknown): string | null => (error instanceof WriterError ? (error.code === 'plan-used-up' ? usedUpWords(error.until) : null) : error instanceof Error && error.message.startsWith(USED_UP) ? error.message : null);
function goesOnWords(error: unknown): string {
  const { name, next } = gearOf('claude'), usedUp = usedUpIn(error);
  return usedUp ? `Your Claude plan has no ${next!.name!} left for now. ${usedUp.slice(usedUp.indexOf('. ') + 2)} ${name!} went on with this.` : `${next!.name!} gave no answer, so ${name!} went on with this.`;
}

const NO_ANSWER: ReadonlySet<WriterTrouble> = new Set<WriterTrouble>(['failed', 'plan-used-up', 'timeout']);
/** The writer of a hard wish. */
export const strongestFirst = (write: RoadJob['write'], { isGone, onGone }: Strongest): RoadJob['write'] => async (prompt, pictures, _who, signal) => {
  if (!isGone()) try { return await write(prompt, pictures, 'large', signal); } catch (error) {
    if (signal.aborted || !(error instanceof WriterError) || !NO_ANSWER.has(error.code)) throw error;
    onGone(error);
  }
  return write(prompt, pictures, 'small', signal);
};
