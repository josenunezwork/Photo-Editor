/** A sample project as a device knows it: by its name and its photos' names. */
export interface SampleProductSet {
  readonly name: string;
  readonly files: readonly string[];
}

/** The sample project. Start knows its names without its photos, which are fetched when the project is made. */
export const SAMPLE_PRODUCTS: SampleProductSet = {
  name: 'Sample project',
  files: ['Canvas backpack.jpg', 'Running shoe.jpg', 'Table lamp.jpg', 'Clay bowl.jpg', 'Stoneware mug.jpg', 'Ribbed vase.jpg'],
};

/** The set drawn in code that the app made until December 2026. Whoever has it keeps it, in Projects. */
export const DRAWN_SAMPLE_PRODUCTS: SampleProductSet = {
  name: 'Sample products',
  files: ['Ceramic mug.jpg', 'Water bottle.jpg', 'Gift box.jpg', 'Honey jar.jpg', 'Hand cream.jpg', 'Sparkling can.jpg'],
};
