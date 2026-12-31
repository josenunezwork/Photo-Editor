/**
 * Everyday words and Ask tool-routing paths for recently added on-device tools.
 * Shared by Search Commands (`searchWords.ts` / `commandAliases.ts`) and Ask (`askEditorCommands.ts`)
 * so both find the same tool first and Ask opens it instead of saying it cannot.
 */

export const RECENT_TOOL_ALIASES: Readonly<Record<string, string>> = {
  'background blur': 'blur the back blur the background',
  'add qr code': 'qr qrcode barcode bar code wifi wi-fi vcard ean upc code 128 price tag code',
  'passport or id photo': 'passport id photo visa picture biometric headshot',
  'export moving picture': 'moving picture gif gifs mp4 animate animated animation loop boomerang ken burns film clip short film',
  'join into a panorama': 'panorama panoramic stitch stitch photos wide photo photomerge merge panorama',
  'move a thing': 'move object move something move person move part of photo rearrange content aware move',
  'change words in photo': 'change words change text replace words replace text edit text in photo change sign change label change price tag fix typo wrong word',
  'hide private details': 'censor pixelate mosaic blur face hide faces hide names cover text cover names black out blur license plate number plate redact anonymize privacy private details',
  'combine group photos': 'group photo group shot blinking blinked closed eyes open eyes swap face face swap best take everyone smiling merge group',
  'touch up portrait': 'portrait face shine eye bags',
  'add light': 'add light lamp relight fill light brighten corner dark corner face in shade studio light',
  'choose by eye': 'variations compare versions which looks better lighter or darker warmer or cooler',
  'clean up a page': 'clean up page receipt scan scan page scan receipt whiteboard flatten page whiten paper make page white paper shadow fold crease',
  'restore old photo': 'restore old photo old family photo old print photo restoration fix old photo repair old photo faded family picture old snapshot',
  sky: 'change sky better sky blue sky bluer sky gray sky dull sky dramatic sky golden hour sky evening sky sunset sky',
  'add from another photo': 'from another photo another picture add object add person composite compositing match lighting',
  'turn into shapes': 'image trace trace logo trace drawing trace signature vectorize vectorise convert to vector turn into vector svg vector shapes',
  'words on photo': 'title headline subtitle quote magazine cover poster flyer invitation',
  shape: 'ready shape ready shapes heart speech bubble thought bubble callout badge sign',
  'draw line': 'line straight line rule divider segment draw line line tool shape',
  'replace contents': 'replace photo swap photo replace image swap image replace picture swap picture change layer photo',
  print: 'proof soft proof paper proof print proof',
  'save look': 'save look save this look save my look save current look save preset save effect preset create look',
  'browse looks': 'my looks saved looks custom looks make a look from photos look from photos match mood from photos copy look from photos match style from photos',
};

