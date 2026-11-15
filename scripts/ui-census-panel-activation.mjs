/** A trial separates frame readiness under overlap from the panel's actual click. */
export async function activateCensusPanel(tab) {
  await tab.click({ trial: true, timeout: 10_000 });
  await tab.click({ timeout: 2_000 });
}
