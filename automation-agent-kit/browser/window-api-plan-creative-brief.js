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

const api = window.gimpshopAutomation;

if (!api) {
  throw new Error('window.gimpshopAutomation is not available. Try dom-event-plan-creative-brief.js next.');
}

const plan = api.planCreativeBrief(brief);

console.log(JSON.stringify({
  ok: true,
  summary: plan.summary,
  firstCommandJson: plan.firstCommandJson,
  jobSheet: plan.jobSheet,
}, null, 2));
