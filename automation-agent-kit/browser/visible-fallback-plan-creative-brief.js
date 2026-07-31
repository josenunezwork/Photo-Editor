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
const panel = document.querySelector('[data-automation-agent-command="ready"]');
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
