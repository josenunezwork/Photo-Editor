// Wait for the bridge's DOM readiness marker instead of sleeping. It is the
// last write of a successful bridge installation, and it is observable even
// when page globals are hidden from the agent.
async function waitForAutomationBridgeRoot(timeoutMs) {
  const budgetMs = timeoutMs || 15000;
  const isReady = () => document.documentElement.getAttribute('data-gimpshop-automation') === 'ready';

  if (isReady()) {
    return true;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (!isReady()) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(true);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      reject(new Error('The Creative Gates automation bridge did not report data-gimpshop-automation="ready" within ' + budgetMs + 'ms. Open Creative Gates and try again.'));
    }, budgetMs);

    observer.observe(document.documentElement, {
      attributeFilter: ['data-gimpshop-automation'],
      attributes: true,
    });
  });
}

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

// The DOM command listener is installed by the same bridge effect that marks
// the document root ready, so this readiness wait guarantees a listener exists
// for the command dispatched below without touching page globals.
await waitForAutomationBridgeRoot();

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
