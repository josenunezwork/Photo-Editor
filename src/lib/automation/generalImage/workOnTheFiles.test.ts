import { expect, it } from 'vitest';

import { isForThePanel, isWorkFromAList, isWorkOnTheFiles, keepsSomethingApart } from './workOnTheFiles';

it('knows everyday work with the photos of a project, which the Ask panel took for orders to the app', () => {
  for (const words of [
    'Put the file name in small gray letters into the bottom left corner of every photo', 'Write the file name on every photo', 'Rename the files by what they show',
    'Make a CSV with name, width and height', 'Which of these photos are too small for the shop?', 'Tell me which photos have writing on them',
    'Make a price list picture from prices.csv', 'Could you rename all photos after the product, please?', 'How many products are on each photo?',
    'Give me a list of all photos with their size', 'Number the photos in the order of their names',
  ]) { expect(isWorkOnTheFiles(words), words).toBe(true); expect(isForThePanel(words), words).toBe(false); }
});

it('leaves the panel its own: orders to the app, questions about it, and work that is not about photos', () => {
  for (const words of [
    'Rename this project', 'Rename the project to Autumn', 'Delete these photos', 'Delete all photos', 'Export all photos', 'Undo the last step', 'Put all photos into a folder', 'Rename this file',
    'What can you do?', 'How do I export?', 'Which photos can I upload?', 'What files do you support?', 'What happens to my photos?', 'Is it free?',
    'Write an email to my customers', 'Make a spreadsheet with my sales', 'Make a grocery list for the week', 'Add these photos to another project', 'Open the first photo',
  ]) expect(isWorkOnTheFiles(words), words).toBe(false);
});

it('knows work from a named list over an open file, and leaves alone what only names one', () => {
  for (const words of ['Make our backpack in all colors of colors.csv.', 'Please make it in every language from texts.csv', 'Change the title to the names in products.csv']) expect(isWorkFromAList(words), words).toBe(true);
  for (const words of ['Make a CSV with name, width and height', 'Send prices.csv to Anna', 'Delete colors.csv', 'Make an invoice from orders.csv', 'Make it brighter', 'Write an email to my customers']) expect(isWorkFromAList(words), words).toBe(false);
});

it('knows a set wish of which the set on this Mac would do only half', () => {
  for (const words of ['make it black and white but keep the red', 'darken the photos that are too bright', 'make it warmer except the sky']) expect(keepsSomethingApart(words), words).toBe(true);
  for (const words of [null, 'straighten', 'make it brighter', 'make it brighter but not too much', 'make it warmer but only a little']) expect(keepsSomethingApart(words), String(words)).toBe(false);
});
