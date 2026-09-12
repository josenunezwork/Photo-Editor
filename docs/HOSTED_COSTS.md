# Hosted Cost Model

> Pricing checked **July 13, 2026** against the vendors' official pricing and
> documentation. Prices are in USD, exclude tax, and can change. Re-check the
> linked pricing pages before launch and at least once per quarter.

The estimate covers online infrastructure. It does not price engineering or
support labor, a business entity, accounting, legal/privacy/tax advice,
insurance, paid observability, password-management seats, refunds, disputes, or
tax collected from customers.

This estimate prices the optional hosted access-control plane. WebGL rendering,
ordinary project data, images, exports, undo history, and recovery data remain
in the browser. The one exception is an explicit per-project Cloud backup: it
stores that project's metadata and snapshot archives in private Supabase
Storage. The baseline below assumes nobody enables that optional feature, so
its Storage and egress use are not included.

## Executive estimate

| Scenario | Approximate fixed cost | Appropriate use |
| --- | ---: | --- |
| Local or self-hosted editor | **$0/month** | Offline use; hosted admission disabled |
| Free pilot on vendor free tiers | **$0/month**, or roughly **$0.83-$1.67/month** when annual domain cost is averaged | Short test with real users; not the production recommendation |
| Production minimum | **$25.83-$26.67/month** | Small production beta: one Supabase Pro project, Cloudflare Pages, custom SMTP on a free allowance, and a typical domain budget |
| Production with paid transactional email | **$45.83-$46.67/month** | Same stack plus the current $20/month Resend Pro tier |

Stripe has no fixed monthly fee on standard US pricing, but takes payment and
Billing fees from every successful subscription payment. The worked example in
this guide uses the product's default **$9/month** customer-facing price label.

## Assumptions

- The business and Stripe account are US-based and charges use domestic cards.
- There are at most 10 simultaneous free sessions. Paid subscribers bypass the
  free-seat pool.
- A session heartbeats every 30 seconds. Ten free sessions are assumed to stay
  connected 24 hours a day for a conservative upper-bound calculation.
- One Supabase production project uses the default Micro compute size.
- Database contents remain well below 8 GB and monthly active users remain well
  below 100,000.
- No user enables Cloud backup. Its project archives and the related Storage and
  egress use are therefore outside this baseline.
- Cloudflare serves only the static Vite build. Supabase Edge Functions serve
  the authenticated access and billing API.
- Authentication email stays within 100 messages/day and 3,000/month. If the
  launch needs more, use the paid-email line item.
- The domain costs $10-$20/year. The actual amount depends on the TLD and
  registry; the midpoint used in examples is $15/year, or $1.25/month.

## Why ten simultaneous users fit the baseline

The free admission path uses one `access-session` claim, a 30-second heartbeat,
and an explicit release on sign-out. At a deliberately pessimistic 24/7
utilization:

```text
10 sessions x 2 heartbeats/minute x 60 x 24 x 30
= 864,000 heartbeat invocations/month
```

Claims, releases, checkout calls, portal calls, and webhooks add a comparatively
small number of invocations at this scale. Supabase Pro includes **2 million
Edge Function invocations/month**, so the always-full free pool consumes about
43% of the included allowance. Each additional continuously connected paid
session adds about 86,400 invocations/month. At roughly 20 total always-on
sessions, heartbeat traffic is about 1.73 million invocations/month and still
fits the included allowance. Real browser usage should be substantially lower.

This is an invocation estimate, not a load-test result. Before a public launch,
run the concurrency acceptance test in [HOSTED_DEPLOYMENT.md](./HOSTED_DEPLOYMENT.md)
and monitor the first billing cycle.

## Free pilot

| Service | Included allowance relevant here | Estimated fixed cost |
| --- | --- | ---: |
| Cloudflare Pages Free | Static asset requests are free and unlimited; up to 500 builds/month | $0 |
| Cloudflare Turnstile Free | Unlimited challenges and up to 20 widgets; suitable for most production applications | $0 |
| Supabase Free | 50,000 MAU, 500 MB database, 5 GB egress, and 500,000 Edge Function invocations | $0 |
| Resend Free, if using email auth | 3,000 emails/month and 100/day | $0 |
| Stripe standard pricing | No setup or monthly fee; transaction fees apply only when paid | $0 fixed |
| `pages.dev` hostname | Included | $0 |
| Optional domain | Registry-dependent, budgeted at $10-$20/year | $0.83-$1.67/month averaged |

