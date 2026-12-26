# Deployment

Creative Gates has three deployment tracks. Pick one artifact for a release;
the hosted and agentic build flags are mutually exclusive.

| Track | What it is | Cloud services | Guide |
| --- | --- | --- | --- |
| **A. Static-only** | The default, 100% client-side offline PWA — the free primary product. `npm run build` produces `dist/` and that is the whole deliverable. | None required (an optional Cloudflare/Netlify account only to host static files). | This page. |
| **B. Hosted control plane** | The optional commercial build with Supabase Auth, a 10-seat admission lease, and Stripe billing. | Supabase + Stripe + Cloudflare, a domain, and SMTP. | [HOSTED_DEPLOYMENT.md](./HOSTED_DEPLOYMENT.md). |
| **C. Agentic (BYO key)** | Track A plus the ADR 0046 browser provider transports: the user supplies their own OpenAI or Gemini API key and Agent Run calls the provider from the page. `npm run agentic:build`. | No Creative Gates-operated backend. The user needs a provider account and key. | This page, below. |

If you only want the free editor online, you are on **Track A** — read on. If you
are standing up the paid hosted experience, skip to **Track B** below.

**Track C is Track A with a wider `connect-src`.** It is a distinct artifact
because a Content-Security-Policy is baked in at build time, so no per-user
setting can widen one: the choice has to be *which build you ship*. Tracks B and
C are **mutually exclusive** — setting both env flags fails the build — and
Track A remains what a plain `npm run build` produces, unchanged, with no
provider endpoint anywhere in its output. Deploy Track C exactly like Track A
(publish `dist/`), and read
[ADR 0046](./adr/0046-byo-key-browser-provider-transport.md) first: in that
artifact CSP stops being the privacy backstop for the two provider origins.

---

## Track A — Static-only deploy

The default `npm run build` is offline-first: it emits the installable PWA
(`dist/manifest.webmanifest`, the caching service worker, hashed assets, and
`public/_headers`). There is **no server, no upload path, and no cloud config** —
every pixel is processed in the browser. Deploying is just publishing the `dist/`
directory as static files.

### 1. Build the artifact

```bash
npm ci
npm run build   # tsc -b && vite build → dist/
```

`dist/` is a self-contained static site. You can smoke it locally with
`npm run preview` before publishing.

> **Keep `VITE_HOSTED_ACCESS_ENABLED` unset.** `vite.config.ts` treats only the
> literal string `true` as the hosted build. Setting it flips the artifact into
> the commercial kill-switch edition (strips the PWA manifest and replaces
> `sw.js` with a self-unregistering cache-clearing worker), silently shipping a
> broken "offline" build. A plain `npm run build` never runs the hosted deploy
> checks, so nothing else catches the mistake. Leave the variable out of your
> host's environment entirely.

### 2. Choose a host

