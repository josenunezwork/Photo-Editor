// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { CREATIVE_PARTNER_HOST_COPY as COPY } from '@/ui/automation/agentRun/creative/partner/host/creativePartnerHostCopy';
import { ASK_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ENGINE_CONNECTION_COPY } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import { readAskResponse, requireReply } from './observation';
it('records a source refusal before Ask has a conversation reply', () => {
  const root = document.createElement('div');
  root.innerHTML = '<section data-creative-partner-host="true"><div role="status"></div><div role="status"></div></section>';
  root.querySelectorAll('[role="status"]')[1]!.textContent = ASK_REFUSAL_COPY.unsupported;
  expect(readAskResponse(root)).toBe(ASK_REFUSAL_COPY.unsupported);
});
it('ignores hidden stage announcements and progressive drafts until the reply settles', () => {
  const root = document.createElement('div');
  root.innerHTML = '<section data-creative-partner-host="true"><div role="status" aria-live="polite" aria-atomic="true" class="sr-only">Working</div></section>';
  expect(readAskResponse(root)).toBeNull();
  const reply = document.createElement('p'); reply.dataset.askReply = 'true'; reply.textContent = 'A settled reply'; root.firstElementChild!.append(reply);
  expect(readAskResponse(root)).toBe('A settled reply');
  const progressive = document.createElement('p'); progressive.dataset.askDraftLabel = 'true'; root.firstElementChild!.append(progressive);
  expect(readAskResponse(root)).toBeNull();
});

it('refuses missing or unresolved responses rather than recording a null refusal', () => {
  expect(() => requireReply(null)).toThrow();
  expect(() => requireReply(Promise.resolve('later'))).toThrow();
  expect(() => requireReply(' ')).toThrow();
  expect(requireReply(ASK_REFUSAL_COPY.unsupported)).toBe(ASK_REFUSAL_COPY.unsupported);
});

it('waits through a visible source check and ignores status in hidden bodies or engine connection banners', () => {
  const root = document.createElement('div');
  root.innerHTML = `<section data-creative-partner-host="true"><div data-engine-connection="absent"><p role="status">${ENGINE_CONNECTION_COPY.absent}</p></div><p role="status"></p><div hidden><p role="status">Hidden message</p></div></section>`;
  root.querySelectorAll('[role="status"]')[1]!.textContent = COPY.sourceChecking;
  expect(readAskResponse(root)).toBeNull();
});
