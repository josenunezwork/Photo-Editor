// Wait for the visible panel host element instead of sleeping. Subtree
// observation resolves on the render that inserts it; the timeout only
// bounds the wait and never becomes a fixed delay.
async function waitForAutomationElement(selector, timeoutMs) {
  const budgetMs = timeoutMs || 15000;
  const immediate = document.querySelector(selector);

  if (immediate) {
    return immediate;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      const element = document.querySelector(selector);

      if (!element) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(element);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('Timed out after ' + budgetMs + 'ms waiting for ' + selector + '. Open the Automation panel in Creative Gates and try again.'));
    }, budgetMs);

    observer.observe(document.body, { childList: true, subtree: true });
  });
}

const command =   {
    "command": "plan-creative-brief",
    "payload": {
      "accent": "#14b8a6",
      "brand": "Northstar Studio",
      "campaign": "Summer launch",
      "client": "Northstar",
      "deliverables": [
        "social",
        "thumbnail",
        "watermark",
        "client-proof"
      ],
      "description": "Prepare the recurring creative queue for next week's launch assets.",
      "headline": "Try It Today",
      "headlines": [
        "Try It Today",
        "Early Access",
        "Launch Week"
      ],
      "outputDir": "./automation-handoff-queue",
      "proofLabel": "Round 1 Proof",
      "thumbnailTitle": "Design Faster",
      "title": "Northstar launch creative queue"
    }
  };
// Wait for the visible Agent Command host to exist rather than assuming the
// panel has already rendered.
const panel = await waitForAutomationElement('[data-automation-agent-command="ready"]');
const disclosure = panel?.closest('details');

if (disclosure instanceof HTMLDetailsElement) {
  disclosure.open = true;
}

const textarea = panel?.querySelector('textarea[aria-label="Automation agent command"]');
const runButton = Array.from(panel?.querySelectorAll('button') ?? [])
  .find((button) => button.textContent?.trim() === 'Run Agent Command');

if (!(textarea instanceof HTMLTextAreaElement) || !(runButton instanceof HTMLButtonElement)) {
  throw new Error('Visible Agent Command fallback controls were not found.');
}

textarea.value = JSON.stringify(command, null, 2);
textarea.dispatchEvent(new Event('input', { bubbles: true }));
runButton.click();

console.log('Submitted plan-creative-brief through the visible Agent Command fallback. Read [data-automation-agent-command-result="ready"].');