Any static host works, but the security posture differs — see
[Security headers and host portability](#security-headers-and-host-portability)
before choosing.

**Recommended — hosts that honor `public/_headers`:**

- **Cloudflare Pages (free tier).** Create a **Direct Upload** Pages project,
  then either:
  - run the checked-in `.github/workflows/deploy-static.yml` workflow
    (`workflow_dispatch`), which builds and uploads for you; or
  - upload manually: `npx wrangler pages deploy dist --project-name=<your-project>`.
- **Netlify.** Connect the repository. The checked-in `netlify.toml` runs
  `npm run build` and publishes `dist`; Netlify serves the emitted `_headers`
  file, so no separate `[[headers]]` blocks are needed.

Both platforms read `dist/_headers` (Cloudflare Pages and Netlify both
support the `_headers` file format), so the full HTTP security header set below
is applied.

**Workable but degraded — hosts that ignore `_headers`:**

- GitHub Pages, plain S3/object-bucket static hosting, and `vite preview` do
  **not** serve `_headers`. The site still works, but loses the HTTP-header
  protections listed below. Prefer a CDN/proxy in front that re-adds them, or
  use one of the recommended hosts.

**Serve the files exactly as built.** The service worker carries the SHA-256 of every file in `dist/` and installs
only when the host returns those bytes. The page is the one exception, because some hosts add a script to it: it must
name all of the build's scripts and styles and must not be a redirect. An edited page is replaced by the exact one as
soon as the host sends it. A host that changes any other file leaves the
site working online, but the deploy never installs for offline use and returning visitors stay on the build they have.
Switch off features that edit files or the page (script or analytics injection, HTML minifying, email obfuscation).
`_headers` marks the page `no-transform`, which not every such feature respects.

**Let browsers keep `/assets/`.** An install that is interrupted starts again on the next visit, and continues quickly
only because the browser's own cache still holds the files that arrived. `_headers` makes them cacheable. A host that
sends `Cache-Control: no-store` for `/assets/` can keep a visitor on an unreliable connection from ever finishing an
install, so that they get neither offline use nor later updates.

**Check what is live after each publish.** `deploy-static.yml` does this itself. Set the optional repository variable
`STATIC_APP_URL` to the public address so that the check sees the features of your own domain. Netlify's
connected-repository route and manual uploads do not run that workflow, so run it by hand. The address
appears in full in the workflow log, so never put a password or token in it:

```bash
npx vite-node scripts/smoke-static-deployment.ts https://<your-site>/
```

### 3. `deploy-static.yml` repository setup

To use the checked-in static publish workflow, configure the standalone
Cloudflare Pages project first, then set:

| GitHub setting | Value |
| --- | --- |
| Variable `STATIC_PAGES_PROJECT` | The **separate** free-tier Cloudflare Pages project name (distinct from the hosted project's `CLOUDFLARE_PAGES_PROJECT`). |
| Secret `CLOUDFLARE_ACCOUNT_ID` | Target Cloudflare account. |
| Secret `CLOUDFLARE_API_TOKEN` | Least-privilege token allowed to deploy that Pages project. |

The workflow refuses to run until `STATIC_PAGES_PROJECT` is set, pins
`VITE_HOSTED_ACCESS_ENABLED` to empty, and guards that the artifact is the
offline build (hosted-boundary marker absent, PWA manifest present) before it
uploads. Before building, it looks for a full `CI` run of the exact commit: a
green one is the proof, a red or unfinished one stops the release, and without
any it runs the full CI itself first. `Push checks` never count. It is a deliberate manual dispatch and never touches Supabase, Stripe,
or any control-plane resource.

> Create the free-tier Cloudflare Pages project (or connect the repo to Netlify)
> **before** the first dispatch — the workflow only uploads; it does not create
> the project.

### Security headers and host portability

`public/_headers` is the strongest layer of the site's defense. It is copied
verbatim into `dist/` by the build, and **only hosts that implement the
`_headers` file format apply it** (Cloudflare Pages and Netlify do; GitHub Pages,
S3 buckets, and `vite preview` do not).

The build also injects the Content-Security-Policy as an HTML
`<meta http-equiv="Content-Security-Policy">` tag into `index.html` (via
`vite.config.ts`) for **every** build, so the CSP travels with the HTML even on a
header-less host. That meta policy is the full CSP **minus `frame-ancestors`**,
which the CSP spec makes invalid in `<meta>` form. So `script-src`,
`connect-src`, `object-src`, `img-src`, `base-uri`, `worker-src`, and the rest
are still enforced anywhere.

Everything else in `public/_headers` is an HTTP **response header** that a
header-less host cannot emit at all. On GitHub Pages / S3 / `vite preview` you
therefore lose:

- **`Strict-Transport-Security`** (HSTS) — no forced-HTTPS pinning.
- **`X-Frame-Options: DENY`** *and* the meta-dropped **`frame-ancestors 'none'`** —
  clickjacking protection is fully absent, since neither form survives.
- **`Permissions-Policy`** — camera/geolocation/microphone/payment/usb are no
  longer denied by policy.
- **`Referrer-Policy`**, **`Cross-Origin-Opener-Policy`**, and
  **`X-Content-Type-Options: nosniff`**.
- **`Cross-Origin-Embedder-Policy`** — sent on `/*`, which isolates the page
  (below). Without it the page is not
  cross-origin isolated and the on-device models run on one thread. Results are
  the same, only slower. `vite preview` is the exception: this repo's config
  sends the opener and embedder policies there and on the dev server.
- The `no-store` shell and `immutable` asset **`Cache-Control`** tuning.

Bottom line: **the CSP is preserved (except clickjacking) everywhere, but HSTS,
clickjacking, Permissions-Policy, referrer, COOP, COEP, nosniff, and cache
tuning are lost on a host that ignores `_headers`.** For a public deployment, use
Cloudflare Pages or Netlify, or front the header-less host with a proxy that
re-adds these headers.

### Turning isolation on, and rolling back

Isolation lets the on-device models use several threads
([decision](adr/0290-adr-draft-the-app-is-cross-origin-isolated-and-on-device.md)). This build isolates the page:
`_headers` sends `Cross-Origin-Embedder-Policy: require-corp` once, on `/*`, which also covers every built folder.

- **A first deployment** (no earlier build of the app has ever been live at that address) can start directly with
  this build. No tab can be open on an older build, so there is nothing to prepare.
- **A site that already runs an earlier build** goes in two deploys, in order:
  1. **Step 1.** A build that sends the header on every built folder (`/assets/*`, `/worker-lazy/*`,
     `/segmentation-lazy/*`, …) but not on the page, so nothing changes for people yet.
  2. **Step 2 (this build).** Publish it only after a step 1 build is live, and never roll back past step 1
     afterwards.

Before publishing, check the live site:

```bash
npx vite-node scripts/check-isolation-ready.ts https://<your-site>/
```

It reads the live `sw.js`, asks for one script in each folder this build uses, and refuses unless every one arrives
with the header. A folder new in this build passes when the live page is already isolated, because its host then sends
the header on every path. `deploy-static.yml` runs it before uploading, against `STATIC_APP_URL` or the Pages project's own
`pages.dev` address. An address with nothing live (`sw.js` answers 404) or that does not exist yet passes; any other
failure to reach it refuses.

Cloudflare Pages reads at most 100 rules from `_headers` and header lines of at most 2,000 characters, and ignores
what goes past either without an error. The build fails before either limit is passed (`scripts/check-isolation-headers.ts`).
This build uses 12 rules.

> **After step 2, never republish a build from before step 1.** A tab opened on
> an isolated build stays on it, and starts only workers whose script carries the
> header. In every tab left open, autosave and Save to Projects then fail until
> the tab is reloaded, and work done since the last save can be lost. Rolling
> back to a step 1 build, or to step 2 with the header deleted from `/*`, is
> safe.

---

## Track B — Hosted control-plane deploy

The optional commercial build wraps the same local image engine in a Supabase +
Stripe control plane (passwordless Auth, a 10-seat PostgreSQL admission lease,
and server-authoritative billing). It requires live cloud accounts, a domain,
SMTP, and a gated CI-driven release pipeline. Editing stays fully client-side;
the control plane receives document data only through the **opt-in Cloud backup**
path (a signed-in user backing up an individual project uploads that project's
metadata plus a lossless `.gimpshop` archive per snapshot document to a private,
owner-scoped Supabase Storage bucket — see
[HOSTED_DEPLOYMENT.md](./HOSTED_DEPLOYMENT.md) and
[DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md)). Nothing else — pixels
from ordinary editing, exports, undo, recovery, or on-disk files — is ever sent.

That deployment has its own end-to-end runbook — prerequisites, database and
Edge Function validation, Stripe wiring, GitHub environment bootstrap, the
ordered release workflow, acceptance tests, monitoring, backup/restore, and
rollback:

**→ [docs/HOSTED_DEPLOYMENT.md](./HOSTED_DEPLOYMENT.md)**

Companion references:

- [docs/DATABASE_ARCHITECTURE.md](./DATABASE_ARCHITECTURE.md) — hosted schema,
  admission invariants, RLS, and billing flow.
- [docs/HOSTED_COSTS.md](./HOSTED_COSTS.md) — dated vendor pricing and break-even
  assumptions.
