import { APP_NAME } from '@/lib/brand';
import { RECENT_TOOL_SEARCH_WORDS } from './recentToolWords';

/**
 * The words people use for what Search Commands can do. Data only: `commandPaletteSearch` reads it, and so
 * does Ask (`commandSentence`), as names of the command: a phrase added here teaches both. A target is the menu and the registered title.
 */

/**
 * What a person says of the photo ("too dark", "less yellow"), under the commands that answer it, likeliest first.
 * `plainWordKeys` also reads each with "make" or "turn" before it and "photo" after it, so list the bare words.
 */
const PLAIN_WORDS: ReadonlyArray<readonly [targets: readonly string[], phrases: readonly string[]]> = [
  ...RECENT_TOOL_SEARCH_WORDS,
  [['Image > Make It Brighter', 'Image > Brightness-Contrast', 'Image > Exposure', 'Image > Levels', 'Image > Curves'], [
    'brighten', 'lighten', 'brighter', 'lighter', 'too dark', 'brighten up', 'underexposed', 'dark photo', 'dark picture']],
  [['Image > Make It Darker', 'Image > Brightness-Contrast', 'Image > Exposure', 'Image > Levels', 'Image > Curves'], [
    'darken', 'darker', 'too bright', 'too light', 'overexposed']],
  [['Image > Brightness-Contrast', 'Image > Exposure', 'Image > Levels', 'Image > Curves'], [
    'more light', 'less light', 'less bright', 'less dark', 'more brightness', 'increase brightness']],
  [['Image > Darken the Top', 'Image > Darken the Bottom', 'Tool Options > Darken by Painting'], [
    'darker top', 'dark top', 'top darker', 'darken sky', 'darker sky', 'dark sky', 'sky darker', 'darken edge', 'darken one side', 'darken side', 'dark gradient', 'gradient overlay', 'dark overlay',
    'darken behind text', 'darken behind words', 'dark behind text', 'dark behind words', 'text hard to read', 'words hard to read', 'hard to read', 'readable text', 'text readable']],
  [['Image > Darken the Bottom', 'Image > Darken the Top'], ['darker bottom', 'dark bottom', 'bottom darker', 'darken floor']],
  [['Tool Options > Darken by Painting', 'Image > Darken the Top', 'Image > Exposure'], ['darken part', 'darken area', 'darken spot', 'darken corner', 'darken here', 'darken only part', 'paint darker', 'paint dark']],
  [['Tool Options > Lighten by Painting', 'Image > Shadows-Highlights'], ['lighten part', 'brighten part', 'lighten area', 'brighten area', 'lighten spot', 'brighten spot', 'paint lighter', 'paint light']],
  [['Image > Curves', 'Image > Shadows-Highlights', 'Image > Levels', 'Layer > Merge Selected as HDR (Exposure Fusion)'], ['dark room', 'room too dark', 'bright window', 'window too bright']],
  [['Image > More Contrast', 'Image > Brightness-Contrast', 'Image > Levels', 'Image > Curves'], [
    'more contrast', 'increase contrast', 'add contrast', 'flat', 'looks flat', 'washed out']],
  [['Image > Brightness-Contrast', 'Image > Levels', 'Image > Curves'], [
    'less contrast', 'reduce contrast']],
  [['Image > Shadows-Highlights', 'Tools > Dodge / Burn'], [
    'remove glare', 'less glare',
    'bring out shadows', 'brighten shadows', 'lighten shadows', 'lift shadows', 'dark shadows', 'recover highlights', 'darken highlights', 'blown out', 'backlit', 'recover sky', 'less shine', 'less shiny', 'too shiny', 'too much shine']],
  [['Image > Hue-Saturation', 'Image > Selective Color', 'Image > Channel Mixer'], ['color mixer', 'hsl mixer']],
  [['Image > More Color', 'Image > Hue-Saturation', 'Image > Vibrance'], [
    'saturate', 'more color', 'more colorful', 'more saturated', 'more saturation']],
  [['Image > Less Color', 'Image > Hue-Saturation', 'Image > Vibrance'], [
    'less color', 'less colorful', 'less saturated', 'less saturation', 'too colorful', 'duller']],
  [['Image > Vibrance', 'Image > Hue-Saturation', 'Image > Clarity'], ['pop', 'colors pop', 'more vivid', 'more vibrant', 'brighter colors']],
  [['Image > Black & White', 'Image > Desaturate'], ['black and white', 'into black and white', 'to black and white', 'remove color', 'no color', 'without color', 'colorless']],
  [['Image > Make It Warmer', 'Image > Color Temperature', 'Image > Color Balance', 'Image > Auto White Balance'], [
    'warmer', 'too cold', 'too cool']],
  [['Image > Make It Cooler', 'Image > Color Temperature', 'Image > Color Balance', 'Image > Auto White Balance'], [
    'cooler', 'colder', 'too warm']],
  [['Image > Color Temperature', 'Image > Color Balance', 'Image > Auto White Balance'], [
    'less yellow', 'too yellow', 'more yellow', 'less orange', 'too orange', 'less blue', 'too blue', 'more blue',
    'yellow light', 'yellow lamp', 'lamp light', 'yellow cast', 'orange light', 'blue light', 'color cast', 'same light']],
  [['Image > Color Balance', 'Image > Selective Color', 'Image > Auto White Balance'], [
    'less green', 'too green', 'more green', 'less red', 'too red', 'more red', 'less pink', 'too pink', 'less purple', 'less magenta']],
  [['Image > Auto Color', 'Image > Auto White Balance'], ['fix color', 'fix colors', 'wrong colors', 'colors look wrong']],
  [['Image > Auto Contrast', 'Image > Auto Levels', 'Image > Auto Color', 'Image > Choose by Eye'], ['better', 'look better', 'improve', 'improve photo', 'enhance', 'fix photo', 'fix image', 'fix picture']],
  [['Image > Choose by Eye'], ['variations', 'compare versions', 'which looks better', 'lighter or darker', 'warmer or cooler']],
  [['Filter > Recover Detail'], [
    'unblur', 'deblur', 'fix the blur', 'fix blur', 'blurry photo', 'shaky photo', 'out of focus', 'camera shake', 'soft photo', 'recover detail', 'undo blur']],
  [['Image > Make It Sharper', 'Filter > Sharpen', 'Filter > Recover Detail', 'Filter > Unsharp Mask', 'Tools > Blur / Sharpen Brush'], [
    'sharper', 'crisper', 'more sharp']],
  [['Filter > Sharpen', 'Filter > Recover Detail', 'Filter > Unsharp Mask', 'Tools > Blur / Sharpen Brush'], [
    'sharp', 'clearer', 'blurry', 'too blurry', 'fix blurry', 'less blurry', 'out of focus', 'focus']],
  // "Blurry" alone complains; "make it blurry" asks.
  [['Image > Make It Softer', 'Filter > Gaussian Blur', 'Tools > Blur / Sharpen Brush'], ['softer']],
  [['Filter > Gaussian Blur', 'Tools > Blur / Sharpen Brush'], ['make blurry', 'make photo blurry', 'blurrier', 'more blurry', 'too sharp']],
  [['Tools > Blur / Sharpen Brush', 'Filter > Pixelize'], ['blur part']],
  [['Image > Dehaze'], ['remove haze', 'remove fog', 'less hazy', 'less foggy', 'hazy', 'foggy', 'too hazy']],
  [['Image > Add Light'], ['add light', 'lamp', 'relight', 'fill light', 'brighten corner', 'dark corner', 'face in shade', 'backlit', 'against the window', 'studio light']],
  [['Image > Sky'], ['change sky', 'better sky', 'blue sky', 'bluer sky', 'gray sky', 'dull sky', 'dark sky', 'dramatic sky', 'evening', 'sunset', 'golden hour', 'dusk', 'clouds']],
  [['Filter > Film Grain'], ['add grain', 'more grain', 'grainier']],
  [['Image > Canvas Size'], [
    'bigger canvas', 'larger canvas', 'smaller canvas', 'wider canvas', 'taller canvas', 'increase canvas', 'increase canvas size', 'extend canvas', 'expand canvas', 'enlarge canvas',
    'resize canvas', 'reduce canvas', 'shrink canvas', 'grow canvas', 'canvas bigger', 'canvas larger', 'canvas smaller', 'canvas wider', 'canvas taller', 'more canvas',
    'more space', 'more room', 'add space', 'add margin', 'add border', 'more space around', 'add space around', 'extend background', 'extend edges']],
  [['Image > Image Size'], ['shrink photo', 'shrink image', 'shrink picture', 'smaller', 'bigger', 'larger', 'enlarge', 'reduce', 'too big', 'too small', 'increase size', 'image larger', 'change resolution', 'increase resolution', 'higher resolution', 'fewer pixels', 'hd']],
  [['Tools > Crop'], ['cut edges', 'cut off edges', 'cut off', 'trim edges', 'remove edges', 'crop edges', 'cut down']],
  [['Image > Crop to Shape'], ['crop to shape', 'crop to ratio', 'crop to aspect ratio', 'crop shape', 'cut to shape', 'cut to ratio']],
  [['Image > Crop to Box'], ['crop to box', 'crop by pixels', 'crop coordinates', 'crop box', 'crop exact pixels', 'cut box']],
  [['Select > Map of the Photo'], ['numbered parts', 'number the parts', 'parts of the photo', 'photo parts', 'region map', 'photo map', 'object map', 'find object', 'segment', 'segmentation']],
  [['Select > Select Parts by Number'], ['select parts', 'select by number', 'select region', 'select area', 'select object', 'select part', 'part numbers', 'selection expression']],
  [['Select > Select Rectangle'], ['select rectangle', 'select box', 'rectangular selection', 'rectangle selection', 'select by pixels']],
  [['Tool Options > Straighten', 'Image > Rotate Image by Angle'], ['tilted', 'crooked', 'fix crooked', 'less crooked', 'straight', 'not straight', 'slanted', 'level horizon', 'crooked horizon']],
  [['Image > Rotate 90° CW', 'Image > Rotate 90° CCW'], ['sideways', 'on its side']],
  [['Select > Subject', 'Select > Replace Background'], ['cut out person', 'cut out subject', 'cut out object', 'extract person', 'extract subject', 'isolate person', 'isolate subject']],
  [['Select > Replace Background'], ['background white', 'background transparent', 'new background', 'different background', 'clear background', 'no background', 'white backdrop']],
  [['Tools > Healing Brush', 'Edit > Content-Aware Fill', 'Tools > Clone'], [
    'remove', 'remove something', 'remove thing', 'get rid of something', 'remove spot', 'remove scratch', 'remove scratches', 'remove pimple', 'remove acne',
    'remove blemish', 'remove blemishes', 'remove wrinkles', 'remove mole', 'remove wires', 'remove stain', 'remove watermark', 'remove text', 'remove shadow', 'fix skin', 'clean up', 'retouch']],
  [['Edit > Find Specks', 'Tools > Healing Brush', 'Tools > Clone'], ['remove dust', 'remove specks', 'remove spots', 'dust and scratches', 'dust', 'specks', 'spots', 'lint']],
  [['Layer > Add Text Layer', 'Tools > Text'], ['write', 'write on', 'add words', 'add writing', 'add letters', 'put text on', 'text on', 'type on', 'add name', 'add date', 'meme', 'copyright']],
  [['Layer > Words on Photo', 'Tools > Text'], ['title', 'add title', 'headline', 'add headline', 'subtitle', 'heading', 'quote', 'add quote', 'saying', 'cover', 'magazine']],
  [['Layer > Change Text'], ['change text layer', 'edit text', 'edit text layer', 'edit words', 'update text layer', 'rewrite text', 'change layer text']],
  [['Layer > Set Adjustment Strength'], ['adjustment strength', 'effect strength', 'fade adjustment', 'half as strong', 'less strong', 'weaker adjustment', 'stronger adjustment', 'adjustment opacity', 'effect opacity']],
  [['Layer > Remove Adjustment'], ['remove adjustment', 'delete adjustment', 'remove effect', 'delete effect', 'take off adjustment']],
  [['Edit > Change Words in Photo'], ['change words', 'change text', 'replace words', 'replace text', 'edit text in photo', 'words in photo', 'change sign', 'change label', 'change date', 'change price', 'fix typo', 'wrong word']],
  [['Tools > Brush', 'Tools > Pencil'], ['draw', 'draw on', 'paint on', 'doodle', 'scribble', 'chalk', 'sign']],
  [['Tools > Measure'], ['measure', 'measuring tool', 'ruler', 'ruler tool', 'dimensions', 'add dimensions', 'size line', 'add size', 'how long', 'how wide', 'straighten by line', 'inches', 'centimeters', 'cm', 'mm']],
  [['Tools > Shape'], ['make circle', 'draw circle', 'draw square', 'draw rectangle', 'draw box', 'add box', 'add rectangle']],
  [['File > Place as Layer'], [
    'combine photos', 'combine images', 'combine pictures', 'combine two photos', 'add another', 'add another photo', 'add another image', 'add another picture', 'insert photo', 'insert image', 'insert picture', 'overlay photo', 'overlay image']],
  [['Edit > Move a Thing'], [
    'move object', 'move something', 'move person', 'move part of photo', 'put it elsewhere', 'content aware move', 'content-aware move', 'rearrange', 'pick up object']],
  [['Edit > Check Last Removal'], ['check removal', 'anything left', 'left over', 'leftovers', 'left behind', 'is it clean', 'verify removal']],
  [['Edit > Combine Group Photos'], [
    'group photo', 'group shot', 'blinking', 'blinked', 'closed eyes', 'open eyes', 'eyes closed', 'swap face', 'face swap', 'best take', 'everyone smiling', 'everyone looks good', 'merge group', 'combine group']],
  [['Layer > Line Up Photos'], [
    'line up', 'line up photos', 'align photos', 'align layers', 'auto align', 'register photos', 'match two photos', 'same place', 'before and after same place', 'old photo and new photo']],
  [['Layer > Take People Away'], [
    'take people away', 'remove people from street', 'remove tourists', 'remove crowd', 'empty street', 'remove moving objects', 'remove cars', 'pedestrians']],
  [['Layer > Less Noise'], [
    'stack denoise', 'average shots', 'combine shots less noise', 'multi shot noise reduction', 'low light stack']],
  [['File > Join into a Panorama'], [
    'panorama', 'panoramic', 'panorama maker', 'stitch', 'stitch photos', 'stitch pictures', 'stitch images', 'photo stitch',
    'join panorama', 'wide photo', 'wide picture', 'wide view', 'photomerge', 'merge panorama']],
  [['File > Export for Web'], [
    'save photo as jpg', 'save photo as jpeg', 'save photo as png', 'save image as jpg', 'save image as png', 'save to computer', 'save to my computer', 'send', 'email', 'post online', 'save for web']],
  [['File > Print'], [
    'print', 'print photo', 'print image', 'print picture', 'print out', 'printer', 'print sheet', 'paper size', 'a4 page', 'contact sheet', 'wallet prints', 'cut marks', 'crop marks', 'bleed', 'full bleed', 'print bleed', 'soft proof', 'paper proof', 'print proof', 'print pdf']],
  [['File > Export Moving Picture'], [
    'moving picture', 'animate', 'animated', 'animation', 'gif', 'gifs', 'mp4', 'film clip', 'short film', 'loop', 'looping', 'soft wipe', 'slow zoom', 'export video', 'save as video', 'export mp4', 'export gif', 'save as mp4', 'save as gif', 'boomerang', 'ken burns', 'timelapse', 'time lapse']],
  [['File > Export Before and After'], [
    'before and after film', 'before and after video', 'before and after gif', 'before and after still', 'before and after sliding line', 'before after split', 'how it was made', 'making of', 'process video', 'edit replay', 'step by step video', 'export before and after', 'comparison video', 'comparison image']],
  [['File > Make a Film'], [
    'make a film', 'photo film', 'film from photos', 'slideshow', 'slide show', 'video from photos', 'photos to video', 'photos to mp4', 'movie from photos', 'music video']],
  [['Edit > Copy Adjustments', 'Edit > Paste Adjustments to Other Photos', 'Edit > Give This Edit to Project Photos'], ['copy edits', 'copy settings', 'same edit', 'apply to all', 'sync settings', 'sync edits', 'edit all photos', 'same look on all']],
  [['Edit > Give This Edit to Project Photos'], ['logo on all photos', 'price on all photos', 'words on every photo', 'watermark all photos', 'price sign']],
  [['Edit > Undo'], ['undo last', 'undo that', 'take back', 'oops', 'step back', 'undo mistake']],
  [['File > Revert to Saved', 'Window > Go to History Panel', 'View > Show Before and After'], ['reset photo', 'reset image', 'reset picture', 'undo everything', 'undo all', 'remove all edits', 'back to original', 'go back to original', 'restore photo', 'restore original', 'reset', 'revert']],
  [['Tools > History Brush', 'File > Revert to Saved'], ['bring back', 'undo here', 'undo one place', 'undo part', 'undo brush', 'paint back']],
  [['View > Show Before and After', 'File > Revert to Saved'], ['original', 'original photo', 'original image', 'see original', 'view original', 'what changed']],
  [['Looks > Browse Looks'], ['look old', 'old', 'nostalgic', 'look like old photo', 'old photo look', 'old look', 'old fashioned', 'film look', 'instagram filter']],
  [['Looks > Browse Looks'], ['update look', 'update saved look', 'change look', 'change saved look', 'edit look', 'edit saved look', 'rename look', 'duplicate look']],
  [['View > Fit on Screen'], ['see whole', 'see whole photo', 'see everything', 'show whole photo', 'whole photo', 'zoom all way out']],
  [['File > New from a Design'], [
    'design', 'designs', 'card', 'birthday card', 'birthday', 'invite', 'wedding', 'wedding invitation', 'save the date',
    'thank you card', 'thank-you card', 'thanks card', 'menu', 'dinner menu', 'sale sign', 'sale poster',
    'post', 'social post', 'greeting card', 'holiday card', 'seasons greetings', 'party invite']],
  [['File > New from a Design', 'Layer > Words on Photo', 'Tools > Text'], ['poster', 'flyer', 'invitation']],
  [['File > New from a Design', 'File > New Collage from Photos', 'Layer > Change Photo Layout'], ['template', 'templates']],
  [['File > New Calendar'], [
    'calendar', 'photo calendar', 'wall calendar', 'desk calendar', 'year calendar', 'year poster', '2027 calendar',
    'calendar from photos', 'make calendar', 'printable calendar', 'monthly calendar', 'calendar with holidays', 'birthday calendar']],
  [['File > New Collage from Photos', 'Layer > Change Photo Layout', 'File > Place as Layer'], [
    'collage', 'photo grid', 'grid', 'grid of photos', 'layout', 'mood board', 'moodboard',
    'photos in one', 'several photos', 'photos in grid', 'photos in row', 'diptych', 'triptych', 'multiple photos',
    'collage maker', 'picture collage', 'photos side by side', 'two photos side by side', 'pictures side by side', 'photos next to each other', 'two photos next to each other', 'pictures next to each other']],
  [['View > Show Before and After'], ['before and after', 'before after']],
  [['File > New Collage from Photos', 'View > Show Before and After'], ['before and after photo', 'before and after picture', 'comparison photo']],
  [['File > New Photo Mosaic'], ['photo mosaic', 'photomosaic', 'picture made of pictures', 'picture mosaic', 'portrait mosaic', 'tile mosaic', 'family photos mosaic']],
  [['Layer > New Rectangle Frame', 'Layer > New Rounded Frame', 'Layer > New Circle Frame'], ['frame', 'photo frame', 'picture frame', 'add frame', 'placeholder', 'image frame']],
  [['Layer > New Circle Frame'], ['round photo', 'circle photo', 'photo in circle', 'photo in shape', 'round frame']],
  // Below: what people ask of a photo in words no menu uses.
  [['Tools > Dodge / Burn', 'Image > Shadows-Highlights', 'Image > Brightness-Contrast'], ['brighten face', 'brighter face', 'lighten face', 'dark face', 'brighten eyes', 'brighter eyes']],
  [['Filter > Touch Up Portrait', 'Tools > Dodge / Burn'], ['under eye', 'under eyes', 'dark circles', 'eye bags', 'bags under eyes', 'tired eyes', 'tired face', 'look less tired']],
  [['Filter > Touch Up Portrait', 'Filter > Smooth Skin'], ['shiny skin', 'shiny face', 'shiny forehead', 'shiny nose', 'oily skin', ...['skin', 'face', 'forehead', 'nose'].flatMap((place) => [`${place} is shiny`, ...['', 'her ', 'his ', 'my '].map((whose) => `shine on ${whose}${place}`)]), 'face shine', 'retouch portrait', 'portrait retouch', 'retouch face', 'touch up face']],
  [['Tools > Dodge / Burn', 'Tools > Sponge'], ['whiten teeth', 'whiter teeth', 'white teeth', 'teeth', 'yellow teeth', 'teeth whitening']],
  [['Filter > Smooth Skin', 'Tools > Healing Brush', 'Image > Surface Blur'], ['smooth skin', 'soften skin', 'smoother skin', 'skin smoothing', 'skin', 'soft skin', 'airbrush skin', 'even skin', 'beautify', 'beauty',
    'skin retouch', 'retouch skin', 'smooth face', 'soften face', 'perfect skin', 'better skin', 'uneven skin', 'blotchy skin', 'blotches', 'red skin', 'red face', 'redness', 'pores', 'complexion']],
  [['Filter > Touch Up Portrait', 'Tools > Healing Brush'], ['pimple', 'pimples', 'acne', 'blemish', 'blemishes', 'zit', 'spots on face', 'spots on skin']],
  [['Tools > Healing Brush', 'Filter > Smooth Skin'], ['wrinkle', 'scar', 'freckles', 'scratches', 'stain']],
  [['Filter > Find Cables and Wires', 'Tools > Healing Brush'], [
    'cable', 'cables', 'wire', 'wires', 'cord', 'cords', 'string', 'strings', 'power line', 'power lines', 'overhead wires', 'phone lines', 'telephone wires', 'hanging cord', 'hanging wire',
    'remove cables', 'remove cable', 'remove wires', 'remove power lines', 'take power lines out', 'take out power lines', 'erase wires', 'erase cables']],
  [['Tools > Healing Brush', 'Tools > Clone', 'Edit > Content-Aware Fill'], [
    'erase something', 'erase object', 'erase person', 'erase people', 'delete object', 'delete person', 'remove logo', 'remove tattoo', 'remove reflection', 'remove glasses', 'photobomb']],
  [['Tools > Liquify', 'Edit > Free Transform'], ['slim', 'slimmer', 'thinner', 'slim face', 'slim body', 'slim waist', 'smaller nose', 'bigger eyes', 'bigger lips', 'reshape', 'body', 'waist', 'nose', 'skinny', 'funny face']],
  [['Image > Hue-Saturation', 'Image > Selective Color', 'Select > Color Range'], [
    'change color of', 'different color', 'other color', 'new color', 'hair color', 'eye color', 'change hair color', 'change eye color', 'color change', 'swap color']],
  [['Image > Color Temperature', 'Image > Color Balance'], ['warm up', 'bluer', 'yellower', 'more orange', 'warmth', 'golden hour', 'remove yellow', 'remove yellow tint', 'remove orange', 'remove blue', 'remove tint', 'remove color cast', 'color cast', 'less warm', 'less cool', 'more warm']],
  [['Image > Color Balance', 'Image > Selective Color'], ['redder', 'greener', 'pinker', 'purpler', 'remove green', 'remove red']],
  [['Image > Clarity', 'Filter > Film Grain'], ['texture', 'more texture', 'more detail', 'crisp', 'crispy', 'punchy', 'punch', 'structure', 'definition']],
  [['Image > Shadows-Highlights', 'Image > Levels'], ['lighting', 'fix lighting', 'better light', 'too much contrast', 'harsh light', 'whites', 'blacks', 'dynamic range', 'hdr look']],
  [['Image > Curves', 'Image > Levels', 'Image > Shadows-Highlights'], ['tone', 'tone curve', 'midtones']],
  [['Image > Auto Levels', 'Image > Auto Contrast', 'Image > Auto Color'], ['one click fix', 'one click', 'quick fix', 'one tap', 'fix', 'fix everything', 'auto', 'automatic']],
  [['Filter > Recover Detail', 'Filter > Sharpen', 'Filter > Unsharp Mask'], [
    'unblur', 'deblur', 'remove blur', 'fix blur', 'fix the blur', 'blurry photo', 'shaky photo', 'out of focus', 'camera shake', 'sharpness', 'refocus', 'soft photo', 'pixelated', 'low quality', 'better quality']],
  [['Filter > Background Blur', 'Filter > Tilt-Shift', 'Select > Background'], [
    'blur background', 'background blur', 'blurry background', 'blurred background', 'background blurry', 'soft background', 'blur behind', 'portrait mode', 'portrait', 'portrait blur', 'depth', 'depth of field',
    'shallow depth of field', 'out of focus background', 'bokeh', 'lens blur', 'aperture']],
  [['Edit > Hide Private Details', 'Filter > Pixelize', 'Tools > Blur / Sharpen Brush'], [
    'censor', 'pixelate', 'pixelate face', 'mosaic', 'blur face', 'hide face', 'hide faces', 'cover face',
    'blur license plate', 'blur licence plate', 'blur number plate', 'hide license plate', 'license plate', 'number plate', 'hide plate', 'blur plate', 'car plate',
    'blur text', 'hide text', 'redact', 'anonymize', 'black out',
    'privacy', 'private', 'private details', 'unreadable', 'illegible', 'hide name', 'blur name', 'hide address', 'blur address', 'hide label', 'hide email', 'hide number', 'hide data', 'hide private data', 'hide private', 'private things', 'what is private', 'blur out']],
  // An old print: what the years did to it, and the paper it goes back on.
  [['Tools > Healing Brush', 'Image > Restore Old Photo', 'Edit > Content-Aware Fill', 'Tools > Clone'], [
    'torn', 'tear', 'rip', 'ripped', 'fold', 'folded', 'crease', 'creased', 'crack', 'cracked', 'damage', 'damaged',
    'remove tear', 'remove fold', 'remove crease', 'remove crack', 'fix tear', 'fix fold', 'fix crease',
    'stains', 'remove stains', 'coffee', 'coffee ring', 'coffee stain', 'remove coffee stain', 'wine stain', 'ink stain']],
  [['Image > Restore Old Photo', 'Edit > Content-Aware Fill', 'Tools > Clone', 'Tools > Crop'], ['torn corner', 'torn edge', 'missing corner', 'missing piece', 'missing part']],
  [['Image > Restore Old Photo', 'Tools > Healing Brush', 'Image > Auto Color', 'Looks > Browse Looks'], [
    'old photo', 'old photos', 'old picture', 'old print', 'old family photo', 'torn photo', 'torn print', 'folded photo', 'folded print', 'creased photo', 'creased print', 'restoration', 'photo restoration', 'restore old photo', 'fix old photo', 'repair old photo']],
  [['Image > Restore Old Photo', 'Tools > Healing Brush'], ['water stain', 'water stains', 'water damage', 'old stain', 'old stains', 'remove water stain']],
  [['Image > Color an Old Photo', 'Image > Restore Old Photo'], [
    'color old photo', 'color an old photo', 'colour old photo', 'colorize', 'colourise', 'colorize photo', 'colorize old photo', 'colorize black and white',
    'black and white to color', 'add color to old photo', 'grandparents photo', 'hand color', 'hand tint']],
  [['Tools > History Brush', 'File > Revert to Saved', 'Tools > Healing Brush'], ['restore']],
  [['Window > Go to History Panel', 'Tools > History Brush', 'File > Revert to Saved'], ['earlier', 'earlier version', 'previous version', 'older version']],
  [['Image > Color Temperature', 'Image > Auto White Balance', 'Image > Auto Color', 'Image > Color Balance'], ['yellow', 'yellowish', 'yellowed', 'yellowing']],
  [['Image > Auto Color', 'Image > Auto White Balance', 'Image > Color Temperature'], ['neutral', 'neutral colors', 'neutral tones', 'faded colors', 'faded photo']],
  // What the years took, not the look of it: that is "faded" alone.
  [['Image > Restore Old Photo', 'Image > Auto Color'], ['less faded', 'not faded', 'is faded', 'looks faded', 'has faded', 'too faded', 'fix faded']],
  [['Tool Options > Straighten', 'Tools > Crop'], ['scan', 'scanned', 'scanner']],
  [['Image > Clean Up a Page'], [
    'clean up page', 'clean up a page', 'clean page', 'clean document', 'photographed page', 'document', 'document scan',
    'scan document', 'scan page', 'scan receipt', 'scan letter', 'receipt', 'letter', 'notes', 'handwriting', 'page', 'pdf',
    'whiteboard', 'flatten page', 'straighten page', 'whiten paper', 'white paper', 'paper shadow', 'desk shadow',
    'remove shadow from paper', 'save as pdf', 'multi page pdf']],
  [['File > Export Image', 'Tool Options > Crop: 13 × 18 cm (18:13)'], ['13×18', '18×13', '13×18 cm']],
  [['File > Export Image', 'Tool Options > Crop: 3:2'], ['10×15', '10×15 cm', '4×6']],
  [['File > Print', 'File > New Collage from Photos', 'File > Export Image', 'Tools > Crop'], ['5×7', '8×10', 'a4', 'a3', 'paper', 'print size']],
  // The marks on a picture that explains something: a numbered step, a pointer, a frame round the place.
  [['Layer > Add Badge', 'Tool Options > Draw Arrow', 'Layer > Add Text Layer'], [
    'number', 'step', 'step number', 'numbered step', 'add number', 'numbered circle', 'circle with number', 'number in circle',
    'annotate', 'annotation', 'annotations', 'callout', 'label', 'add label']],
  [['Layer > Add QR Code'], [
    'qr', 'qr code', 'qrcode', 'add qr', 'make qr', 'qr maker', 'wifi qr', 'wi-fi qr', 'vcard',
    'barcode', 'bar code', 'add barcode', 'ean', 'ean-13', 'ean13', 'upc', 'upc-a', 'upca', 'code 128', 'code128', 'price tag code']],
  [['Tools > Shape', 'Tool Options > Draw Arrow', 'Layer > Add Badge'], ['highlight', 'highlight area', 'highlight something', 'highlight button', 'point out', 'point at', 'mark', 'mark up', 'markup', 'draw frame', 'frame around']],
  [['Image > Canvas Size'], ['expand image', 'expand photo', 'extend image', 'extend photo', 'uncrop', 'outpaint', 'outpainting', 'zoom out photo', 'border', 'borders', 'polaroid', 'passe partout', 'letterbox', 'square with white', 'fit square', 'no crop square']],
  [['Edit > Content-Aware Fill', 'Window > Ask'], ['generative fill', 'ai fill', 'generative expand', 'inpaint', 'inpainting', 'generate image', 'ai image', 'fill in']],
  [['File > Passport or ID Photo'], ['passport', 'passport photo', 'id photo', 'visa photo', 'biometric', 'biometric photo']],
  [['Tools > Crop'], ['cut photo', 'cut image', 'crop to circle', 'recrop', 'cut out part', 'composition', 'rule of thirds']],
  [['Image > Same in Another Size', 'Tool Options > Crop: Square (1:1)', 'File > Prepare Image Sizes'], ['square', 'square for instagram', 'instagram square', 'instagram post', 'instagram photo', 'square format', 'profile picture', 'profile photo', 'avatar', '1:1', 'facebook post']],
  [['Image > Same in Another Size', 'File > New from a Design', 'Tool Options > Crop: 9:16', 'File > Prepare Image Sizes'], ['story', 'instagram story', 'story size', 'instagram reel', 'reels', 'stories', 'tiktok', 'phone wallpaper', 'vertical photo']],
  [['Image > Same in Another Size', 'Tool Options > Crop: 16:9', 'File > Prepare Image Sizes'], ['youtube', 'youtube thumbnail', 'thumbnail', 'widescreen', 'banner', 'desktop wallpaper', 'landscape']],
  [['Image > Same in Another Size', 'Image > Image Size', 'File > Prepare Image Sizes'], [
    'other size', 'another size', 'different size', 'resize for', 'resize for instagram', 'resize for story', 'resize for facebook', 'magic resize', 'make banner', 'make story', 'banner size', 'post size', 'same design', 'adapt size', 'facebook cover']],
  [['Image > Make Shop-Ready', 'File > Make Marketplace-Ready Images', 'File > Prepare Image Sizes', 'Select > Replace Background'], [
    'ready for shop', 'ready', 'make it ready', 'white background', 'for shop', 'for my shop', 'shop', 'shop photo', 'shop photos', 'shop ready', 'for store', 'for my store', 'store', 'webshop', 'web shop', 'online shop', 'online store', 'for amazon', 'for etsy', 'for ebay', 'for shopify', 'product size',
    'product photo', 'packshot', 'listing', 'sell', 'to sell']],
  [['Image > Screenshot'], [
    'screenshot', 'make it presentable', 'presentable', 'mockup', 'browser frame', 'window frame', 'phone frame', 'laptop frame',
    'screenshot frame', 'frame screenshot', 'clean screenshot']],
  [['Tool Options > Straighten', 'Edit > Free Transform'], ['walls', 'perspective', 'tilted building', 'fix tilted building', 'leaning building', 'keystone', 'walls lean', 'leaning walls', 'lean', 'leaning', 'upright', 'walls upright', 'straight walls', 'straighten walls', 'converging lines', 'fix perspective', 'vertical perspective']],
  [['Edit > Free Transform'], ['scale', 'scale layer', 'resize layer', 'resize object', 'resize logo', 'stretch', 'warp', 'distort', 'make object smaller', 'transform layer', 'rotate layer', 'resize text']],
  [['Image > Rotate Image by Angle', 'Tool Options > Straighten'], ['rotate little', 'rotate bit', 'rotate slightly', 'rotate by angle', 'rotate degrees', 'turn by angle', 'turn degrees']],
  [['Tool Options > Straighten', 'Image > Rotate Image by Angle'], ['horizon', 'uneven']],
  [['Layer > Add Contact Shadow', 'Layer Effects Presets > Apply Soft Shadow FX'], ['shadow under product', 'shadow under', 'add shadow', 'shadow', 'product shadow', 'soft shadow', 'floor shadow']],
  [['Layer > Duplicate Layer', 'Layer > Flip Layer Vertical'], ['reflection', 'add reflection', 'mirror reflection', 'water reflection']],
  // Bend lives in the Text tool's options row; Put Text on This Path sits on the Pen and Text options rows.
  [['Tools > Text', 'Layer > Add Text Layer'], ['curved text', 'curve text', 'text on curve', 'arc text', 'arched text', 'circular text',
    'text in circle', 'bend text', 'warp text', 'wavy text', 'round text', 'badge text']],
  [['Tools > Pen', 'Tools > Text'], ['text on path', 'text along path', 'type on path', 'put text on path', 'put text on this path']],
  [['Tools > Text', 'Layer > Add Text Layer'], ['bold', 'italic', 'change font', 'font size', 'bigger text', 'text size', 'edit text', 'change text', 'emoji', 'add emoji', 'letters', 'words', 'lettering', 'typography', 'underline']],
  [['Tool Options > Draw Line', 'Tools > Shape', 'Tool Options > Draw Arrow'], ['line', 'lines', 'straight line']],
  [['Tools > Shape', 'Tool Options > Draw Arrow'], ['triangle', 'draw arrow line', 'draw shape']],
  [['Layer > Turn into Shapes'], [
    'image trace', 'trace', 'trace image', 'trace logo', 'trace drawing', 'trace signature', 'signature to svg', 'signature to vector', 'handwriting',
    'vectorize', 'vectorise', 'make vector', 'convert to vector', 'turn into vector', 'photo to vector', 'drawing to vector', 'bitmap to vector', 'jpeg to svg', 'jpg to svg', 'png to svg', 'logo to svg', 'drawing to svg', 'turn into svg', 'make shapes', 'convert to shapes', 'vector shapes']],
  [['Tools > Shape', 'Tools > Marquee'], ['rectangle', 'oval', 'ellipse', 'draw rectangle around']],
  [['Tool Options > Rounded Corners'], ['round corners', 'rounded edges', 'round edges', 'rounded']],
  [['Tool Options > Same Height for Each Layer', 'Tool Options > Same Width for Each Layer'], ['same size', 'equal size', 'equal height', 'equal width', 'match height', 'match size', 'one height', 'one size', 'logos same height', 'logos same size', 'layers same size', 'resize logos', 'resize layers']],
  [['Tool Options > Distribute Horizontally', 'Tool Options > Distribute Vertically'], ['space evenly', 'even spacing', 'equal spacing', 'equal gaps', 'even gaps', 'spread evenly', 'distribute evenly', 'spread out', 'same distance']],
  [['Layer Effects Presets > Apply Outline FX', 'Tools > Brush'], ['stroke', 'outline text', 'text outline', 'white outline', 'add outline']],
  [['Image > Black & White', 'Image > Desaturate'], ['gray', 'grays', 'b&w', 'b/w', 'b w', 'black n white', 'monochrome', 'noir']],
  [['Select > Replace Background', 'Select > Subject'], ['without background', 'transparent', 'transparency', 'png background', 'knock out', 'cutout', 'silhouette', 'green screen', 'black background', 'colored background', 'solid background', 'studio background', 'plain background']],
  [['File > Place as Layer', 'Window > Go to Layers Panel'], ['double exposure', 'overlap photos', 'blend photos', 'blend images', 'blend two photos', 'merge photo', 'merge photos', 'merge image', 'merge images', 'join photos', 'join images', 'two photos', 'combine two pictures', 'superimpose', 'face swap', 'photo on photo', 'picture in picture', 'next to each other', 'signature', 'add signature']],
  [['Window > Go to Layers Panel'], ['multiply', 'screen blend', 'overlay', 'soft light', 'hard light', 'color dodge', 'color burn', 'layer', 'fill opacity', 'where layers', 'where are my layers', 'see through']],
  [['Layer > Set Layer Opacity'], ['set opacity', 'change opacity', 'make transparent', 'less opaque', 'more transparent']],
  [['Layer > Set Layer Blend Mode'], ['set blend mode', 'change blend mode']],
  [['Layer > Place Layer'], ['place layer', 'move layer to', 'position layer']],
  [['Layer > Turn Layer'], ['turn layer', 'rotate layer by angle', 'rotate layer degrees', 'layer angle']],
  [['Looks > Browse Looks', 'Filter > Repeat Last Filter'], ['filter', 'lut', 'luts', '3d lut', 'lut file', 'preset', 'style', 'styles', 'aesthetic', 'mood', 'moody', 'effect', 'color grading', 'color grade']],
  [['Look Presets > Apply Matte Fade Look', 'Looks > Browse Looks'], ['fade', 'faded', 'matte']],
  [['File > Open', 'Image > Exposure', 'Image > Color Temperature'], ['camera raw', 'raw', 'develop']],
  [['File > Open'], ['import', 'import photo', 'import image', 'choose photo', 'load image']],
  [['File > Convert Photos'], [
    'heic', 'heif', 'heic to jpg', 'heic to jpeg', 'iphone photos', 'convert', 'convert photos', 'convert images', 'convert pictures', 'batch convert', 'change format', 'change file type',
    'compress', 'compress photos', 'compress images', 'make photos smaller', 'shrink photos', 'reduce file size', 'smaller files', 'resize photos', 'resize images', 'resize many photos',
    'photos to pdf', 'images to pdf', 'jpg to pdf', 'png to jpg', 'jpg to png', 'webp to jpg', 'jpg to webp',
  ]],
  [['File > Export Image', 'File > Convert Photos', 'File > Quick Export'], ['smaller file', 'smaller file size', 'file smaller', 'too many mb', 'file too big', 'too big for email', 'compression', 'remove exif data', 'remove metadata', 'remove location']],
  [['File > Export Image', 'File > Quick Export'], ['share', 'send photo', 'send to friend', 'publish', 'quality', 'jpeg quality', 'jpg', 'jpeg']],
  [['View > New Guide', 'View > Show Guides', 'View > Show Rulers'], ['guides', 'guide', 'guidelines', 'guide lines', 'margin guides', 'margin lines', 'margins', 'safe area', 'safe zone']],
  [['File > Revert to Saved', 'Window > Go to History Panel', 'Edit > Undo'], ['start over', 'start again', 'go back to start', 'back to start', 'undo my changes', 'undo changes', 'reset everything', 'discard changes']],
  [['Filter > Glow', 'Filter > Gaussian Blur'], ['soft focus', 'hazy look']],
  [['Tools > Clone', 'Layer > Stamp Visible'], ['stamp', 'clone stamp', 'rubber stamp', 'copy part', 'duplicate object', 'copy object']],
  [['Tools > Brush', 'Tools > Bucket Fill'], ['coloring', 'color in', 'coloring in', 'highlighter', 'marker']],
  [['Layer > Duplicate Layer', 'Layer > Layer via Copy'], ['copy layer', 'clone layer', 'double layer']],
  [['Layer > Move Layer Up', 'Layer > Move Layer to Top'], ['bring forward', 'move forward', 'layer up', 'in front']],
  [['Layer > Move Layer Down', 'Layer > Move Layer to Bottom'], ['send backward', 'move backward', 'layer down']],
  [['Layer > Move Layer to Top'], ['bring to front', 'to front', 'on top']],
  [['Layer > Move Layer to Bottom'], ['send to back', 'to back']],
  [['Layer > Put Behind', 'Layer > Move Layer to Bottom'], ['behind', 'words behind', 'text behind', 'text behind person', 'text behind subject', 'behind person', 'behind object', 'stand behind', 'depth effect']],
  [['Layer > Add from Another Photo', 'File > Place as Layer'], ['from another photo', 'add object', 'insert object', 'add person', 'insert person', 'add someone', 'composite', 'compositing', 'put in photo', 'match light', 'match lighting']],
  [['Image > Learn From a Pair'], ['before and after', 'from a pair', 'copy an edit from a finished photo', 'work out the steps', 'reverse engineer edit', 'same edit as this pair']],
  [['Image > Quiet a Thing'], ['quiet thing', 'too bright in background', 'distracting color', 'make it less noticeable', 'less noticeable', 'camouflage', 'blend in', 'tone down', 'mute background object']],
  [['Filter > All Filters', 'Looks > Browse Looks'], ['filters', 'see filters', 'every filter', 'filter previews', 'try filters']],
  [['Layer > Lock Transparent Pixels'], ['alpha lock', 'lock alpha', 'lock transparency', 'preserve transparency']],
  [['File > Save All'], ['save everything', 'save all photos']],
  [['Image > Retinex (MSRCR)'], ['even light', 'even out light', 'retinex', 'msrcr']],
  [['Image > Total Variation Denoise'], ['smooth out noise', 'smooth noise', 'flatten noise', 'total variation']],
  [['Image > Stipple (Weighted Voronoi)'], ['pen dots', 'stipple', 'weighted voronoi', 'voronoi']],
  [['Image > Superpixel Mosaic'], ['cell mosaic', 'superpixel', 'slic']],
  [['Image > Edge-Preserving Smooth (Anisotropic)'], ['smooth keep edges', 'anisotropic smooth', 'anisotropic diffusion']],
  [['Image > Quantize Colors'], ['fewer colors', 'quantize', 'quantize colors']],
  [['Image > Adaptive Equalize (CLAHE)'], ['local contrast', 'clahe', 'adaptive equalize']],
  [['Image > Median Filter'], ['median', 'median filter']],
  [['Filter > Oil Paint', 'Image > Painterly (Anisotropic Kuwahara)'], ['painting', 'like painting', 'into painting', 'oil painting', 'painted', 'watercolor', 'watercolour', 'kuwahara', 'brush painting']],
  [['Filter > Sketch', 'Image > Ink Sketch (XDoG)'], ['drawing', 'like drawing', 'into drawing', 'pencil drawing', 'line art', 'line drawing', 'xdog']],
  [['Filter > Paint by Numbers'], ['paint by numbers', 'paint by number', 'painting by numbers', 'color by numbers', 'colour by numbers', 'color by number']],
  [['Tools > Color Picker'], ['pick color', 'pick color from', 'match this color', 'what color', 'get color', 'copy color']],
  [['Window > Go to Color Panel', 'Tools > Color Picker'], ['color wheel', 'color palette', 'choose color', 'palette', 'design colors', 'design palette', 'card colors']],
  [['Select > Subject', 'Select > Replace Background'], ['cut out dog', 'cut out product', 'cut out of', 'cut out from']],
  [['Select > Feather', 'Select > Refine Edge'], ['soften edge', 'soften edges', 'soft edge', 'soft edges', 'blur edge', 'blur edges']],
  [['Help > Keyboard Shortcuts', 'Help > What’s New', `Help > About ${APP_NAME}`], ['help', 'shortcuts', 'hotkey', 'tutorial', 'support', 'manual', 'user guide', 'documentation']],
  [['Tools > Lasso', 'Select > Subject', 'Tools > Crop', 'Edit > Cut Pixels', 'Layer > Layer via Cut'], ['cut piece out', 'cut out piece', 'cut a piece out', 'cut out a piece', 'cut part out']],
  [['Image > Channel Mixer', 'Window > Go to Color Panel', 'Image > Color Balance', 'Tools > Gradient'], ['mix colors', 'mix color', 'color mixer', 'blend colors', 'blend color']],
  [['File > Print', 'File > New Collage from Photos'], ['print two on page', 'print two photos on page', 'a4 collage', 'a4 layout', 'print a4 page']],
  [['Window > Project Hub', 'File > Open Recent'], ['where are my files', 'find my photos', 'my photos']],
  [['File > Export Image', 'Window > Project Hub', 'File > Prepare Image Sizes'], ['export all', 'export all open photos', 'export all photos', 'export open photos', 'export every photo', 'save all as jpeg', 'save all as jpg']],
  [['Layer > Put on a Surface', 'File > Place as Layer', 'Edit > Free Transform'], ['mockup', 'mock up', 'logo on mug', 'design on mug', 'design on bag', 'logo on bag', 'logo on shirt', 'design on shirt', 'put design on bag', 'put on surface', 'wrap around']],
  [['Tools > Gradient', 'Image > Gradient Map'], ['rainbow']],
  [['File > Document Info'], ['metadata', 'exif', 'color profile']],
  [['File > New Collage from Photos', 'File > Place as Layer'], ['put two photos together']],
];

