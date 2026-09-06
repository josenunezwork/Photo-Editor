import type { CreativeCandidateTemplateIdV1, CreativePlanningFailureCodeV1, CreativeTypedCandidateV1 } from '@/lib/automation/agent/creative/creativeSessionTypes';

export const CREATIVE_PLANNER_UI_COPY = Object.freeze({
  title: 'Explore Directions', prepareDirections: 'Review Sharing for Directions…', prepareCritique: 'Review Sharing for Result…',
  unavailable: 'Directions need a supported photo and active provider approval. Local editing remains available.',
  reviewUnavailable: 'Result review needs a selected view and active provider approval',
  requestDirections: 'Request Directions', reviewResult: 'Review Result', cancel: 'Cancel', stop: 'Stop',
  preparing: 'Preparing the exact views for your review…', requesting: 'Requesting directions…', reviewing: 'Reviewing the selected result…',
  sharingTitle: 'Review What Will Be Sent', requestLabel: 'Your request', clausesLabel: 'Goals to review',
  sharingDetail: 'This request sends the text and images shown here to the selected provider. It uses one provider turn.',
  preparationRefused: 'This view or provider access is unavailable. Your current canvas remains available; prepare a fresh review to continue.',
  imageUnavailable: 'A sharing preview could not be displayed. Prepare a fresh review before sending it.',
  candidatesTitle: 'Directions to Preview', candidatesDetail: 'Preview a direction on the canvas before deciding. Use the existing Keep action to apply the displayed result.',
  selecting: 'Preparing the selected canvas preview…', selected: 'Shown on Canvas', selectionRefused: 'This direction no longer matches the current view. Prepare a fresh request.',
  judgmentsTitle: 'Visual Goal Review', judgmentDetail: 'These are model interpretations of the shown images. Pixel measurements and preservation checks remain separate.',
  supports: 'Supports the Goal', tradeoff: 'Tradeoff', uncertain: 'Uncertain',
  current: 'Current photo', reference: 'Reference view', candidate: 'Selected candidate',
  cancelled: 'Request cancelled. The current canvas remains available.',
});
export const CREATIVE_PLANNER_FAILURE_COPY: Readonly<Record<CreativePlanningFailureCodeV1, string>> = Object.freeze({
  'invalid-request': 'This request could not be admitted. Review the current photo and provider access, then prepare a fresh request.',
  'invalid-response': 'The provider did not return a supported result. Your current canvas remains available.',
  'stale-request': 'The photo, request, or sharing approval changed. Prepare a fresh review.',
  cancelled: CREATIVE_PLANNER_UI_COPY.cancelled,
  'provider-unavailable': 'The selected provider could not complete this request. Check its access or continue with the local editing controls.',
  'insufficient-alternatives': 'The available treatments did not produce two different directions. Continue with the local editing controls or revise the request.',
});
const TITLES: Readonly<Record<CreativeCandidateTemplateIdV1, string>> = Object.freeze({
  'temperature-v1': 'Color Temperature', 'exposure-v1': 'Exposure', 'exposure-temperature-v1': 'Light and Color',
  'light-balance-v1': 'Light Balance', 'warm-color': 'Warm Color', 'tonal-contrast': 'Tonal Contrast', 'soft-detail': 'Soft Detail',
});
export const creativePlannerCandidateTitle = (candidate: CreativeTypedCandidateV1, index: number): string => `${index + 1}. ${TITLES[candidate.templateId]}`;
export const creativePlannerPreviewLabel = (candidate: CreativeTypedCandidateV1, index: number): string => `Preview ${creativePlannerCandidateTitle(candidate, index)}`;
export function creativePlannerCandidateValues(candidate: CreativeTypedCandidateV1): string {
  switch (candidate.templateId) {
    case 'temperature-v1': return `Temperature ${candidate.temperaturePermille / 1000}`;
    case 'exposure-v1': return `Exposure ${candidate.exposureMilliEv / 1000} EV`;
    case 'exposure-temperature-v1': return `Exposure ${candidate.exposureMilliEv / 1000} EV · Temperature ${candidate.temperaturePermille / 1000}`;
    case 'light-balance-v1': return `Balance ${candidate.balanceMillistops / 1000} stops · Lift ${candidate.liftMillistops / 1000} stops`;
    default: return 'Fixed local treatment';
  }
}
export const creativePlannerProviderLabel = (provider: string, model: string): string => `Provider: ${provider === 'openai' ? 'OpenAI' : 'Gemini'} · ${model}`;
export const creativePlannerImageLabel = (role: 'current' | 'reference' | 'candidate', width: number, height: number): string => `${CREATIVE_PLANNER_UI_COPY[role]} · ${width} × ${height}`;