Do not call the free pilot production:

- Supabase Free projects can pause after a week of inactivity.
- Supabase Free does not include the production plan's retained daily backups.
- Its 500,000 monthly Edge Function allowance is below the 864,000-heartbeat
  worst case for ten sessions connected continuously.
- Supabase's built-in email sender is explicitly a non-production service,
  sends only to pre-authorized team addresses, and is currently limited to two
  messages/hour. A custom SMTP provider is required for real users.
- Free email and monitoring plans generally have no uptime SLA.

The pilot is suitable for validating signup, ten-way admission, the eleventh
user's payment prompt, Checkout, and webhook-driven paid access before upgrading
the production Supabase organization.

## Production baseline

| Service | Plan and allowance | Monthly estimate |
| --- | --- | ---: |
| Supabase | Pro; one Micro project, 100,000 MAU, 8 GB disk, 250 GB egress, 2 million Edge Function invocations, seven days of daily backups and seven days of logs | **$25.00** |
| Cloudflare Pages | Free; static assets only | **$0.00** |
| Cloudflare Turnstile | Free; unlimited challenges and up to 20 widgets | **$0.00** |
| Custom SMTP | Resend Free within 3,000 emails/month and 100/day | **$0.00** |
| Domain | $10-$20/year planning range | **$0.83-$1.67** |
| Stripe | No fixed monthly fee; see variable fees below | **$0.00 fixed** |
| **Total fixed** | Before tax and payment fees | **$25.83-$26.67/month** |

Supabase explains the $25 one-project total as a $25 Pro subscription plus
approximately $10 of Micro compute, offset by the plan's $10 monthly compute
credit. Adding a second always-on Micro project to the same paid organization is
approximately $10/month. A project in a separate Free-plan organization can
serve as staging if its pausing and backup limits are acceptable.

For more predictable authentication-email support, replace Resend Free with
Resend Pro. Its current entry tier is $20/month for 50,000 emails, making the
fixed total approximately **$45.83-$46.67/month**.

This baseline is production-oriented for a small beta, not enterprise high
availability: it has one database region, no read replica/failover target, and
no separately priced vendor SLA. Define recovery and availability objectives
before using it for regulated or business-critical workloads.

## Stripe variable fees and unit economics

For a standard US account taking a domestic card, Stripe currently lists:

- Payments: **2.9% + $0.30** per successful online card transaction.
- Stripe Billing pay-as-you-go: **0.7% of Billing volume**.
- International cards: an additional **1.5%**.
- Currency conversion when required: an additional **1%**.

Checkout itself does not add a separate fixed monthly charge in this design.
Taxes, refunds, disputes, non-card payment methods, Stripe Tax, and custom
pricing can change the result and are not included below.

For one $9 domestic-card monthly subscription:

```text
Payments percentage       $9.00 x 2.9% = $0.261
Payments fixed fee                         $0.300
Billing fee               $9.00 x 0.7% = $0.063
Estimated Stripe fees                      $0.624
Estimated net before tax/refunds           $8.376
```

At ten paying subscribers:

| Item | Monthly amount |
| --- | ---: |
| Gross subscription revenue | $90.00 |
| Estimated Payments fees | -$5.61 |
| Estimated Billing fees | -$0.63 |
| Production fixed cost at the $15/year domain midpoint | -$26.25 |
| **Remainder before tax, refunds, disputes, support, and profit** | **$57.51** |

At these assumptions, four $9 domestic-card subscribers net approximately
$33.50 after Stripe and cover the $26.25 fixed baseline. Ten simultaneous free
users with no subscribers still cost approximately $26.25/month in production;
"free" describes user admission, not infrastructure.

## Overage and optional costs

