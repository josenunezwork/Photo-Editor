/**
 * Command-line entry for `npm run catalogue:unmark`: removes a corner logo shared by at least three photos in a folder
 * and leaves every other pixel and every photo without the logo untouched.
 */
import { exitCodes } from '../run/exitCodes';
import { GOES_ON_HELP } from './folderPhotoFiles';
import { message } from './storage';
import { parseUnmarkArgs, unmarkCatalogue } from './unmark';

export const UNMARK_HELP = `Remove a shop logo from the corner of a folder of photos without changing anything else. Runs on this computer only.

npm run catalogue:unmark -- --in photos --out clean [--corner bottom-right]

  --in DIR          PNG, JPEG or WebP photos. Folders inside it are left out.
  --out DIR         A new or empty folder. Holds the clean photos with the same names, sizes and file types.
  --corner CORNER   Only check one corner: bottom-right, bottom-left, top-right or top-left. Default: all four.
  -h, --help        This help.

To go on: ${GOES_ON_HELP}
A logo counts only when at least three photos in the folder share it. Photos without it are copied byte for byte.
Where the corner around the logo is plain, the logo is replaced by the surrounding background; where the corner is
busy or touches the product, that photo is held with a reason instead of guessed.
Exit 0: all done. 2: some photos were held, or a photo in another format (HEIC, camera RAW, TIFF) was left out. 1: refused.
`;

async function main() {
  const args = exitCodes(process.argv.slice(2)).argv.filter(arg => arg !== '--');
  if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
    process.stdout.write(UNMARK_HELP);
    return;
  }
  const options = parseUnmarkArgs(args);
  const summary = await unmarkCatalogue(options, line => process.stdout.write(`${line}\n`));
  if (summary.held > 0 || summary.leftOutPhotos > 0) process.exitCode = 2;
}

main().catch((error: unknown) => {
  process.stderr.write(`${message(error)}\nSee npm run catalogue:unmark -- --help.\n`);
  process.exitCode = 1;
});
