/** Which photo a finished picture comes from, and where that photo lies in it (`finishedIn.ts`), away from the window. Page side: `overLookAside.ts`. */
import { serveAside } from './asideServe';
import { compared } from './finishedIn';
import type { CompareWork } from './overLook';

serveAside<CompareWork>(({ compare }) => Promise.resolve({ done: compared(...compare) }));