| Item | Current planning figure | When it applies |
| --- | ---: | --- |
| Supabase Edge Function overage | $2 per additional 1 million invocations | Pro usage above 2 million/month when the spend cap permits overage |
| Supabase MAU overage | $0.00325 per MAU | Above 100,000 MAU on Pro |
| Supabase database disk | $0.125/GB | Above the included 8 GB |
| Supabase uncached egress | $0.09/GB | Above the included 250 GB |
| Additional Supabase Micro project | Approximately $10/month | Paid staging project or another environment |
| Supabase PITR | $100/month per seven days, plus at least Small compute | Optional finer-grained recovery; not needed for this metadata-only baseline |
| Cloudflare Workers Paid | $5/month minimum | Not needed while Pages serves only static assets; relevant if APIs move to Workers |
| Resend Pro | $20/month for 50,000 emails | When the free SMTP allowance/support posture is insufficient |
| Gemini API for the hosted Agent Run provider proxy (ADR 0029) | Usage-priced per token; a text-only turn is roughly 5,000–10,000 input + under 1,000 output tokens across at most 2 provider requests, so budget on the order of **$1 per 1,000 turns** at the dated Flash-tier list prices. Re-check Google's pricing page before enabling; the 200-turn/user/day quota caps the worst case. | Only after the owner applies the quota migration and supplies a provider key as described in `HOSTED_DEPLOYMENT.md`; $0 while the shipped keyless planner remains in use. |
| Domain | Registry and TLD dependent | Annual renewal; Cloudflare Registrar adds no markup |

Supabase's spend cap covers Edge Function invocations, egress, disk, MAU, and
several other usage items, but not compute or PITR. Leave the spend cap enabled
for the first production cycle, configure vendor billing alerts, and review the
upcoming invoice weekly during launch.

## Cost controls

1. Keep document pixels client-side. Treat each opt-in project archive as a
   separately measured Storage and egress cost.
2. Keep Cloudflare Pages static; do not add Pages Functions unless there is a
   measured reason.
3. Keep one production Supabase project on Micro until metrics justify more.
4. Keep Supabase Pro spend cap enabled initially.
5. Alert at 50%, 75%, and 90% of Edge Function and egress allowances where the
   vendor or external monitoring supports it.
6. Preserve the server-side free-seat limit at 10; never trust a Vite variable
   or UI counter as the authority.
7. Expire abandoned leases in PostgreSQL instead of paying for a permanently
   connected service or queue.
8. Review Stripe webhook failures daily during launch; missed entitlement
   updates cause support cost even when infrastructure cost is low.
9. Set domain auto-renewal and billing-contact reminders.
10. Re-run this estimate after changing heartbeat frequency, pricing, file
    storage, authentication method, or paid-user volume.

## Official sources

All sources below are vendor-owned primary sources, accessed July 13, 2026.

- [Supabase pricing](https://supabase.com/pricing) — plan price, MAU, disk,
  egress, storage, backup retention, and compute-credit summary.
- [Supabase compute usage and pricing](https://supabase.com/docs/guides/platform/manage-your-usage/compute)
  — Micro compute and compute-credit examples.
- [Supabase Edge Function pricing](https://supabase.com/docs/guides/functions/pricing)
  — 500,000 Free and 2 million Pro invocations, then $2/million.
- [Supabase cost controls](https://supabase.com/docs/guides/platform/cost-control)
  — spend-cap coverage and exclusions.
- [Supabase database backups](https://supabase.com/docs/guides/platform/backups)
  — daily backup retention and PITR behavior.
- [Supabase custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) — why
  the built-in sender is unsuitable for production.
- [Cloudflare Pages pricing](https://developers.cloudflare.com/pages/functions/pricing/)
  — free and unlimited static asset requests.
- [Cloudflare Pages limits](https://developers.cloudflare.com/pages/platform/limits/)
  — build and custom-domain allowances.
- [Cloudflare Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
  — optional $5 Workers Paid minimum and included dynamic usage.
- [Cloudflare Turnstile plans](https://developers.cloudflare.com/turnstile/plans/)
  — free plan, unlimited challenges, and widget allowance.
- [Cloudflare Registrar](https://developers.cloudflare.com/registrar/) — domains
  sold and renewed at registry/ICANN cost without markup.
- [Stripe Payments pricing](https://stripe.com/pricing) — standard US domestic,
  international-card, and currency-conversion fees.
- [Stripe Billing pricing](https://stripe.com/billing/pricing) — 0.7%
  pay-as-you-go Billing fee.
- [Resend pricing](https://resend.com/pricing) — current Free and Pro email
  allowances.
