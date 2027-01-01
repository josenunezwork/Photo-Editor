import { expect, it } from 'vitest';

import { repairAskSpellingV1 } from './spellingRepair';

/** What shops sell, rooms hold and photos show. None of it is a typing error. */
const ORDINARY_WORDS = `
couch stroller strollers folder folders boots cooker cookers pouch pouches beaker beakers cleanser cleansers lighter lighters marker markers
colander colanders blanket blankets flower flowers tower towers towel towels shower showers clock clocks cloak cloaks clogs clutch latch ladder ladders
bladder platter platters planter planters printer printers washer washers dryer dryers freezer freezers cooler coolers toaster toasters blender blenders
grater graters sifter sifters strainer strainers container containers trainer trainers sneaker sneakers slipper slippers sandal sandals loafer loafers
bracelet bracelets necklace necklaces earring earrings pendant brooch watches wallet wallets purse purses satchel backpack backpacks suitcase suitcases
luggage briefcase holster holsters leash collar collars crate crates kennel aquarium feeder feeders birdcage chair chairs armchair recliner recliners
ottoman footstool stool stools bench benches table tables desk dresser dressers drawer drawers wardrobe cabinet cabinets shelf shelves bookcase bookshelf
mirror mirrors curtain curtains carpet carpets mattress pillow pillows cushion cushions duvet quilt quilts throw linen linens lantern lanterns candle candles
candlestick vase vases planks plank flooring tiles ceiling window windows doorway staircase fireplace radiator faucet faucets bathtub basin toilet
kettle kettles teapot teapots saucer saucers plate plates bowls skillet saucepan casserole spatula ladle whisk tongs peeler peelers corkscrew opener openers
knife knives cutlery spoon spoons chopsticks napkin napkins coaster coasters apron aprons thermos tumbler tumblers pitcher pitchers decanter goblet glasses
shirt shirts blouse blouses sweater sweaters cardigan hoodie hoodies jacket jackets raincoat trousers leggings shorts skirts dress dresses pajamas
slacks socks stockings gloves mittens scarf scarves beanie helmet helmets goggles sunglasses umbrella umbrellas belts buckle buckles zipper zippers buttons
lipstick mascara blusher eyeliner perfume perfumes shampoo conditioner lotion lotions serum serums softener whitener moisturizer razor razors trimmer trimmers
camera cameras tripod tripods lenses laptop laptops tablet tablets keyboard keyboards mouse monitor monitors speaker speakers headphones earbuds charger chargers
router routers console consoles controller remote cable cables adapter adapters battery batteries recorder recorders projector scanner scanners
hammer hammers wrench wrenches pliers chisel chisels drill drills sander grinder grinders toolbox shovel shovels trowel rakes mower sprinkler sprinklers
trellis gazebo hammock grill grills smoker charcoal tents canteen canoe paddle paddles bicycle bicycles scooter scooters skateboard tricycle
guitar guitars violin drums trumpet piano puzzle puzzles marbles dolls teddy rattle crayons paintbrush easel notebook notebooks binder binders stapler
scissors envelope envelopes stamps calendar calendars poster posters magnet magnets sticker stickers plaque trophy trophies locker lockers mailbox mailboxes
coffee creamer chocolate cookie cookies cracker crackers cereal noodles burger burgers waffle waffles peach peaches cherry cherries lemon lemons melon melons
carrot carrots radish spinach celery greenery almond almonds walnuts honey mustard ketchup vinegar cheese yogurt butter waiter farmer gardener baker
punches valve valves slate slats stand stands blinds grange orchard marsh beach river harbor bridge street garden gardens
relief reliefs leather suede velvet copper bronze brass marble granite ceramic porcelain bamboo wicker rattan plastic rubber denim cotton woolen fleece
catalogue dialogue sharpener recovery original criminal contract contour religious malicious creamy crunchy often farther stranger`
  .trim().split(/\s+/u);

