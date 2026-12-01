import { create } from 'zustand';

const KEY = 'gimpshop:paidImageGeneration';

function readChoice(): boolean | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === 'false' ? false : value === 'true' ? true : null;
  } catch {
    return null;
  }
}

interface PaidImageGenerationPreference {
  readonly choice: boolean | null;
  readonly setChoice: (choice: boolean) => void;
}

export const usePaidImageGenerationPreference = create<PaidImageGenerationPreference>(set => ({
  choice: readChoice(),
  setChoice: choice => {
    try { localStorage.setItem(KEY, String(choice)); } catch { /* The current page still honors the choice. */ }
    set({ choice });
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener('storage', event => {
    if (event.key === KEY || event.key === null) usePaidImageGenerationPreference.setState({ choice: readChoice() });
  });
}
