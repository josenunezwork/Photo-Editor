import { documentShowsUnsaved } from '@/ui/projects/projectCollectionSaveState';
import { resolveProjectCollectionSaveStatus } from '@/ui/projects/projectCollectionSaveStatus';

import { provideProjectSaveRules } from './documentTabSaveText';

// Loaded for its effect: the lists of open photos in the editor then say what a photo's project holds.
provideProjectSaveRules({ showsUnsaved: documentShowsUnsaved, status: resolveProjectCollectionSaveStatus });