/**
 * Everyday Search Commands wishes that Ask must not read as command names (Ask answers them itself or via the engine).
 */
export const SEARCH_ONLY_WISHES: ReadonlyArray<readonly [targets: readonly string[], phrases: readonly string[]]> = [
  [['File > Passport or ID Photo', 'Filter > Touch Up Portrait'], ['job application', 'photo for job application', 'application photo', 'cv photo', 'resume photo', 'photo for resume']],
  [['Image > Same in Another Size', 'Filter > Touch Up Portrait'], ['linkedin']],
  [['Image > Same in Another Size', 'Tool Options > Crop: 9:16'], ['wallpaper for phone', 'lock screen']],
  [['Tools > Healing Brush', 'Edit > Content-Aware Fill'], ['take someone out', 'take person out', 'remove someone', 'glare on glasses']],
  [['Filter > Smooth Skin', 'Tools > Healing Brush'], ['younger']],
  [['Image > Shadows-Highlights', 'Image > Exposure'], ['sun behind', 'sun behind us', 'against light', 'fix flash', 'flash too bright']],
  [['File > Open Recent', 'Window > Project Hub'], ['find photo', 'where is photo', 'get photo back', 'lost photo', 'deleted photo', 'get deleted photo back']],
  [['File > Export Image'], ['save to desktop', 'save on desktop']],
  [['File > Export Image', 'File > Convert Photos'], ['megabytes', 'too many megabytes', 'too big to send']],
  [['File > Convert Photos'], ['one pdf', 'combine into one pdf', 'pictures to pdf']],
  [['File > Duplicate Document'], ['make copy', 'copy of photo', 'work on copy']],
  [['File > New from a Design'], ['certificate', 'christmas letter', 'newsletter']],
  [['Edit > Combine Group Photos'], ['smile', 'smiling']],
  [['Image > Rotate 90° CW', 'Image > Rotate 90° CCW'], ['turn photo round', 'turn photo around', 'turn picture round', 'turn picture around']],
];

