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

// Wait for the automation bridge instead of sleeping. The bridge installs
// window.gimpshopAutomation first and marks the document root with
// data-gimpshop-automation="ready" last, so that attribute mutation is the
// completion signal. Resolves immediately when the bridge is already up.
async function waitForGimpshopAutomation(options) {
  const settings = options || {};
  const methods = settings.methods || [];
  const timeoutMs = settings.timeoutMs || 15000;
  const missingMethods = (api) => methods.filter((name) => typeof api[name] !== 'function');
  const readyApi = () => {
    const api = window.gimpshopAutomation;

    if (!api) {
      return null;
    }

    if (document.documentElement.getAttribute('data-gimpshop-automation') !== 'ready') {
      return null;
    }

    return missingMethods(api).length === 0 ? api : null;
  };
  const immediate = readyApi();

  if (immediate) {
    return immediate;
  }

  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      const api = readyApi();

      if (!api) {
        return;
      }

      window.clearTimeout(timer);
      observer.disconnect();
      resolve(api);
    });
    const timer = window.setTimeout(() => {
      observer.disconnect();

      const api = window.gimpshopAutomation;

      reject(new Error(api
        ? 'window.gimpshopAutomation is missing required methods after ' + timeoutMs + 'ms: ' + missingMethods(api).join(', ') + '. Refresh Creative Gates and try again.'
        : 'window.gimpshopAutomation was not installed within ' + timeoutMs + 'ms. Open Creative Gates, or fall back to dom-event-plan-creative-brief.js.'));
    }, timeoutMs);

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

const api = await waitForGimpshopAutomation({ methods: ['planCreativeBrief'] });

const plan = api.planCreativeBrief(brief);

console.log(JSON.stringify({
  ok: true,
  summary: plan.summary,
  firstCommandJson: plan.firstCommandJson,
  jobSheet: plan.jobSheet,
}, null, 2));
