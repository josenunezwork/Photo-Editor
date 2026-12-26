import backpackUrl from './samples/sample-product-backpack.jpg';
import bowlUrl from './samples/sample-product-bowl.jpg';
import lampUrl from './samples/sample-product-lamp.jpg';
import mugUrl from './samples/sample-product-mug.jpg';
import shoeUrl from './samples/sample-product-shoe.jpg';
import vaseUrl from './samples/sample-product-vase.jpg';
import { SAMPLE_PRODUCTS } from './hubSampleProductNames';
import { readSamplePhotoFile } from './samplePhoto';

/** In the order of `SAMPLE_PRODUCTS.files`. Their backdrops, light and sizes differ, so Make These Consistent has something to do. */
const PHOTO_URLS = [backpackUrl, shoeUrl, lampUrl, bowlUrl, mugUrl, vaseUrl];

/** The sample project's photos. Rejects when one cannot be read: a set with a photo missing is not the sample. */
export function createSampleProductFiles(): Promise<File[]> {
  return Promise.all(PHOTO_URLS.map((url, index) => readSamplePhotoFile({ url, fileName: SAMPLE_PRODUCTS.files[index]! })));
}