const absent = (what: string, words: string, ...nearest: string[]) => ({ says: `There is no ${what} here. Closest:`, nearest, words: words.split('|'), anywhere: true as const });

/**
 * What the app has no command for. The search says so in a line of its own and lists the nearest things that do exist,
 * so a person is never led to a command that only sounds right. `words` match a whole search; `anywhere` also inside one.
 */
export const NO_COMMAND_FOR: ReadonlyArray<{ readonly says: string; readonly nearest: readonly string[]; readonly words: readonly string[]; readonly anywhere?: true }> = [
  { says: 'There is no video editing here; photos can be exported as a short moving picture or made into a photo film. Closest:', nearest: ['File > Export Moving Picture', 'File > Make a Film', 'File > Export Image'], anywhere: true,
    words: ['video', 'videos', 'movie'] },
  { says: 'This is not one step here. Its two halves:', nearest: ['Filter > Smooth Skin', 'Filter > High Pass'],
    words: ['frequency separation'] },
  { says: 'Pictures are saved in RGB, not CMYK. Closest:', nearest: ['File > Export Image', 'Image > Selective Color'], words: ['cmyk'], anywhere: true },
  { says: 'Words in a photo cannot be read out or translated. Closest:', nearest: ['Window > Ask', 'Tools > Text'], words: ['ocr', 'extract text', 'translate'], anywhere: true },
  { says: 'Photos are renamed together in their project:', nearest: ['Window > Project Hub'], words: ['batch rename', 'rename photos'], anywhere: true },
  { says: 'Tool hints are switched on or off under ? in the bottom row. Closest:', nearest: ['Help > Keyboard Shortcuts'], words: ['hints', 'tool hints', 'show hints', 'hide hints', 'turn on hints', 'hints off', 'first tips'], anywhere: true },
  { says: 'There is no mail merge here. To repeat one edit across photos, open a project:', nearest: ['Window > Project Hub', 'Layer > Add Text Layer'], words: ['mail merge', 'data merge'], anywhere: true },
  absent('Pantone library', 'pantone', 'Window > Go to Color Panel', 'File > Brand Kits'),
  absent('3D', '3d|3d text', 'Filter > Emboss', 'Layer Effects Presets > Apply Embossed FX'),
  absent('sparkle effect', 'sparkle', 'Filter > Glow', 'Filter > Lens Flare'),
  { says: 'Photos are sorted, compared and cleared of doubles in their project:', nearest: ['Window > Project Hub'],
    words: ['find duplicates', 'duplicate photos', 'sort out bad photos', 'bad photos', 'sort photos', 'pick best photos', 'choose best photos', 'delete blurry photos', 'delete bad photos'] },
  { says: 'There are no photo books here. Closest:', nearest: ['File > New Collage from Photos', 'File > New Calendar', 'File > Print'],
    words: ['photo book', 'photo album', 'album'] },
];

