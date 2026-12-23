# Hosted builds: accounts, seats, and billing

**The account, seat, billing, and Cloud-backup sections apply only to the optional commercial hosted
build.** The default standalone build — the static download, the self-hosted copy, the installed PWA, the app you run from
`npm run dev` — has **no accounts at all**: no sign-in screen, no email, no seat, no
subscription, no account button, and no code for any of it. If you have never seen a sign-in
screen in front of the editor, those hosted-access sections are not about your copy. The final
privacy comparison also distinguishes the separate non-hosted `agentic` artifact.

In a hosted build, an *admission gate* sits in front of the whole application. You sign in with
your email address, the deployment gives your account a short-lived access lease, and only then
does the editor mount. This chapter walks every screen that gate can show you, what each button
does, how free seats and Pro subscriptions differ, and — stated precisely — what extra
information leaves your device compared with the static build.

What the gate does **not** change is the local editing model. Your images are still opened,
processed on your GPU, and stored by your browser on your machine. Cloud backup is the separate
exception: it is off by default and requires a signed-in user to enable it for one Library project.
The loading screen says so in the app's own words:

> Your images stay in this browser. We only check sign-in, capacity, and subscription status.

---

## Am I on a hosted build?

Three checks, any one of which is decisive:

| Signal | Hosted build | Non-hosted build (standalone or `agentic`) |
| --- | --- | --- |
| What you see on a cold load, before signing in | A sign-in card headed **Open your editing workspace** | The **Project Hub**, immediately |
| The menu bar's right side | An account chip — **Pro**, or **3/10 free** — left of the Essentials/Pro control | No account chip |
| Your browser's install action | None. Hosted builds ship no web manifest and no offline worker | An **Install** action is offered |

The account chip's visible text only appears on windows 1260 px and wider; below that it
collapses to its icon, but it is still there and still announces itself to assistive technology
as *"Hosted account. Pro subscriber."* or *"Hosted account. Free seat."*

For why hosted builds deliberately have no offline mode, see
[Performance, storage, offline, and privacy](performance-and-privacy.md) — a hosted build must
keep a current admission lease, so it strips the manifest and replaces the service worker with a
cache-clearing kill switch.

---

## What the gate does before you sign in

Until your account holds a current lease, **the editor does not exist in the page**. This is
stronger than an overlay:

- The application's own tree is not rendered at all until the first grant arrives.
- The container that will hold it is marked `inert` and `aria-hidden` while you are blocked, so
  it cannot be reached by pointer, keyboard, or a screen reader.
- The blocking screen is a modal dialog labeled **Hosted access required**, and focus is moved
  to its first control automatically.
- Each state announces itself once, assertively: *"Sign in is required before the editor can be
  used."*, *"All free workspaces are active. You can retry or subscribe."*, *"Checking hosted
  workspace access."*, *"Securing hosted workspace access."*, or the exact error text.

There is no keyboard shortcut into or around the gate, and no command-palette entry for it — the
palette lives inside the editor, which has not mounted yet.

---

## Signing in

The sign-in card is headed **Open your editing workspace**, under a header reading *GIMPshop
Web · Private pixels · hosted access*. Its one sentence of policy is:

> Sign in by email. The first 10 active users edit free; a subscription guarantees access when
> those seats are full.