it('never turns an ordinary word into another one', () => {
  expect(ORDINARY_WORDS.length).toBeGreaterThan(400);
  const changed = ORDINARY_WORDS.flatMap(word => repairAskSpellingV1(`darken the ${word}`).repairs.map(({ from, to }) => `${from} > ${to}`));
  expect(changed).toEqual([]);
});

it('still repairs typing errors', () => {
  const typed = {
    brigther: 'brighter', sqare: 'square', balck: 'black', blakc: 'black', contrats: 'contrast', contast: 'contrast', saturaton: 'saturation', vingette: 'vignette', strighten: 'straighten',
    straigten: 'straighten', backgroud: 'background', desaturat: 'desaturate', clarty: 'clarity', vibrence: 'vibrance', warmr: 'warmer', darkr: 'darker', blury: 'blurry', shadwos: 'shadows',
  };
  expect(Object.fromEntries(Object.keys(typed).map(word => [word, repairAskSpellingV1(`make it ${word}`).repairs[0]?.to]))).toEqual(typed);
});

it('reads "a couch warmer" as "a touch warmer", and a couch as a couch', () => {
  expect(repairAskSpellingV1('make it a couch warmer').text).toBe('make it a touch warmer');
  for (const words of ['darken the couch', 'make it a couch', 'put it on a couch', 'make the couch warmer', 'add a couch']) expect(repairAskSpellingV1(words).repairs, words).toEqual([]);
});

it('still reads another form of a wish, or a slip that happens to be in a dictionary, as the wish', () => {
  const meant = {
    clearer: 'cleaner', crispy: 'crisp', lightness: 'brightness', wintery: 'winter', unsaturated: 'desaturated', pastels: 'pastel', muter: 'muted',
    burry: 'blurry', shaper: 'sharper', vlivid: 'vivid', warner: 'warmer', danker: 'darker',
  };
  expect(Object.fromEntries(Object.keys(meant).map(word => [word, repairAskSpellingV1(`make it ${word}`).repairs[0]?.to]))).toEqual(meant);
  expect(['decease', 'deduce', 'lowers'].map(word => repairAskSpellingV1(`${word} the brightness`).text)).toEqual(['decrease the brightness', 'reduce the brightness', 'lower the brightness']);
});

it('reads a real word as the wish it stands for only where a wish is said', () => {
  const read = {
    'make it waiter': 'make it whiter', 'make it a bit farmer, please': 'make it a bit warmer, please', 'make the photo look marker': 'make the photo look darker',
    'more contract': 'more contrast', 'turn up the contract': 'turn up the contrast', 'turn the contract up': 'turn the contrast up', 'add contract': 'add contrast', 'make the contract higher': 'make the contrast higher', 'inert the colors': 'invert the colors',
    'make the wall waiter': 'make the wall whiter', 'make the brick wall waiter': 'make the brick wall whiter', 'add some pinch': 'add some punch', 'add a greed tint': 'add a green tint', 'more yellowish': 'more yellow', 'add a farmer light': 'add a warmer light', 'make the sky look farmer': 'make the sky look warmer', 'make the wall a bit waiter': 'make the wall a bit whiter', 'make it bolder': 'make it punchier',
    'make it look like winer': 'make it look like winter', 'less yellowish': 'less yellow', 'increase the situation': 'increase the saturation', 'boots the contrast': 'boost the contrast', 'give it a vantage look': 'give it a vintage look',
  };
  expect(Object.fromEntries(Object.keys(read).map(words => [words, repairAskSpellingV1(words).text]))).toEqual(read);
  for (const words of ['make the waiter brighter', 'make the big red boots brighter', 'darken couch', 'make all boots darker', 'sharpen the contract', 'add more boots', 'put it in a folder', 'make it creamy', 'make the contract brighter', 'put the bolder font on it', 'make the couch green', 'make it orangish', 'make it a marker', 'recreate the background',
    'make it warmer and remove the cooker']) expect(repairAskSpellingV1(words).repairs, words).toEqual([]);
  expect(repairAskSpellingV1('make it orangish').text).toBe('make it a bit orange');
});
