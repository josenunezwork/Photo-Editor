/** The words of the shop list made from an export report. */
import { countNoun } from '@/lib/shell/copyFormat';

const pictures = (count: number) => countNoun(count, 'picture');

export const SHOP_LIST_COPY = {
  open: 'Shop List…',
  title: 'Shop list',
  subtitle: (name: string, count: number) => `${name} · ${pictures(count)}`,
  intro: 'Makes a product list (CSV) in the form Shopify imports, with the pictures of this export. It is saved on this device; nothing is sent.',
  list: {
    heading: 'Your shop’s product list',
    help: 'Choose the CSV you exported from Shopify. Everything in it stays as it is; only the picture columns change.',
    without: 'Without it, the list has only handle, title and pictures, for photos matched to a product list before.',
    choose: 'Choose File…',
    change: 'Choose Another…',
    remove: 'Remove',
    problems: {
      empty: 'There are no products in that file.',
      broken: 'That file has a quote mark that never closes, so its columns cannot be told apart. Export it again and choose the new file.',
      'no-handle': 'That file has no Handle column. Choose the product export from Shopify.',
      unreadable: 'That file could not be read. Choose a CSV file.',
      'too-big': 'That file is larger than 32 MB. Export fewer products at a time.',
    },
  },
  address: {
    heading: 'Where the pictures are',
    help: 'Shopify takes pictures only from web addresses. Upload the exported files in Shopify under Content, Files. Then paste the address of any one of them here.',
    label: 'Address',
    placeholder: 'https://…/files/picture.jpg',
    empty: 'Without an address, the list names each file in its own column, and you fill in the address beside it.',
    invalid: 'Paste the whole address, starting with https://.',
    otherName: (file: string) => `“${file}” is not a file of this export. If the shop changed the names, the addresses in the list will not work.`,
    found: (file: string) => `Found “${file}”. The other addresses are made the same way, so open one to check before you import.`,
  },
  titleAsAlt: 'Use the product’s title where a picture has no description',
  result: (count: number, products: number) => count === 0 ? 'No picture can go into the list yet.' : `${pictures(count)} for ${countNoun(products, 'product')}`,
  split: (replaced: number, added: number) => `${replaced.toLocaleString('en-US')} replaced, ${added.toLocaleString('en-US')} added`,
  leftOut: (count: number) => `${countNoun(count, 'photo')} not in the list`,
  why: {
    'no-product': 'No product handle. Choose your shop’s list above, or match the photo to a product list first.',
    'not-in-list': 'No product in your list fits it',
    gone: 'No longer in this project',
  },
  oldStays: 'If your list already has a picture for one of these, that picture stays.',
  save: 'Save List',
  close: 'Close',
  fileName: (projectName: string) => `${projectName} shop list.csv`,
} as const;