export const RECENT_TOOL_PHRASES: Readonly<Record<string, readonly string[]>> = {
  'background blur': [
    'blur the back', 'blur back', 'blur the background', 'blur background', 'blurry background', 'blurred background',
    'soft background', 'blur behind', 'portrait mode', 'portrait blur', 'bokeh', 'lens blur', 'shallow depth of field', 'out of focus background',
  ],
  'add qr code': [
    'qr', 'qr code', 'qrcode', 'add qr', 'make qr', 'make a qr code', 'qr maker', 'wifi qr', 'wifi qr code', 'wi-fi qr',
    'barcode', 'bar code', 'add barcode', 'add a barcode', 'make barcode', 'ean', 'upc', 'code 128',
  ],
  'passport or id photo': [
    'passport', 'passport photo', 'passport picture', 'id photo', 'id picture', 'visa photo', 'visa picture', 'visa',
    'biometric photo', '2×2 headshot', '2×2 photo', 'headshot photo',
  ],
  text: [
    'curved text', 'curve text', 'text on curve', 'arc text', 'arched text', 'circular text',
    'text in circle', 'text in a circle', 'bend text', 'warp text', 'wavy text', 'round text', 'badge text',
  ],
  pen: ['text on path', 'text along path', 'text along a path', 'type on path', 'put text on path', 'put text on this path'],
  'export moving picture': [
    'moving picture', 'gif', 'gifs', 'make gif', 'make a gif', 'export gif', 'save as gif', 'export mp4', 'export as mp4',
    'save as mp4', 'animate', 'animate photo', 'animate this photo', 'animation', 'animated', 'loop', 'looping', 'boomerang', 'ken burns', 'short film', 'film clip',
  ],
  'join into a panorama': [
    'panorama', 'panoramic', 'make panorama', 'make a panorama', 'panorama maker', 'stitch', 'stitch photos', 'stitch pictures',
    'stitch images', 'photo stitch', 'join panorama', 'join wide photos', 'wide photo', 'wide panorama', 'photomerge', 'merge panorama',
  ],
  'move a thing': [
    'move object', 'move an object', 'move something', 'move person', 'move thing', 'move part of photo',
    'put it elsewhere', 'put it somewhere else', 'put somewhere else', 'content aware move', 'content-aware move', 'rearrange',
  ],
  'change words in photo': [
    'change words', 'change words in photo', 'change the words on the sign', 'change words on sign', 'replace words',
    'replace text', 'replace text in photo', 'edit text in photo', 'words in photo', 'change sign', 'change label',
    'change date', 'change price', 'change the price tag', 'change price tag', 'fix typo', 'fix a typo in the photo', 'wrong word',
  ],
  'hide private details': [
    'hide private details', 'hide private info', 'censor private info', 'blur license plate', 'blur licence plate',
    'blur number plate', 'hide license plate', 'hide plate', 'blur plate', 'blur face', 'blur faces', 'hide face',
    'hide faces', 'hide names', 'hide the names', 'cover text', 'cover names', 'black out', 'pixelate face', 'redact', 'redact address', 'censor', 'anonymize', 'blur out',
  ],
  'combine group photos': [
    'combine group photos', 'combine group', 'merge group', 'group photo', 'group shot', 'fix blinking',
    'fix blinking in group photo', 'blinking', 'blinked', 'closed eyes', 'someone has closed eyes', 'open eyes',
    'eyes closed', 'swap face', 'swap face from another shot', 'face swap', 'best take', 'everyone smiling', 'everyone looks good',
  ],
  'convert photos': [
    'convert photos', 'batch convert', 'batch convert photos', 'heic', 'heic to jpg', 'heic to jpeg', 'iphone photos',
    'compress photos', 'compress many photos', 'shrink photos', 'photos to pdf', 'turn photos into pdf', 'images to pdf',
    'jpg to pdf', 'png to jpg', 'jpg to png', 'webp to jpg', 'jpg to webp',
  ],
  'touch up portrait': [
    'touch up portrait', 'retouch portrait', 'portrait retouch', 'retouch face', 'touch up face', 'dark circles',
    'fix dark circles', 'under eye', 'under eyes', 'eye bags', 'bags under eyes', 'tired eyes', 'look less tired',
    'face shine', 'remove face shine', 'shiny skin', 'shiny face', 'oily skin',
  ],
  'add light': [
    'add light', 'add light to a dark corner', 'add light to dark corner', 'relight', 'relight face', 'relight the face',
    'fill light', 'fill light on face in shade', 'face in shade', 'brighten corner', 'dark corner',
    'put a lamp on the left', 'put a lamp on the right', 'studio light',
  ],
  'choose by eye': [
    'choose by eye', 'variations', 'show variations', 'compare versions', 'compare lighter or darker',
    'which looks better', 'let me pick which looks better', 'lighter or darker', 'warmer or cooler', 'warmer or cooler versions',
  ],
  'clean up a page': [
    'clean up page', 'clean up a page', 'clean page', 'clean up a receipt', 'clean up receipt', 'clean receipt',
    'scan', 'scan receipt', 'flatten page', 'flatten photographed page', 'photographed page', 'whiten paper',
    'whiten paper background', 'white paper', 'make page white', 'make this page white', 'whiteboard', 'scan whiteboard', 'scan whiteboard notes', 'whiteboard notes',
    'clean document', 'scan document', 'scan page', 'straighten page',
  ],
  'restore old photo': [
    'restore old photo', 'fix old photo', 'repair old photo', 'repair old print', 'fix faded family picture',
    'faded family picture', 'faded family photo', 'bring back old snapshot', 'old family photo', 'old print', 'photo restoration',
  ],
  sky: [
    'better sky', 'change sky', 'blue sky', 'bluer sky', 'gray sky', 'dull sky', 'fix dull gray sky',
    'dramatic sky', 'make the sky dramatic', 'make sky dramatic', 'sky dramatic', 'golden hour sky', 'evening sky', 'sunset sky',
  ],
  'add from another photo': [
    'add from another photo', 'from another photo', 'add person from another photo', 'add object from another photo',
    'put object from another picture', 'put object from another photo', 'composite into photo', 'composite into this photo',
    'bring someone in and match lighting', 'match lighting',
  ],
  'turn into shapes': [
    'turn into shapes', 'image trace', 'trace image', 'trace logo', 'trace drawing', 'trace drawing to svg',
    'trace signature', 'signature to svg', 'signature to vector', 'turn signature into vector', 'vectorize',
    'vectorize logo', 'vectorise', 'convert to vector', 'turn into vector', 'photo to vector', 'drawing to vector',
    'logo to svg', 'drawing to svg', 'turn into svg',
  ],
  'words on photo': [
    'words on photo', 'add title', 'add a title', 'headline', 'add headline', 'magazine cover',
    'magazine cover headline', 'poster title', 'put a quote on photo', 'put quote on photo', 'add quote', 'flyer', 'invitation',
  ],
  'browse looks': [
    'make a look from photos', 'look from photos', 'match mood from photos', 'copy look from photos', 'match style from photos',
  ],
};