/** The parts of a photo one command selects: a change asked of one of them is that command first, then the change. */
export const PHOTO_REGIONS: ReadonlyArray<{ readonly select: string; readonly name: string; readonly words: readonly string[] }> = [
  { select: 'Select > Sky', name: 'the sky', words: ['sky', 'skies', 'clouds'] },
  { select: 'Select > Background', name: 'the background', words: ['background', 'backdrop'] },
  { select: 'Select > Subject', name: 'the subject', words: ['subject', 'person', 'people', 'man', 'woman', 'girl', 'boy', 'dog', 'cat', 'car', 'product', 'foreground'] },
];

/**
 * Whole searches for one command that `COMMAND_PHRASES` cannot hold, because Ask reads that table and either answers
 * these words with other tools or leaves them to the engine. Each value is the menu and the registered title.
 */
export const SEARCH_ONLY_PHRASES: Readonly<Record<string, string | readonly string[]>> = {
  ...Object.fromEntries(PLAIN_WORDS.flatMap(([targets, phrases]) => phrases.map((phrase) => [phrase, targets]))),
  ...Object.fromEntries(SEARCH_ONLY_WISHES.flatMap(([targets, phrases]) => phrases.map((phrase) => [phrase, targets]))),
  ...Object.fromEntries(NO_COMMAND_FOR.flatMap(({ nearest, words }) => words.map((phrase) => [phrase, nearest]))),
  download: 'File > Export for Web',
  'zoom to fit': 'View > Fit on Screen',
  ai: 'Window > Ask',
  chat: 'Window > Ask',
  ...Object.fromEntries(["what's new", 'whats new', 'what is new', 'new features', 'new feature', 'tour', 'updates', 'changes', 'release notes', 'changelog'].map((phrase) => [phrase, 'Help > What’s New'])),
  inverse: 'Select > Invert',
  'select inverse': 'Select > Invert',
  'inverse selection': 'Select > Invert',
  'select sky': 'Select > Sky',
  'replace sky': 'Image > Sky',
  'dark mode': 'View > Dark',
  'dark theme': 'View > Dark',
  'night mode': 'View > Dark',
  'light mode': 'View > Light',
  'light theme': 'View > Light',
  // Opacity, blend mode and layer styles are controls inside a panel, so the words lead to that panel.
  layers: 'Window > Go to Layers Panel',
  history: 'Window > Go to History Panel',
  opacity: ['Window > Go to Layers Panel', 'Layer > Set Layer Opacity'],
  'layer opacity': ['Window > Go to Layers Panel', 'Layer > Set Layer Opacity'],
  'blend mode': ['Window > Go to Layers Panel', 'Layer > Set Layer Blend Mode'],
  'blend modes': ['Window > Go to Layers Panel', 'Layer > Set Layer Blend Mode'],
  'blending mode': ['Window > Go to Layers Panel', 'Layer > Set Layer Blend Mode'],
  adjustment: 'Window > Go to Adjust Panel',
  adjustments: 'Window > Go to Adjust Panel',
  'layer style': 'Window > Go to Adjust Panel',
  'layer styles': 'Window > Go to Adjust Panel',
  'layer effects': 'Window > Go to Adjust Panel',
  'quick selection': 'Tools > Quick Selection',
  'quick selection tool': 'Tools > Quick Selection',
  'quick select': 'Tools > Quick Selection',
  'smart object': 'Layer > Convert to Smart Object',
  'remove object': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  'remove person': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  'remove people': ['Tools > Healing Brush', 'Edit > Content-Aware Fill'],
  upscale: 'Image > Image Size',
  'new tab': 'File > New',
  tabs: 'Window > Open Documents',
  'switch tab': 'Window > Open Documents',
  'switch tabs': 'Window > Open Documents',
  'side by side': ['View > Two Up', 'View > Show Before and After'],
  'split view': 'View > Two Up',
  'split screen': 'View > Two Up',
  '2 up': 'View > Two Up',
  'two up': 'View > Two Up',
  'single view': 'View > Two Up',
  'compare documents': 'View > Two Up',
  'compare photos': 'View > Two Up',
  'reset layout': 'Window > Reset Workspace',
  'reset panels': 'Window > Reset Workspace',
  'default workspace': 'Window > Reset Workspace',
  swatches: 'Window > Go to Color Panel',
  'group layers': ['Layer > Group Selected Layers', 'Layer > Group Layer'],
  'select layer': 'Layer > Choose Layer',
  'active layer': 'Layer > Choose Layer',
  'activate layer': 'Layer > Choose Layer',
  'switch layer': 'Layer > Choose Layer',
  'pick layer': 'Layer > Choose Layer',
  'select layers': 'Layer > Choose Layers',
  'select multiple layers': 'Layer > Choose Layers',
  'choose multiple layers': 'Layer > Choose Layers',
  'save copy': 'File > Save Project As',
  merge: ['Layer > Merge Visible', 'Layer > Merge Down'],
  'batch edit': ['Edit > Give This Edit to Project Photos', 'Edit > Paste Adjustments to Other Photos'],
  'batch resize': ['File > Convert Photos', 'File > Prepare Image Sizes'],
  'bulk resize': ['File > Convert Photos', 'File > Prepare Image Sizes'],
  'make smaller': ['Image > Image Size', 'File > Convert Photos'],
  'blank page': 'File > New',
  'new drawing': 'File > New',
  'grid lines': 'View > New Guide',
  'snap to grid': 'View > Enable Snap to Guides',
  'flood fill': 'Tools > Bucket Fill',
  'select by color': 'Select > Color Range',
  'crop transparent edges': 'Image > Trim',
  'magnifying glass': 'Tools > Zoom',
  'clean view': 'View > Zen Mode',
  'center product': 'Layer > Center Layer in Canvas',
  'opposite colors': 'Image > Invert',
  'vanishing point': 'Edit > Free Transform',
};

/** Spanish words in English, read only when a search finds nothing as it is written: none can take an English word's place. */
export const SPANISH_WORDS = 'quitar:remove eliminar:remove borrar:remove fondo:background blanco:white negro:black recortar:crop cortar:cut copiar:copy pegar:paste cambiar:change tamano:size redimensionar:resize '
  + 'lienzo:canvas girar:rotate voltear:flip espejo:mirror enderezar:straighten brillo:brightness exposicion:exposure desenfocar:blur desenfoque:blur enfocar:sharpen nitidez:sharpen anadir:add agregar:add poner:add '
  + 'pincel:brush borrador:eraser cubo:bucket pintura:paint rellenar:fill capa:layer capas:layers nuevo:new aplanar:flatten deshacer:undo rehacer:redo guardar:save imprimir:print abrir:open niveles:levels sombra:shadow borde:border '
  + 'foto:photo filtro:filter marca:watermark mas:more menos:less como:as mascara:mask y:and de: del: el: la: los: las: en: un: una: mi: para: por: con: a: agua:';
