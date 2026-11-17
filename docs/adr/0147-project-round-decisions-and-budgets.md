# ADR 0147 — Project automation keeps its results; install and first-use budgets for project work

Status: Accepted — decided by the planning session under the owner's delegation.

## Decisions

1. **A project selection is the automation scope.** A non-empty photo selection (including selected photos a filter
   hides) is exactly what a project recipe reviews and runs on; an empty selection means the whole project, and the
   review says which.
2. **Recipe results are kept as project versions.** Running a reviewed recipe saves each successful result as an
   editable version on its project photo through the one save path. Capacity refusal stops that photo's save; older
   versions are never removed. Saving an unchanged document again is a no-op that says "Already saved".
3. **The product-cleanup recipe isolates the subject and applies no blind treatment.** It uses Ask's on-device subject
   matte and changes only alpha; the former contrast, equalize and denoise steps are removed because they smeared
   lettering and texture. A photo with no confident subject, or with a detected person, is reported "needs a check" and
   exports nothing; the job continues with the next photo.
4. **Ask keeps the scope it was opened with.** Opened from a project, Ask's scope is the selected photos or the project,
   and whole-set requests ("make these consistent", "put every product on white") compile to a local set draft
   instead of an image-engine offer.
5. **Small interaction calls.** The project view filter is named "Active projects" so it no longer shares the Hub's
   "Projects" name; a crop ratio picked from its menu previews once the menu has closed; Cull's key guide names the
   keys that advance to the next photo.

## Budgets

Install precache moves from 1,505 kB to 1,515 kB gzip (measured 1,511.0 kB on Node 24.20.0). Decisions 1, 2 and 5 run
in the Project Hub and must work offline. The new recipe cutout module was routed behind the Agent Run first-use
boundary instead of being installed (it reaches Ask's matte code only through `await import()`).

Non-Agent on-demand moves from 780 kB to 785 kB (measured 780.23 kB), and the agentic variant from 785 kB to 790 kB to
keep its 5 kB mode allowance. Whole-set Ask's set controller, review grid, reference look and ordinal resolution load
on the first set request from the marketplace first-use group so the Agent Run aggregate stays under 450 kB
(measured 434 kB on the branch). Entry, boot and Agent Run ceilings are unchanged. The ADR 0145 rule stands: dormant
or optional code never joins boot or precache to fit a raised fence.