/** Additional Search Commands everyday phrases not already in `searchWords.ts`. */
export const RECENT_TOOL_SEARCH_WORDS: ReadonlyArray<readonly [targets: readonly string[], phrases: readonly string[]]> = [
  [['Filter > Background Blur'], ['blur back', 'blur the back']],
  [['File > Passport or ID Photo'], ['visa', 'visa picture', 'id picture', '2×2 headshot', '2×2 photo', 'headshot photo']],
  [['File > Join into a Panorama'], ['make panorama', 'join wide', 'join wide photos', 'wide panorama']],
  [['Edit > Move a Thing'], ['put somewhere else', 'somewhere else', 'move thing', 'rearrange object']],
  [['File > Convert Photos'], ['turn photos into pdf', 'photos into pdf', 'compress many photos', 'save all open photos', 'save all photos small', 'small enough to email', 'without location', 'numbered', 'numbered files', 'for a listing', 'file size limit', 'max file size', 'longest side']],
  [['File > New Collage from Photos'], ['page of photos', 'page of six photos', 'photos on a4', 'photos on one page', 'print six photos', 'four photos', 'two photos', 'three photos', 'photo grid', 'views in one picture']],
  [['Image > Auto White Balance'], ['true color', 'natural color', 'yellow lamp light', 'indoor light', 'warm cast']],
  [['Tools > Healing Brush'], ['crumb', 'crumbs', 'speck', 'specks']],
  [['Filter > Touch Up Portrait'], ['remove face shine', 'less face shine', 'fix dark circles']],
  [['Image > Clean Up a Page'], [
    'clean up receipt', 'clean receipt', 'whiten paper background', 'make page white', 'make this page white', 'scan', 'scan whiteboard', 'scan whiteboard notes', 'whiteboard notes',
  ]],
  [['Edit > Hide Private Details'], [
    'cover text', 'cover names', 'hide names', 'hide the names', 'hide phone number',
  ]],
  [['File > Replace Contents'], ['replace photo', 'swap photo', 'replace image', 'swap image', 'replace picture', 'swap picture', 'change picture']],
  [['File > Print'], ['proof', 'two pages', 'a4 pdf', 'export a4 pdf', 'print two pages']],
  [['Image > Restore Old Photo'], ['fix faded family picture', 'faded family picture', 'faded family photo', 'repair old print', 'bring back old snapshot', 'old snapshot', 'make this look like new', 'make it look like new']],
  [['Image > Shadows-Highlights'], ['glare', 'window glare', 'print glare', 'glare on photo']],
  [['Image > Sky'], ['fix dull gray sky', 'make sky dramatic', 'sky dramatic', 'golden hour sky']],
  [['Layer > Add from Another Photo'], ['from another picture', 'another picture', 'put object from another picture', 'add person from another photo', 'composite into photo', 'bring someone in and match lighting']],
  [['Layer > Turn into Shapes'], ['turn signature into vector', 'signature into vector', 'trace drawing to svg', 'extract drawing']],
  [['Looks > Save Look'], ['save look', 'save this look', 'save my look', 'save current look', 'save as look', 'save effect preset']],
  [['Looks > Browse Looks'], [
    'my looks', 'saved looks', 'custom looks',
    'make a look from photos', 'look from photos', 'match mood from photos', 'copy look from photos', 'match style from photos',
  ]],
  [['Tool Options > Draw Line'], [
    'draw line', 'draw a line', 'draw straight line', 'draw a straight line', 'straight line',
    'add line', 'add a line', 'line tool', 'make a line', 'draw divider', 'horizontal line', 'vertical line',
  ]],
  [['Layer > New Layer'], ['add layer', 'create layer', 'blank layer', 'empty layer']],
  [['Layer > Merge Selected as HDR (Exposure Fusion)'], [
    'hdr', 'exposures', 'merge exposures', 'combine exposures', 'bracket', 'bracketed', 'exposure bracket',
    'dark and bright shots',
  ]],
  [['Image > Same in Another Size'], ['postcard', 'make postcard', 'postcard size', 'collage size', 'resize collage', 'collage in another size']],
  [['Select > Replace Background'], [
    'use another photo as the background', 'photo as background', 'photo as the background', 'another photo behind',
    'put me in front of this picture', 'swap background with photo', 'replace background with another photo',
  ]],
];

