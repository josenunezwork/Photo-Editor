const brief =   {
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
  };
const commandId = 'creative-brief-plan-' + Date.now().toString();

const result = await new Promise((resolve, reject) => {
  const timeout = window.setTimeout(() => {
    window.removeEventListener('gimpshop:automation-result', handleResult);
    reject(new Error('Timed out waiting for gimpshop:automation-result.'));
  }, 5000);

  function handleResult(event) {
    if (!event.detail || event.detail.id !== commandId) {
      return;
    }

    window.clearTimeout(timeout);
    window.removeEventListener('gimpshop:automation-result', handleResult);
    resolve(event.detail);
  }

  window.addEventListener('gimpshop:automation-result', handleResult);
  window.dispatchEvent(new CustomEvent('gimpshop:automation-command', {
    detail: {
      id: commandId,
      command: 'plan-creative-brief',
      payload: brief,
    },
  }));
});

console.log(JSON.stringify(result, null, 2));
