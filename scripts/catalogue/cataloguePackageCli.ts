import { runCataloguePackageCommand } from './cataloguePackage';
import { message } from './storage';

runCataloguePackageCommand(process.argv.slice(2)).then(
  code => { process.exitCode = code; },
  error => {
    console.error('Catalogue package refused: ' + message(error));
    process.exitCode = 1;
  },
);