/** Own-photo noun phrase: requires an own-photo determiner or source qualifier, so bare "a beach photo" stays with the paid engine. */
const PHOTO_NOUN = '(?:photo|photograph|picture|pic|image|shot|file)s?';
const PHOTO_SOURCE = '(?:of mine|i (?:have|took|opened|already have)|from (?:my )?(?:computer|disk|files?|tabs?)|in (?:the )?(?:other|another|second) tab)';
const OWN_PHOTO_REF = `(?:(?:(?:another|the other|other|different|second|open|that|this|my|our|one of (?:my|our|the)(?: other)?|an? (?:other|different|second|own|separate|local|saved|open)) (?:(?:[\\p{L}-]+ ){0,2})?${PHOTO_NOUN}(?: ${PHOTO_SOURCE})?)|(?:(?:an?|the) (?:(?:[\\p{L}-]+ ){0,2})?${PHOTO_NOUN} ${PHOTO_SOURCE}))`;
const BACKDROP_SUBJECT = '(?:me|us|him|her|them|it|this|that|(?:the|this|that|my|our) (?:[\\p{L}-]+ ){0,2}[\\p{L}-]+)';
const TRAILING_SAFE = '(?: (?:instead|here|now))?';
const BACKDROP_COMPOUND_RE = /\b(?:and|then|also)\s+(?:then |also )?(?:make|remove|erase|delete|brighten|darken|lighten|blur|sharpen|crop|rotate|turn|straighten|flip|resize|replace|change|add|put|write|export|save|fix|clean|warm|cool|adjust|retouch|smooth|whiten)\b/u;
const PHOTO_BACKDROP_PATTERNS: readonly RegExp[] = [
  new RegExp(`^(?:use|set|make|pick|choose) ${OWN_PHOTO_REF} (?:as|for) (?:the |my |this |a )?(?:background|backdrop)${TRAILING_SAFE}$`, 'u'),
  new RegExp(`^(?:replace|change|swap|switch|trade) (?:(?:the |this |my |its )?(?:background|backdrop)|what(?:'s| is) behind ${BACKDROP_SUBJECT}) (?:with|to|for|into) ${OWN_PHOTO_REF}${TRAILING_SAFE}$`, 'u'),
  new RegExp(`^(?:put|place|set|stand|drop) ${BACKDROP_SUBJECT} (?:in front of|against) ${OWN_PHOTO_REF}${TRAILING_SAFE}$`, 'u'),
  new RegExp(`^(?:put|place|set|stick|drop|use|add) ${OWN_PHOTO_REF} (?:(?:behind|in the background(?: of| behind)?) ${BACKDROP_SUBJECT}|as (?:the |a )?(?:background|backdrop))${TRAILING_SAFE}$`, 'u'),
];

/** True when the person asks to put one of their own photos behind the subject (never compound requests or invented scenes). */
export function isPhotoBackdropRequest(spoken: string): boolean {
  const clean = spoken.trim().toLowerCase().replace(/[’‘]/gu, "'").replace(/[.!?]+$/u, '');
  if (BACKDROP_COMPOUND_RE.test(clean)) return false;
  return PHOTO_BACKDROP_PATTERNS.some((pattern) => pattern.test(clean));
}

/**
 * Whole sentences that mean one command and nothing else. They stand above the names of layers and above what the
 * learned reader makes of them.
 */
