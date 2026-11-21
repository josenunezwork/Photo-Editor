import type { GeneralImageProviderRefusal } from './imageProviderRefusal';

const names = { gemini: 'Gemini', openai: 'OpenAI' } as const;
export const GENERAL_IMAGE_PROVIDER_REFUSAL_COPY = Object.freeze({
  declined: ({ provider, reason }: GeneralImageProviderRefusal) => reason === 'not-billed'
    ? `${names[provider]} declined the image request and did not charge for it.`
    : `${names[provider]} declined the image request (${reason}).`,
  newRequest: 'Choose New Request to review the next image service.',
  next: (provider: string | undefined) => provider === 'gemini' || provider === 'openai'
    ? `You can choose ${names[provider]} for your next image request.`
    : 'Image services are temporarily unavailable.',
});
