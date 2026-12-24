import type { GeneralImageProviderRefusal } from './imageProviderRefusal';

const names = { gemini: 'Gemini', openai: 'OpenAI', agy: 'Google (through your Antigravity sign-in)' } as const;
export const GENERAL_IMAGE_PROVIDER_REFUSAL_COPY = Object.freeze({
  declined: ({ provider, reason }: GeneralImageProviderRefusal) => reason === 'not-billed'
    ? `${names[provider]} declined the image request and did not charge for it.`
    : reason === 'billing'
      ? `${names[provider]} declined the image request because of a billing issue. Check your provider account before trying again.`
      : `${names[provider]} declined the image request because an account limit was reached. Check your provider account before trying again.`,
  newRequest: 'Choose New Request to review the next image service.',
  next: (provider: string | undefined) => provider === 'gemini' || provider === 'openai' || provider === 'agy'
    ? `You can choose ${names[provider]} for your next image request.`
    : 'Image services are temporarily unavailable.',
});