/** The whole photo, named or not: a thing in it that is to turn is no work for a menu. */
const WHOLE = '(?: (?:it|this|that|(?:the|this|my) (?:whole )?(?:photo|picture|image)))?', QUARTER = '(?:(?:by )?90 ?(?:°|degrees?)? )?';
const SURE_ASK_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [new RegExp(`^(?:turn|rotate)${WHOLE} ${QUARTER}(?:(?:to the )?right|clockwise)$`, 'u'), 'editor.image.rotate-90-cw'],
  [new RegExp(`^(?:turn|rotate)${WHOLE} ${QUARTER}(?:(?:to the )?left|counter-?clockwise|anti-?clockwise)$`, 'u'), 'editor.image.rotate-90-ccw'],
  [new RegExp(`^(?:turn|rotate)${WHOLE} (?:upside down|(?:by )?180 ?(?:°|degrees?)?)$`, 'u'), 'editor.image.rotate-180'],
  [new RegExp(`^(?:mirror${WHOLE}|(?:flip|mirror)${WHOLE} horizontally)$`, 'u'), 'editor.image.flip-horizontal'],
  [new RegExp(`^(?:flip|mirror)${WHOLE} vertically$`, 'u'), 'editor.image.flip-vertical'],
  [/^crop(?: (?:it|this|that|(?:the|this|my) (?:photo|picture|image)))?$/u, 'tool:crop'],
  [/^(?:merge|flatten|combine) (?:all )?(?:(?:the|my|these|all) )*layers(?: together)?$/u, 'editor.image.flatten-image'],
  [/^make (?:(?:it|this|(?:the|this|my) (?:photo|picture|image)) )?(?:clear|clearer)$/u, 'editor.image.clarity'],
  [/^(?:colou?r|colou?ri[sz]e) (?:it|this|(?:the|this|my) (?:old |black and white )?(?:photo|picture|image))(?: in)?$/u, 'editor.image.color-old-photo'],
  [/^cut (?:me|him|her|them|us|(?:the|this|my) (?:person|man|woman|girl|boy|child|dog|cat)) out(?: of (?:it|this|(?:the|this) (?:photo|picture|background)))?$/u, 'editor.select.subject'],
  [/^(?:add|put|write|place|stamp) (?:the |a |an |my |our |today's )?(?:date|year|name|caption|title|copyright|words)\b.*\b(?:corner|top|bottom|middle)$/u, 'editor.layer.words-on-photo'],
  [/^add (?:the |a |an |my |our |today's )?(?:date|year|name|caption|copyright)$/u, 'editor.layer.words-on-photo'],
  [/^(?:(?:add|make|create) )?(?:a )?(?:new )?(?:black and white|black & white) (?:adjustment )?layer$/u, 'editor.image.black-white'],
  [/^make (?:the |my |this )?(?:text|words|letters|lettering|writing|title|headline|caption) (?:(?:a )?(?:bit|little|lot) )?(?:red|orange|yellow|green|blue|purple|pink|brown|black|white|gr[ae]y|gold|bold|italic)$/u, 'tool:text'],
  // A flat thing seen from the side; the photo itself is straightened by turning it.
  [/^(?:make|get|turn|lay|have|show|see|view) (?:me )?(?:the|this|that|my|our|a) (?:\p{L}+ )?(?:page|poster|screen|sign|receipt|document|letter|whiteboard) .*(?:flat|straight|square|from the front|head[- ]on)$/u, 'editor.image.clean-up-page'],
  [/^(?:straighten|square)(?: out| up)? (?:the|this|that|my|our|a) (?:\p{L}+ )?(?:page|poster|screen|sign|receipt|document|letter|whiteboard)$/u, 'editor.image.clean-up-page'],
  [/^(?:move|bring|send|put) (?:the |this |my |that )?(?:group|layer) (?:all the way )?to (?:the )?(?:top|front)$/u, 'editor.layer.move-layer-to-top'],
  [/^(?:move|bring|send|put) (?:the |this |my |that )?(?:group|layer) (?:all the way )?to (?:the )?(?:bottom|back)$/u, 'editor.layer.move-layer-to-bottom'],
  [/^(?:straighten|fix) (?:up )?(?:the |these |those )?(?:walls?|buildings?|house|verticals|vertical lines)$/u, 'tool-options:crop:straighten'],
  [/^crop (?:(?:it|this|the (?:photo|picture|image)) )?for (?:insta|instagram|ig|facebook|tiktok|a story|social media)$/u, 'tool:crop'],
  [/^(?:rotate|turn|tilt) (?:(?:it|this|(?:the|this|my) (?:photo|picture|image)) )?(?:(?:just )?a (?:little|bit|touch|tiny bit)|slightly)(?: (?:to the )?(?:left|right|clockwise|counterclockwise))?$/u, 'tool-options:crop:straighten'],
  [/^make (?:it|this|(?:the|this|my) (?:photo|picture|image)) (?:a )?(?:vertical|portrait|landscape|horizontal)(?: format| orientation)?$/u, 'tool:crop'],
  [/^make (?:the |this |my )?(?:photo|picture|image) (?:small|smaller|less big)$/u, 'editor.image.image-size'],
  [/^(?:send|share|mail|e-?mail) (?:(?:it|this|(?:the|this|my) (?:photo|picture|image)) )?(?:by|via|through|over|as an?|in an?) (?:e-?mail|mail|whatsapp|message|text message)$/u, 'editor.file.export-as'],
  [/^make (?:the |those |these )?(?:vertical lines|verticals|walls|buildings?|lines) straight$/u, 'tool-options:crop:straighten'],
  // Things in the photo itself are healed away; a layer of that name is not meant.
  [/^(?:remove|erase|delete|take (?:out|away|off)|get rid of|clean (?:up|off)) (?:the |that |those |this |an? |all (?:the )?)?(?:(?:date|time) ?stamps?|date|price ?tags?|tags?|stickers?|trash(?: can)?|bin|garbage|sign|cars?|people|strangers?|tourists?|crumbs?|stains?|fingerprints?|smudges?|reflections?|(?:man|woman|person|guy|people|strangers?) (?:behind|beside|next to|in|on|from|at) .+)$/u, 'tool:heal'],
  [/^(?:put|write|add|type) (?:my name|our name|the name|the price|a price|the date|a date)(?: (?:on|in|at|over|under) .+)?$|^sign (?:it|the (?:photo|picture))$/u, 'editor.layer.words-on-photo'],
  [/^(?:add|put) (?!an? (?:frame|border)$)an? (?:(?:thin|thick|simple|small|wide|nice) )*(?:(?:black|white|gr[ae]y|red|blue|green|gold|colored) )?(?:frame|border)(?: (?:around|round|on) .+)?$/u, 'editor.image.canvas-size'],
  [/^(?:circle|draw a circle around|put a circle around|put a box behind) .+$/u, 'tool:shape'],
  [/^(?:(?:send|email|mail) (?:it|this|the (?:photo|picture)) (?:to my phone|by (?:e-?mail|mail)|over)|email (?:it|this|the (?:photo|picture)))$|^(?:save|put|store) (?:it|this|the (?:photo|picture)) (?:to|on|in) (?:my |the )?(?:desktop|computer|mac|phone|downloads?|photos|camera roll)$/u, 'editor.file.export-as'],
  [/^(?:make|turn) (?:it|this|the (?:photo|picture|image)) (?:in)?to (?:a )?(?:line (?:art|drawing)|(?:pencil )?drawing)$|^make (?:it|this) look like a (?:pencil )?drawing$/u, 'editor.preset.look.pencil-sketch'],
  [/^make (?:the )?(?:whites?|blacks?) (?:(?:a )?(?:bit|little|more) )?(?:whiter|cleaner|clean|deeper|blacker|darker|brighter)$/u, 'editor.image.levels'],
  [/^make (?:the |all the )?white(?: parts?| areas?)? transparent$/u, 'editor.select.color-range'],
  [/^(?:make (?:it|this) fit|fit (?:it|this) (?:to|for|on)) (?:insta|instagram|ig|facebook|tiktok|a story|my story)$/u, 'tool:crop'],
  [/^make (?:the|my|our|this|that) (?:product|subject|person|man|woman|dog|cat|shoes?|bag|bottle|mug|cup|car|face|head|object|item) (?:(?:a )?(?:bit|little|lot|much) )?(?:bigger|larger|smaller|taller|wider)$/u, 'editor.edit.free-transform'],
  [/^(?:fix|remove|undo) the blur$/u, 'editor.filter.unsharp-mask'],
  [/^(?:cut|trim|chop)(?: off)? (?:the )?(?:sides?|edges?|top|bottom|ends?)$/u, 'tool:crop'],
  [/^(?:make|turn|convert) (?:it|this|the (?:photo|picture|image)) (?:in)?to (?:an? )?(?:water ?colou?r|oil|painting)\b.*$/u, 'editor.preset.look.oil-painting'],
  [/^make (?:me|him|her|them|us|my \p{L}+|the \p{L}+) (?:look )?(?:a (?:bit|little) )?(?:slimmer|thinner|skinnier)$/u, 'editor.tool.liquify'],
  [/^(?:crop|cut) out (?:the |that |those )?(?:people|person|man|woman|stranger|edges?|border|bottom|top)\b.*$/u, 'tool:crop'],
  [/^invert (?:the |this )?(?:layer )?mask$/u, 'editor.layer.invert-mask'],
  // "Our logo on it" is a file to bring in, though a layer may be called logo.
  [/^(?:put|place|add|stick) (?:my|our|a|your) (?:\p{L}+ )?logo (?:on|onto|over) (?:it|this|that|(?:the|this|my) (?:photo|picture|image))$/u, 'editor.file.place-as-layer'],
  // Permanent privacy redaction (names, addresses, phone numbers, license plates, faces) must open Hide Private Details, never Healing Brush.
  [/^(?!.*\blayers?\b)(?:(?:blur|hide|censor|pixelate|redact|cover|anonymize|black out|obscure) (?:(?:the|a|an|all|my|our|this|that|any) )?(?:(?:return|home|street|mailing|shipping|email|phone|private|personal) )*(?:licen[cs]e plates?|number plates?|faces?|names?|phone numbers?|address(?:es)?|emails?|private (?:details|info|information|data))(?:\b.*)?|(?:hide|censor|redact) private (?:details|info|information|data)(?:\b.*)?)$/u, 'editor.edit.hide-private-details'],
  // Warm/yellow indoor lamp light cast or restoring true/natural color is a white-balance fix, never removing a physical light on a wall/background.
  [/^(?!.*\b(?:from|on|in|behind|beside|next to|around|above|under) (?:the |this |that |my )?(?:background|wall|ceiling|floor|corner|window|sky|table|desk)\b)(?:(?:fix|neutralize|correct|clean up) (?:the |this |that )?(?:(?:yellow|orange|warm|green|blue|amber|indoor|evening|room|tungsten|fluorescent) )+(?:lamp |bulb |room |indoor )?(?:light|lighting|cast|tint|colou?r cast)(?:\b.*)?|remove (?:the |this |that )?(?:(?:yellow|orange|warm|green|blue|amber|indoor|evening|room|tungsten|fluorescent) )+(?:(?:lamp |bulb |room |indoor )?(?:cast|tint|colou?r cast)|(?:lamp|bulb|indoor|evening|room|tungsten|fluorescent) light(?:ing)?)(?:\b.*)?|(?:get|restore|show|make (?:it|this|the [\p{L}-]+)) (?:its |the )?(?:true|natural|real|accurate) colou?rs?(?:\b.*)?)$/u, 'editor.image.auto-white-balance'],
  [/^(?:remove|fix|neutrali[sz]e|get rid of|take out) (?:(?:the|this|that) )?(?:yellow|orange|warm|blue|cold|cool|green) (?:lamp |bulb |room |indoor |fluorescent |tungsten )?(?:light|cast|tint)(?: (?:from|in|on) (?:the |this |my )?(?:photo|picture|image|room|bathroom|kitchen|bedroom|living room|hallway|office|study|shot))?(?:$|\b.*(?:daylight|natural|neutral|white|balanced|normal).*)$/u, 'editor.image.auto-white-balance'],
  // Batch saving multiple or open photos (small enough to send or list, one size, numbered, format change, or without location).
  [/^(?:save|export|convert|resize|scale) (?:(?:all|both|every) )?(?:(?:of )?(?:the|my|these|those|our) )?(?:(?:[2-9]|[1-9]\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|several|many) )?(?:open )?(?:photos|pictures|images|shots)(?:$|\b.*(?:small|email|mail|send|zip|folder|name|rename|number(?:ed)?|listing|longest side|long edge|pixels?|px|kb|mb|width|wide|height|tall|same size|one size|place|location|gps|metadata|exif|resize|compress|jp(?:e)?g|png|webp|avif|pdf).*)$|^(?:save|export|convert|resize|scale) (?:all|both|every)(?: of)? (?:these|those|them)\b.*(?:small|email|mail|send|zip|folder|name|rename|number(?:ed)?|listing|longest side|long edge|pixels?|px|kb|mb|width|wide|height|tall|same size|one size|place|location|gps|metadata|exif|resize|compress|jp(?:e)?g|png|webp|avif|pdf).*$/u, 'editor.file.convert-photos'],
];

const ON_DEVICE_SKY_MOOD_RE =
  /^(?:(?:replace|turn|swap|change)\s+(?:(?:the|this|that|my)\s+)?(?:(?:dull|overcast|pale|flat|washed[- ]out|gr[ae]y)\s+)?sky(?:\s+above\s+(?:the|this|my)\s+(?:house|building|roof|trees|mountains|city|horizon))?\s+(?:with|to|into)\s+(?:a\s+)?(?:(?:believable|natural|clear|clearer|blue|bluer|bright|brighter|sunny|soft|softer|warm|warmer|golden|evening|dramatic|better|nicer)\s+)+(?:sky|one)|make\s+(?:(?:the|this|that|my)\s+)?(?:(?:dull|gr[ae]y|overcast|pale|flat|washed[- ]out)\s+)?sky\s+(?:clear|clearer|blue|bluer|bright|brighter|better|nicer|soft|softer|warm|warmer|golden|dramatic))$/u;

/** True when a sky request asks for a natural sky-mood shift handled on device by Filter > Light > Sky (never invented objects like stars, sunsets or fireworks). */
export function isOnDeviceSkyMoodRequest(spoken: string): boolean {
  const cleaned = spoken
    .trim()
    .toLowerCase()
    .replace(/^(?:please|can you|could you|would you)\s+/u, '')
    .replace(/[.!?]+$/u, '');
  return ON_DEVICE_SKY_MOOD_RE.test(cleaned);
}

/** "Remove the yellow light and make it look like daylight" says one wish twice; any other "and make" is a second job. */
const SAME_WISH_AGAIN_RE = / and make (?:it|the (?:photo|picture|image|room)) (?:look )?(?:like )?(?:more )?(?:daylight|natural|neutral|balanced|normal)$/u;

export const sureToolIdForAsk = (spoken: string): string | null => {
  if (BACKDROP_COMPOUND_RE.test(spoken.replace(SAME_WISH_AGAIN_RE, ''))) return null;
  if (isPhotoBackdropRequest(spoken)) return 'editor.select.replace-background';
  return isOnDeviceSkyMoodRequest(spoken) ? 'editor.image.sky'
    : SURE_ASK_PATTERNS.find(([pattern]) => pattern.test(spoken))?.[1] ?? null;
};

/**
 * Anchored everyday Ask sentences for the recently added on-device tools where the person names an arbitrary
 * subject (like "move the cup" or "rearrange the mug") or a simple on-device lighting/sky edit.
 * Compound requests are filtered out by `SECOND_JOB_RE` in `askEditorCommands.ts` before calling this.
 * Returns the command id (or tool id, checked against both `tool:` and `tool.`), or null.
 */
const RECENT_ASK_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:blur|soften) (?:the )?(?:back|background)\b/u, 'editor.filter.background-blur'],
  [/^(?:move|rearrange|reposition) (?:the |a |an |this |that |my )?(?!the\b|a\b|an\b|my\b|layer\b|layers\b|canvas\b|selection\b|tool\b|guide\b|guides\b|mask\b|crop\b|text\b|hue\b|colors?\b|tone\b|exposure\b|shadows?\b|up\b|down\b|forward\b|backward\b|around\b|to\b|it\b|this\b|that\b)[\p{L}-]+/u, 'editor.edit.move-a-thing'],
  [/^put (?:it|this|that|(?:the|a|an|this|that|my) [\p{L}-]+) (?:elsewhere|somewhere else)\b/u, 'editor.edit.move-a-thing'],
  [/^(?:change|replace|edit|fix) (?:the |a |an )?(?:words?|typo|sign|label|price tag|text(?! (?:colou?r|size|font|layer|style|alignment|weight|spacing|opacity)\b))\b/u, 'editor.edit.change-words-in-photo'],
  [/^(?:relight(?: (?:the |this |my )?(?:face|portrait|photo|image|picture|subject))?|fill light\b|(?:put|add) (?:a )?(?:lamp|light) (?:on|to|in) (?:the )?(?:left|right|dark|corner|face))/u, 'editor.image.add-light'],
  [/^(?:(?:clean up|whiten|scan) (?:a |the |this |my )?(?:receipt|page|photographed page|paper|whiteboard|document)|flatten (?:a |the |this |my )?(?:receipt|page|photographed page|paper)|(?:make|turn) (?:the |this |my )?(?:page|paper|document|worksheet) white)\b/u, 'editor.image.clean-up-page'],
  [/^(?:restore|repair|fix|bring back) (?:an? |the |this |my )?(?:old|faded) (?:photo|picture|print|snapshot|family)\b/u, 'editor.image.restore-old-photo'],
  [/^(?:(?:add|put|bring|place|insert) .*\bfrom another (?:photo|picture|image)\b|composite into\b|bring someone in\b)/u, 'editor.layer.add-from-another-photo'],
  [/^(?:(?:turn|convert|trace) (?:(?:the|a|an|this|my) )?(?:[\p{L}-]+ )?(?:into|to) (?:vector|svg|shapes)|(?:vectori[sz]e|image trace)\b)/u, 'editor.layer.turn-into-shapes'],
  [/^(?:(?:(?:make|create|prepare|format|crop (?:for|to)|turn (?:this|it|photo|image|picture)? into) (?:a |an |my )?)?(?:(?:passport|visa|biometric|id) (?:photo|picture)|2\s*[x×]\s*2\s*(?:headshot|photo)))$/u, 'editor.file.passport-photo'],
  [/^(?:(?:(?:add|make|create|generate|put|insert) (?:a |an )?)?(?:wifi |wi-fi )?(?:qr ?code|qr|bar ?code))$/u, 'editor.layer.add-qr-code'],
  [/^(?:(?:(?:make|create|join|merge|build) (?:a |into a )?)?(?:panorama|photomerge|wide panorama)|stitch (?:photos|pictures|images)|join wide(?: photos| pictures| images)?)$/u, 'editor.file.join-panorama'],
  [/^(?:(?:combine|merge) (?:the |these |my )?group (?:photos?|shots?)|(?:fix |open )?(?:blinking|closed eyes)(?: in (?:a |the |this |my )?group (?:photo|shot))?|swap face(?: from another shot)?|everyone smiling|combine group|merge group|group photo)$/u, 'editor.edit.combine-group-photos'],
  [/^(?:(?:blur|hide|censor|pixelate|redact|cover|anonymize|black out) (?:the |a |all |my )?(?:licen[cs]e plates?|number plates?|faces?|names?|phone numbers?|address(?:es)?|private (?:details|info|data))|(?:hide|censor) private (?:details|info)|redact\b)/u, 'editor.edit.hide-private-details'],
  [/^(?:(?:fix|remove|reduce) (?:dark circles|under[- ]?eye bags?|eye bags?|face shine|shiny (?:skin|face))|(?:retouch|touch up) (?:the |this |my )?(?:portrait|face)|look less tired)$/u, 'editor.filter.touch-up-portrait'],
  [/^(?:choose by eye|show variations|compare (?:versions|lighter or darker)|which looks better|warmer or cooler versions|let me pick which looks better)$/u, 'editor.image.choose-by-eye'],
  [/^(?:(?:batch )?convert (?:photos|images|pictures)|heic to jp(?:g|eg)|compress many photos|(?:turn|convert) photos (?:into|to) pdf|photos to pdf)$/u, 'editor.file.convert-photos'],
  [/^(?:(?:make|add|create|write|put) (?:a |some )?)?(?:(?:curved|curve|bend|arc|arched|circular|wavy) text|text (?:in (?:a )?circle|on (?:a )?curve))$/u, 'tool:text'],
  [/^(?:(?:put|add|type|write) )?text (?:on|along) (?:a |this |the )?path$/u, 'tool:pen'],
  [/^(?:(?:add|put) (?:a )?(?:title|headline|quote(?: on (?:the |this |my )?photo)?)|(?:make a )?(?:magazine cover(?: headline)?|poster title))$/u, 'editor.layer.words-on-photo'],
  [/^(?:(?:change|improve|fix) (?:the )?sky|(?:better|fix dull gr[ae]y|dramatic|golden hour) sky|make (?:the )?sky dramatic)$/u, 'editor.image.sky'],
  [/^(?:(?:draw|add|put|insert|make) (?:a |an )?)?(?:speech bubble|thought bubble|callout bubble|heart|ready shapes?)$/u, 'tool:shape'],
];

export function recentToolIdForAsk(spoken: string): string | null {
  if (isPhotoBackdropRequest(spoken)) return 'editor.select.replace-background';
  if (isOnDeviceSkyMoodRequest(spoken)) return 'editor.image.sky';
  for (const [pattern, id] of RECENT_ASK_PATTERNS) {
    if (pattern.test(spoken)) return id;
  }
  return null;
}
