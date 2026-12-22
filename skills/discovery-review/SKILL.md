---
name: discovery-review
description: How to run a [Discovery] / service-review task for the user (another team's service, usually Ellora, checked against every Checkout 1.0 use case in core-api) and build its artifact page, action items and Jira comment draft. Load at the start of any discovery, "service review", "scope of integrating X in core-api" or gap-analysis task. For PR reviews use the pages skill (› Reviews).
---

# discovery-review

Tasks like CHECKOUT-30778 (Taxation service review) and CHECKOUT-30774 (Discount service integration). The question
is always: can this service replace what core-api does today, what's missing, and how core would call it. It is a
review of the service only: the integration has its own task later ("this is just a service review, we will have the
integration task"). Display rules, rendering and look: the pages skill (~/.claude/skills/pages › Common, Reviews › Rules).

## Method
1. **Ticket and template**: read the ticket, then its sibling discovery tasks in the same epic. A closed one is the
   template: its page, `action-items.md` and the comment posted on it.
2. **Core today**: inventory every use case in core-api `releases/stable` (a tracer agent): the entry route, the
   config row/column it reads, the file:line, what goes to Shopify or a third party at apply and order time.
3. **The service**: read its code on `releases/stable`, not its README or docs (docs and code differed in 11 places
   in discount-service). Capture routes, the request/response DTOs, auth, what it enforces vs only returns, unmerged PRs.
4. **Size every row on prod** (read-only): merchants with live config using it, and share of orders. Map numeric ids
   via the merchant service (checkout-dev › Testing), parse only id fields; a raw response can carry access tokens.
5. **Who calls it**: steps moved to domain-aggregator call it from DA; everything else from core directly. Check what
   DA does today for Checkout 1.0 before assuming.
6. **Verdict per use case**: Supported / Partly / No, plus what is needed. Things that stay in core or other services
   (payment offers, loyalty…) get one line, not rows.
7. **Self-check**: each Yes/No claim backed by the service's code; each "not enforced" checked by grepping its reads.

## Page
Build it per pages › Discovery pages (~/.claude/skills/pages): artifact via publish_files, then report_page.

## After the page
- Go through the gaps with the user one at a time; only real judgement calls (e.g. which side owns which data). Drop
  points that are the service team's internal bugs or not checkout's concern.
- Write `action-items.md` in the task folder: numbered asks with owner and date, then "For the core integration task
  (not service asks)".
- Draft the Jira comment, don't post (the user posts): "Analysis: <verdict>. <who calls from where>. A few points:" then
  the numbered action items, one or two lines each, then cc of the service lead and reporter if 30778 did.
