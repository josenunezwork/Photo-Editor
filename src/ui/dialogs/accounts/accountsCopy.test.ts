import { describe, expect, it } from 'vitest';
import { ACCOUNTS_COPY } from './accountsCopy';

describe('ACCOUNTS_COPY', () => {
  it('tells the person to choose Check again after installing Colima', () => {
    expect(ACCOUNTS_COPY.sandboxHowTo).toBe(
      'The cut-out helper runs on Colima. In Terminal, run: brew install colima docker, then choose Check again.',
    );
    expect(ACCOUNTS_COPY.sandboxHowTo).toContain(ACCOUNTS_COPY.checkAgain);
    expect(ACCOUNTS_COPY.sandboxHowTo).not.toContain('reopen');
    expect(ACCOUNTS_COPY.sandboxCheckFailed).toBe('Couldn’t check for the cut-out helper. Try again.');
  });

  it('uses the Unicode ellipsis consistently: omitted on inline disclosure, kept on further-input and progress labels', () => {
    expect(ACCOUNTS_COPY.sandboxHowToSummary).toBe('How to install');
    expect(ACCOUNTS_COPY.signIn).toBe('Sign in…');
    expect(ACCOUNTS_COPY.plannerNone).toBe('Choose…');
    expect(ACCOUNTS_COPY.saving).toBe('Saving…');
    expect(ACCOUNTS_COPY.testing).toBe('Testing…');
    expect(ACCOUNTS_COPY.checking).toBe('Checking…');
    expect(ACCOUNTS_COPY.startingSandbox).toBe('Starting the cut-out helper…');

    expect(ACCOUNTS_COPY.save).not.toContain('…');
    expect(ACCOUNTS_COPY.test).not.toContain('…');
    expect(ACCOUNTS_COPY.forget).not.toContain('…');
    expect(ACCOUNTS_COPY.keep).not.toContain('…');
    expect(ACCOUNTS_COPY.checkAgain).not.toContain('…');
    expect(ACCOUNTS_COPY.startSandbox).not.toContain('…');

    for (const value of Object.values(ACCOUNTS_COPY)) {
      if (typeof value === 'string') {
        expect(value).not.toContain('...');
      }
    }
  });
});

describe('where things are kept', () => {
  it('says "this device", the app\'s one phrase for storage, in the Forget question and the tools check', () => {
    expect(ACCOUNTS_COPY.forgetConfirm('Acme')).toBe('Forget the Acme key on this device?');
    expect(ACCOUNTS_COPY.clisUnreadable).toBe('Couldn’t check the AI tools on this device.');
  });
});

describe('one name for the AI tools', () => {
  it('heads the section "AI tools" and lists the contents in the dialog\'s own order, in Preferences too', async () => {
    const { ACCOUNTS_PREFERENCE_COPY } = await import('../preferencesCopy');
    expect(ACCOUNTS_COPY.clisHeading).toBe('AI tools');
    expect(ACCOUNTS_COPY.description).toBe('The AI that Ask plans with, AI tools and API keys. Keys stay in this Mac’s keychain.');
    expect(ACCOUNTS_COPY.description.startsWith(ACCOUNTS_PREFERENCE_COPY.description)).toBe(true);
  });
});

describe('one name per tool', () => {
  it('names the rows Claude Code and Antigravity, the same words the planner menu and error sentences use', async () => {
    const { CLI_NAMES, plannerBaseName } = await import('./accountsCopy');
    expect(CLI_NAMES.claude).toBe('Claude Code');
    expect(CLI_NAMES.agy).toBe('Antigravity');
    expect(CLI_NAMES.agy).toBe(plannerBaseName('agy-cli'));
  });
});

describe('one name for the cut-out helper', () => {
  it('says "cut-out helper" in the button, the missing line, the install hint and the failed check', async () => {
    const { SANDBOX_COPY } = await import('./sandboxCopy');
    expect(ACCOUNTS_COPY.startSandbox).toBe('Start Cut-out Helper');
    expect(SANDBOX_COPY['not-installed']).toBe('Cut-outs need the cut-out helper, which isn’t installed. Ask can still plan and adjust.');
    for (const line of [ACCOUNTS_COPY.startSandbox, SANDBOX_COPY['not-installed'], ACCOUNTS_COPY.sandboxHowTo, ACCOUNTS_COPY.sandboxCheckFailed]) {
      expect(line).toMatch(/cut-out helper/i);
      expect(line).not.toMatch(/helper app|extra helper/i);
    }
  });
});
