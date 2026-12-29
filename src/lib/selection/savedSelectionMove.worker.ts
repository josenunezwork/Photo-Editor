import type { Size } from '@/model/types';
import type { SavedSelection } from '@/model/SavedSelection';

import { moveSavedSelections } from './savedSelectionGeometry';
import type { SelectionGeometryOperation } from './selectionGeometry';

self.onmessage = ({ data }: MessageEvent<{ records: readonly SavedSelection[]; from: Size; operation: SelectionGeometryOperation }>) => {
  self.postMessage(moveSavedSelections(data.records, data.from, data.operation));
};