(The number in that sentence is the shipped copy. The seat limit a deployment actually enforces
is server configuration — see [Free seats and the lease](#free-seats-and-the-lease) — and the
capacity screen always shows the real figure.)

**How do I sign in?**

1. Type your address into **Email address** (placeholder `you@example.com`). The field is
   focused for you on arrival and uses your browser's `email` autofill.
2. Complete the **Security verification** box below it — a Cloudflare Turnstile challenge.
   Until it returns a token, the submit button reads **Complete the security check** and stays
   disabled.
3. The button changes to **Continue with email**. Press it. While the request is in flight it
   reads **Sending secure link…**.

There is no password field, no "create account" step, and no social sign-in. The deployment uses
passwordless email links (Supabase Auth with PKCE), and **your account is created on your first
successful sign-in** — the same form serves new and returning users.

Under the button: *"By continuing, you agree to the **Terms** and acknowledge the **Privacy
Notice**"*, both of which open the deployment's own published pages in a new tab. Two small
assurance chips sit below — **Images stay local** and **Seats release automatically** — and, if
the operator configured one, a **Need help?** support address.

### "Check your email"

On success the card is replaced by a confirmation headed **Check your email**:

> We sent a secure sign-in link to **you@example.com**.

> You can close this tab after opening the link. The link expires automatically.

Open the link on the same device and browser you asked from; it returns you to the app's own
address and signs you in there. If you typed the address wrong, **Use a different email** takes
you back to the form.

The app never tells you how long the link is good for, because the deployment configures that —
if it has lapsed, request another one.

### The two loading screens

Between sign-in and the editor you may briefly see one of two spinners. They are different
states, not decoration:

| Heading | What is happening |
| --- | --- |
| **Securing your workspace** | The app is establishing or restoring your sign-in session. |
| **Finding an available workspace** | You are signed in, and the app is claiming an access lease. |

---

## Free seats and the lease

Hosted access is *concurrency-limited*, not user-limited. A fixed number of free workspaces can
be active at the same time; anyone may sign up.

- **A lease is per account, not per tab or per device.** The control plane stores exactly one
  lease row per user, so opening a second tab renews the same lease and consumes the same single
  seat.
- **A lease is short and renewed by a heartbeat.** In the shipped default configuration the free
  pool is **10** seats, a lease lives **90 seconds**, and the app heartbeats every **30 seconds**;
  every one of those three is a value the deployment's own configuration table can change, and
  the app uses whatever the server reports. The client additionally refuses to heartbeat faster
  than once every 15 seconds.
- **Heartbeats pause while the tab is hidden**, and resume the moment you come back to it. If
  the lease had already expired while you were away, you get **Workspace access needs attention**
  with *"Your hosted access lease expired while the app was inactive. Reconnect to continue."*
- **Signing out releases the seat immediately.** If that release cannot reach the server, lease
  expiry frees the seat anyway; that is what the **Seats release automatically** chip on the
  sign-in card refers to.
- **A paid subscriber does not consume a free seat** and is admitted regardless of how full the
  free pool is. That is the entire product difference — see below.

The account chip shows the live figure while you hold a free seat: **3/10 free** means three of
ten free seats are currently active, yours included.

---

## "Free capacity reached" — and the Pro checkout

If every free seat is taken when you claim one, the gate shows a screen labeled **Free capacity
reached**, headed **All 10 free workspaces are active** (with the deployment's real limit).

> Free seats reopen automatically when someone leaves. Upgrade now for guaranteed access without
> waiting.

You have three routes out of this screen:

**Wait and retry.** **Try a free seat again** re-claims. Nothing is charged, nothing changes; if
a seat has opened, you go straight into the editor. This is the right button if you are only
here occasionally.

**Subscribe.** The **Pro access** panel lists exactly what the subscription buys:

- Guaranteed access when free seats are full
- Secure Stripe checkout and self-service billing
- The same private, local-only image processing

**Get guaranteed access** opens Stripe Checkout; the button reads **Opening secure
checkout…** while the redirect is being prepared. Note what the panel does *not* do: where a
price would go, it says **Current price in checkout**, and the fine print underneath is explicit
— *"Review the current price, taxes, and renewal terms in secure Stripe Checkout before paying."*
**No screen in the app prints a price.** Stripe is the charging authority; treat any figure you
have seen in documentation or marketing as informational until Stripe itself shows it to you.

**Sign out.** Releases the session and returns you to the sign-in card.

The footer of this screen reads *"Signed in as you@example.com · Request abc123"*. That request
ID is worth copying if you contact support.

### What Pro is, and what it is not

This is the single most confusable thing in a hosted build, so plainly:

- **Hosted Pro is a subscription that buys admission.** It guarantees you a workspace when the
  free pool is full. Nothing else in the editor is gated on it — no tool, no filter, no export
  format, no panel. The capacity screen's own third bullet says the processing is identical.
- **The Essentials/Pro control in the menu bar is a workspace layout mode**, and has nothing to
  do with billing. It exists in every build, including builds with no accounts at all. See
  [Overview and first run](overview.md).

A free-seat user and a Pro subscriber run the same application with the same capabilities. Refer
to `docs/CAPABILITY_MATRIX.md` for what is shipped, gated, or not promised; none of its
boundaries move with a subscription.

---

## Coming back from Stripe

Checkout and the billing portal are **full-page navigations away from the app**, in the same
tab. From the capacity screen that costs you nothing, because the editor never mounted. From
inside a live session it does — **save or export anything you care about before opening billing
from the account dialog.**

When Stripe sends you back, the app appears with a small notice strip near the top of the
window, with a **Dismiss** button. The wording tells you exactly which thing happened:

When a blocking screen is up instead — sign-in, the free-capacity screen, or **Workspace access
needs attention** — the same notice is shown inside that screen and carries no **Dismiss** button,
because the screen itself is what you have to get past. A user whose payment went through and whose
admission claim then failed is told the payment arrived, rather than seeing only the error.

| Notice | What it means |
| --- | --- |
| **Payment received. Confirming your subscription…** | Checkout succeeded. The app is now waiting for the signed payment confirmation to reach the server. |
| **Subscription confirmed. Pro access is active.** | The confirmation arrived and your access is now paid. |
| **Your payment is still processing. The active workspace will refresh subscription access automatically.** | Still waiting, but you are already inside a workspace. Keep working. |
| **Your payment is still processing. Use Try again shortly; access changes only after secure payment confirmation arrives.** | Still waiting, and you are still on a blocking screen. |
| **Checkout was canceled. No subscription change was made.** | You backed out of Stripe. Nothing was charged and nothing changed. |
| **Billing settings closed. Plan changes apply once your access is confirmed.** | You returned from the customer portal. |

After a successful checkout the app re-checks your access up to **six** times, about three
seconds apart, for at most **30 seconds** in total, and then stops and tells you it is still
processing. This is normal and not an error: **payment confirmation is what grants paid access,
not the fact that you returned from Stripe.** If it takes longer than the app waits, use **Try
again** (or just carry on working) and it will pick the change up.

---

## The hosted account button

Once you are inside, a chip appears in the menu bar's right-hand group — after the **Ask**
button, before the Essentials/Pro control. It is present in both workspaces and on every screen,
including the Project Hub.

Clicking it opens the **Hosted Account** dialog, whose subtitle is your signed-in email address.
It contains:

**Your access row.** Either **Pro access** / *Guaranteed admission* with a **PAID** badge, or
**Free active seat** / *"3 of 10 free seats active"* with a **FREE** badge.

**One billing button**, whose label depends on which of those you are:

| You are | Button | What it does |
| --- | --- | --- |
| A Pro subscriber | **Manage subscription** | Opens the Stripe customer portal — payment method, invoices, cancellation. |
| On a free seat | **Review Pro options** | Opens Stripe Checkout. Below it: *"The current price, taxes, and renewal terms are shown by Stripe before you pay."* |

If you are already a customer but the checkout route is not the right one for your account, the
app falls back to the billing portal for you rather than failing.

**Delete account** and **Sign out**, side by side below a divider. Both are covered next.

Close the dialog with **Esc**, by clicking outside it, or with the **×** button (labeled *Close
Hosted Account dialog*).

---

## Signing out — and the shared-browser choice

**Sign out** never signs you out silently. It opens an alert dialog titled **Sign Out of This Browser?**, described as
*"Choose what happens to local workspace data."* It says why it asks:

> **Shared-browser warning:** keeping the local workspace means the next person who signs in on
> this browser can see open documents and crash-recovery snapshots.

Choose **Keep local workspace** or **Erase local workspace**. The confirm button then names your
choice. They are genuinely different actions:

**Keep local workspace and sign out.** Releases your seat and clears your sign-in session. Every
byte of local editing state — open documents, recovery copies, presets, recents, Library
projects — stays exactly where it is, ready for your next sign-in. This is the right choice on
your own machine.

**Erase local workspace and sign out.** Additionally clears the session data this browser has
accumulated. **What gets erased** states the scope:

> Erase deletes from this browser: open photos and their undo history, crash recovery copies, runs with
> their prepared photos and activity, photo previews and cutouts, imported originals of photos you removed
> from projects, Ask conversations and what Ask remembers, saved looks, reference pictures, Check Consistency
> results, presets, brand kits, export destinations and folder access, recents, AI provider keys, and your
> preferences.
>
> Saved projects stay, with their photos, edits, saved versions and any original files imported into them.
> Delete those from the Library if you also want them gone. Downloaded on-device models and the app’s own files
> stay too; they hold nothing of yours. Photo files and exports on your computer are never touched.
>
> Close other GIMPshop tabs first, and export anything you need. This cannot be undone.

Three properties of erase worth knowing:

- **Your saved Library projects survive it, by design.** An account-level erase is not a
  project-deletion command. To remove projects, delete them in the Project Hub — see
  [The Project Hub](project-hub.md).
- **It only touches GIMPshop's own data.** It clears storage keys that start with `gimpshop:`, `gimpshop.` or
  `gimpshop-`, and a fixed, named list of GIMPshop databases and private folders. It never deletes
  whatever else happens to share the origin.
- **The editor is torn down before the erase runs**, so nothing can rewrite the databases while
  they are being removed.

Erase says it is finished only when nothing is left. While another GIMPshop tab is open it never is: that
tab still holds its work. It is told to stop storing until you reload it: its photo loses crash recovery, and a
preset, brand kit or preference changed there is not saved. Save the photo first if you want it. The
sign-out completes and names what is left, for example:

> Signed out, but some things are still in this browser: open photos, work in other open GIMPshop tabs. Close
> other GIMPshop tabs, then clear this site’s data in your browser settings before sharing the device. That
> also deletes your saved projects.

An original photo that was imported less than a minute ago is also kept and named, because its project may
still be saving.

While either button is working, the dialog cannot be dismissed and the first button reads
**Signing out…**.

For the complete inventory of what lives in browser storage and which databases an erase
removes, see [Performance, storage, offline, and privacy](performance-and-privacy.md).

---

## Deleting your hosted account

**Delete account** in the account dialog opens an alert dialog titled **Delete Hosted Account?**,
described as *"Permanently delete the hosted identity and billing link for this account."*

> **This cannot be undone.** Active billing is cleaned up before the hosted account is removed.
> If provider cleanup fails, your account stays signed in so you can retry or contact support.

> Deleting the hosted account does **not** erase open documents, exports, or crash-recovery data
> in this browser. If you enabled Cloud backup, the account deletion also removes that backup.

The confirmation button stays disabled until **both** of these are satisfied:

1. **Type you@example.com to confirm** — your signed-in address, matched exactly (case is
   ignored, surrounding spaces are trimmed). A mismatch is refused with *"Type the signed-in
   email address exactly to confirm account deletion."*
2. The checkbox **I understand local-only documents are not deleted automatically and will remain
   on this browser.**

Then **Permanently delete hosted account** (**Deleting hosted account…** while it runs). The
request also requires a current lease; if yours has lapsed you get *"Reconnect to hosted access
before deleting this account."* — use **Try again** first.

On success you are signed out and told:

> Hosted account deleted. Saved Library projects stay in this browser; erasing the local
> workspace clears session data but keeps them, so delete them from the Library if you want them
> gone.

**What deletion covers.** Server-side it removes your identity, cleans up the billing link, and
removes your owner-scoped folder in the private project-files storage bucket — so anything you
had opted into **Cloud backup** goes with it. **What it does not cover:** anything on your
device. Deleting the account and erasing the local workspace are two separate actions; do both if
you are handing the machine on.

Ordering note: the delete flow needs a working session, so **delete the account first, then sign
out with erase** if you want both.

---

## "Workspace access needs attention"

This is the gate's general error screen: a heading, the billing notice when you arrived here
straight from checkout, the specific message, **Try again**, **Sign out**, and — when the server
supplied one — **Support request ID: …** plus a **Contact support** link.

The message is the useful part. These are the ones the app itself produces:

| Message | What it means |
| --- | --- |
| Your hosted access lease expired. Reconnect to continue. | The lease ran out server-side. **Try again** re-claims. |
| This browser no longer has an active hosted lease. Reconnect to continue. | The lease this tab held is no longer the current one — usually another tab or device re-claimed your single per-account lease. |
| Your hosted access lease expired while the app was inactive. Reconnect to continue. | The tab was hidden long enough for the lease to lapse. |
| Your hosted access lease expired before it could be renewed. Reconnect to continue. | A heartbeat did not land in time. |
| Hosted access was denied. Try again or contact support with the request ID. | An admission refusal that is not a capacity or lease case. Quote the request ID. |
| The admission service returned an already-expired lease. Reconnect to continue. | A clock or server fault; the app refuses to trust the lease rather than half-working. |
| The hosted access service did not respond in time. Check your connection and try again. | Request timeout. |
| The hosted access service could not be reached. Check your connection and try again. | No network path to the service. |
| The hosted service returned an unreadable response. / The hosted access service returned an unexpected response. | The service replied with something the client will not accept. Retry; if it persists, contact support with the request ID. |

**Try again** is always safe. None of these states charges anything, changes a subscription, or
touches your local documents.

---

## "Hosted access is not configured"

If you see this screen, the build itself is misconfigured — it is a deployment problem, not
something you can fix from the browser. It states its own intent:

> This production build is intentionally failing closed.

Beneath it is the exact list of what is wrong (a missing or invalid Supabase URL or key, a
missing Turnstile site key, a non-HTTPS Privacy or Terms URL, a placeholder value in a production
build, and so on), then:

> Follow `docs/HOSTED_DEPLOYMENT.md`, then rebuild. Never put the service-role or Stripe secret in
> a `VITE_` variable.

The failure is deliberate: a hosted build with a broken admission configuration refuses to load
the editor rather than serving it ungated. If you are a user rather than the operator, use the
**Contact** address shown, if there is one. Operators: `docs/HOSTED_DEPLOYMENT.md` is the
runbook, and every item on that list maps to one named build variable.

*(Local development only: a build that was compiled **without** the hosted boundary but is asked
to enable it at runtime raises "Hosted access is enabled at runtime, but this standalone build
does not contain the hosted access boundary." That is a build-configuration mistake, and cannot
occur in a correctly built artifact of either kind.)*

---

## What leaves your device — three build modes

This section is deliberately concrete, and agrees with
[Performance, storage, offline, and privacy](performance-and-privacy.md); read that chapter for
the full storage and network picture.

### Default standalone build: nothing

The standalone editor has no upload path. Its Content Security Policy permits same-origin connections and the
pinned first-use IS-Net download. The request carries no photo or project data. See
[ADR 0157](../adr/0157-on-device-object-segmentation.md).

### Hosted build: identity, admission, billing, and optional backup

A hosted build also permits connections to the deployment's Supabase project and Cloudflare's Turnstile endpoint.
Those connections carry the following data.

| What is sent | When | To whom |
| --- | --- | --- |
| Your email address | When you request a sign-in link | The deployment's Supabase Auth (which sends the mail via its own provider) |
| A Turnstile challenge token | With that same request | Cloudflare, then verified by Supabase |
| Your session token, plus a random per-tab identifier | On every claim, heartbeat, and release | The deployment's admission function |
| Your app's own return URL | When you open checkout or the billing portal | The deployment's billing function, then Stripe |
| The confirmation email you typed | When you delete your account | The deployment's account-deletion function |
| **Cloud backup content — opt-in, per project, off by default** | Only for a project you explicitly enable | Owner-scoped storage in your account |

Payment details are never handled by the app: checkout and the portal are Stripe's own pages,
reached by navigation.

Cloud backup is the project-content path and is enabled per project. Undo history, crash-recovery data, recents and their thumbnails, remembered file handles, per-document version history, and on-device analytics are not included.

Cloud backup's project-content path is a per-project switch in the Project Hub, not an account
setting — including which of your data it does and does not carry. It is covered in
[The Project Hub](project-hub.md).

### Agentic static artifact: direct, operator-keyed providers

The separate `agentic` artifact is non-hosted but deliberately does not use the standalone CSP. Its
`connect-src` also allows `https://api.openai.com` and
`https://generativelanguage.googleapis.com`. A user-supplied key stored on this device can drive the
matching direct source only after you select it, arm the run, and consent to the exact reduced
preview. The key and reviewed bounded turn go only to the provider you selected. Standalone and
hosted artifacts compile these direct browser transports out.

---

## What can go wrong

**The submit button says "Complete the security check" and will not press.** The Turnstile
challenge has not returned a token yet. Wait for the box to finish, or interact with it if it
asks you to.

**"Security check failed. Refresh it or try again." / "Security check expired. Run it again to
continue." / "Security check timed out. Check your connection and retry."** The challenge did not
complete. Use **Retry security check** beneath the message.

**"The security check could not be loaded." / "The security check loaded without its verification
API."** Cloudflare's challenge script did not load — usually a blocker extension, a restrictive
network, or an outage. Sign-in cannot proceed without it; try another network or temporarily
allow `challenges.cloudflare.com`.

**The sign-in link does not sign me in.** Open it in the same browser you requested it from, and
only once — these links are single-use and expire. Request a new one from the form.

**"Free capacity reached" and I am the only person I know using this.** Seats are counted across
everyone on that deployment, not just your organization. Use **Try a free seat again** in a
minute, or subscribe for guaranteed admission.

**I paid, and I am still on a blocking screen.** Access changes when the signed payment
confirmation reaches the server, not when Stripe redirects you back. The app polls for about 30
seconds and then says *"Your payment is still processing…"*. Press **Try again** shortly. If it
has not resolved after a few minutes, contact support with the request ID.

**"Checkout was canceled. No subscription change was made."** You left Stripe without paying.
Nothing happened; you are exactly where you were.

**"Reconnect to hosted access before opening billing settings." / "…before deleting this
account."** Your lease is not current, and both of those actions require a live one. Press **Try
again** to re-claim, then repeat the action.

**"This browser no longer has an active hosted lease. Reconnect to continue." in a tab I left
open.** Your account holds one lease; another tab or device re-claimed it. **Try again** in the
tab you want to keep using.

**My work disappeared when I opened billing.** Checkout and the portal navigate the whole tab
away from the app. Save or export before opening billing from a live session. (Crash recovery may still hold a recovery copy — see [History and undo](history-and-undo.md) and
[Performance, storage, offline, and privacy](performance-and-privacy.md) — but it preserves
visible 8-bit pixels, not undo history or full precision.)

**"Signed out, but some things are still in this browser…"** Usually another GIMPshop tab is open. Close every
other tab on this site, then either sign in and erase again, which keeps your saved projects, or use your
browser's own "clear site data", which deletes them too.

**I deleted my account and my projects are still here.** Correct and intended — deletion removes
the hosted identity and billing link, not local data. Delete projects in the Project Hub, or clear site data.
**Erase local workspace and sign out** keeps saved projects.

**There is no Install action.** Expected in a hosted build; it must maintain a live lease, so the
manifest and offline worker are removed at build time.

**"Hosted access is not configured."** A deployment error, not a user error. See the section
above.

---

## Quick reference

| Task | Where |
| --- | --- |
| Sign in | The gate's **Email address** field ▸ security check ▸ **Continue with email** |
| Fix a typo in the address | **Check your email** ▸ **Use a different email** |
| Retry a full free pool | **Free capacity reached** ▸ **Try a free seat again** |
| Subscribe | **Free capacity reached** ▸ **Get guaranteed access**, or account chip ▸ **Review Pro options** |
| See the price | Only in Stripe Checkout — the app never shows one |
| Check which seat you hold | The menu-bar account chip (**Pro**, or **3/10 free**) |
| Manage payment method, invoices, cancellation | Account chip ▸ **Manage subscription** (Pro) |
| Recover from a lease error | **Workspace access needs attention** ▸ **Try again** |
| Sign out, keep local data | Account chip ▸ **Sign out** ▸ **Keep local workspace and sign out** |
| Sign out on a shared machine | Account chip ▸ **Sign out** ▸ **Erase local workspace and sign out** |
| Delete the hosted account | Account chip ▸ **Delete account** ▸ type your email ▸ tick the box ▸ **Permanently delete hosted account** |
| Back a project up to your account | Project Hub ▸ project detail ▸ **Cloud backup** |
| Quote something to support | The **Request** / **Support request ID** on the capacity and error screens |

### Related chapters and references

- [Overview and first run](overview.md) — the window tour, where the account chip sits, and the
  Essentials/Pro workspace control (which is not billing).
- [The Project Hub](project-hub.md) — projects, versions, and the full **Cloud backup** workflow.
- [Performance, storage, offline, and privacy](performance-and-privacy.md) — what is stored on
  this device, why hosted builds are not installable, and the complete network boundary.
- `docs/CAPABILITY_MATRIX.md` — the authoritative shipped / gated / not-promised boundary. No
  boundary in it moves with a subscription.
- `docs/HOSTED_DEPLOYMENT.md` — the operator runbook behind every screen in this chapter.
- `docs/HOSTED_COSTS.md` — what the hosted control plane costs to run, and why the free pool is
  sized the way it is.
- `docs/adr/0002-hosted-project-backup.md` — the Cloud backup storage model and its guardrails.
