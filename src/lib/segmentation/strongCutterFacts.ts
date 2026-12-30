import { modelYes } from './modelYes';

// How large the stronger cut-out model is, apart from the model itself (strongCutterModel.ts): it names no URL, so the
// offer can say the size without loading anything of it.

/** The model file and the runtime it needs: both come with the one yes. */
export const STRONG_MODEL_FILE_BYTES = 143_916_968, STRONG_RUNTIME_FILE_BYTES = 17_920_659, STRONG_CUTTER_BYTES = STRONG_MODEL_FILE_BYTES + STRONG_RUNTIME_FILE_BYTES;

/** A no to it from a person who has the cut-out model of before: they are asked once. */
export const strongCutterNo = /* @__PURE__ */ modelYes('gimpshop.strongCutterDeclined.v1');
