import { describe, expect, it } from 'vitest';
import { ACCOUNTS_COPY } from './accountsCopy';

describe('ACCOUNTS_COPY', () => {
  it('tells the person to choose Check again after installing Colima', () => {
    expect(ACCOUNTS_COPY.sandboxHowTo).toBe(
      'The helper app is Colima. In Terminal, run: brew install colima docker, then choose Check again.',
    );
    expect(ACCOUNTS_COPY.sandboxHowTo).toContain(ACCOUNTS_COPY.checkAgain);
    expect(ACCOUNTS_COPY.sandboxHowTo).not.toContain('reopen');
    expect(ACCOUNTS_COPY.sandboxCheckFailed).toBe('Couldn’t check for the helper app. Try again.');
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

describe('one name per tool', () => {
  it('names the rows Claude Code and Antigravity, the same words the planner menu and error sentences use', async () => {
    const { CLI_NAMES, plannerBaseName } = await import('./accountsCopy');
    expect(CLI_NAMES.claude).toBe('Claude Code');
    expect(CLI_NAMES.agy).toBe('Antigravity');
    expect(CLI_NAMES.agy).toBe(plannerBaseName('agy-cli'));
  });
});
