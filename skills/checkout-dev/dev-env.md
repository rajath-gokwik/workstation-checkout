# Dev environments, deploys and end-to-end testing

Learned on CHECKOUT-30449 (Shopify expiring tokens, 25–30 Nov 2026). Pointers only — never put secret values here.

## Feature deploys (colour envs)

- Comment `/deploy red` (or another colour) on the PR. The `gkwkdevops` bot runs Jenkins `feature-deploy`
  (`jenkins.gokwik.co/job/<Checkout|Ellora>/job/feature-deploy/job/<svc>`) and replies "Deploying…", then
  "Deployed" or "Failed" (4–7 min). Each comment asks the user for one keypress.
- URL `https://dev-<svc>-red.dev.gokwik.io`; svc = `merchant-srv`, `platform-resolver`, `core-api`.
- TTL 48 h: after that the host 404s; redeploy before testing. Every `/deploy <colour>` resets the TTL to 48 h, so
  follow each one with `/deploy /extend <colour> 500h` (bot extends 168 h) while others test on it (green expired mid-
  testing, 13 Dec; MCP calls failed with "fetch failed").
- red platform-resolver is an Argo canary — give it a few minutes after "Deployed".
- All colours share the dev DB and dev Redis with the regular dev env.
- Watching for the bot: filter its comments by `created_at` after your `/deploy` comment — older "Deployed"
  replies on the same PR otherwise look like success.
- **Shared dev**: before redeploying over someone's branch, merge theirs with ours and tell them; when QA reports a dev
  failure, first check #checkout-deployment / #kwikcart-deployment for an overwrite. Per repo, one `dev_deploy` branch =
  latest `releases/stable` + whatever is on dev now + their commits; overwrite a stale `dev_deploy` (force-push), build it,
  then `/deploy dev` on the open PR whose head is `dev_deploy` (or a new do-not-merge PR), and tell #checkout-internal
  (@here, short: "testing <feature> on dev, pls deploy via dev_deploy"). A branch with its own PR into `dev_deploy` goes
  in by `git merge --squash`, or pushing closes that PR as merged (pdp #898).

## Vault (config per colour)

- UI `https://vault.gokwik.co` (Keycloak SSO — the user signs in). Mount `credentials`:
  `credentials/{dev,qa}/<svc>/{default,red,blue,green}`; a colour's keys override `default`.
- Signing in from Claude in Chrome: Vault's SSO opens a popup the extension can't reach. Click "Sign in with OIDC
  Provider", then in a second tab log in to ArgoCD (`https://argo-central-dev.gokwik.co`, dev/qa/uat → Log in via Keycloak →
  Google); the Vault popup then completes by itself. Needs the user's OK for the SSO clicks in that session (their "sign in and
  …" counts); never type or submit a password (22 Dec).
- Adding one key in the UI: Create new version → JSON toggle → insert the key with a script that returns only counts, save
  only if 0 existing keys changed and 1 was added; never screenshot the JSON view. Then restart the Rollout.
- Service URLs in QA are in-cluster: `http://<svc>.qa.svc.cluster.local:3000` (22 Dec).
- After an env fix, prove the new path ran (its log line on a new pod), not just that the API answers: on 22 Dec the curl
  passed because the merchant had stopped using domain-aggregator, not because of the new URL.
- Services load Vault into env only at pod start (`/vault/secrets/.env`). A Jenkins NonProd rebuild of the same
  image tag gives ArgoCD no diff, so pods keep the old values: restart the Rollout in ArgoCD (the app's Rollout node →
  ⋮ → Restart, not Sync; or `kubectl argo rollouts restart`) and promote it fully (2 Dec, bulk-discount-consumers
  `KAFKA_GROUP_ID`). Prod rollouts are gradual (core-api ~50 min).
- Kafka consumers on the shared dev MSK need a distinct `KAFKA_GROUP_ID` per env (dev/qa/uat), or they steal
  each other's partitions. A new group starts at the earliest retained offset, so expect old messages to replay.
- Usually only URLs are overridden per colour; e.g. platform-resolver's `GK_APP_KEYS` lives in `default`.
- Reading a value: use the row's Copy button, then `pbpaste` into a chmod-600 file and clear the clipboard —
  the value never enters chat. Delete the file when done.
- platform-resolver `GK_APP_KEYS` = JSON `{key: {caller, operations, piiRead}}`; in dev only core-api's key has `"*"`.
- Vault GUI JSON per service: pasting it over the secret's JSON deletes every other key; the GUI has no upsert (append
  before the final `}`, then check Version diff). `vault kv patch` is the upsert. Say so when handing JSON over.
- Vault env batches done by someone else (Abhishek / pk edit + restart, CHECKOUT-30699): copy his earlier batch messages
  in that DM (read them first): one English intro line ("pls do these 2 now. ..."), then per service its name and a code
  block of `KEY=value` lines. No patch commands or rollback lines unless asked.
- A service is verified when the old host gets zero calls and the cluster address shows the same error mix (4xx by status)
  as the old host had before the switch. Re-check a day later before marking the ticket done.

## Worktrees, pushes and local tests

- A new worktree has no node_modules, so husky hooks fail ("npx canceled ... lint-staged"): symlink
  `ln -s ../api.getkwik.co/node_modules ../.wt-<name>/node_modules` right after `git worktree add`.
  checkout-addons-service's main clone has none; link `../addons-199-stable/node_modules` (has ts-jest). gokwik.pdp
  needs `npm ci` in the worktree (a symlink breaks its path aliases). For `npm test -- <path>` and
  svelte-check alone the symlink worked (17 Dec, 31034). shipping-service's main clone lacks ts-jest: `npm ci
  --ignore-scripts` in its worktree (18 Dec, 28710).
- gokwik.pdp worktrees have no `.husky/_` and skip pre-commit silently: run `npx svelte-check --threshold error` (and
  eslint/prettier on changed files) before each commit. Tests: `npm test -- <path>` (`test/vitest.config.mts`; bare
  `npx vitest run` fails on path aliases).
- platform-resolver's pre-push (unit + integration + coverage; `colima start` first) times out at 10 workers: run
  `JEST_ALL_PROJECTS=1 npx jest --coverage --maxWorkers=2`, and only if fully green push `--no-verify`
  (ask before the first time) and watch Jenkins.
- `git push` over SSH can time out ("server github.com not responding"). Push over HTTPS:
  `git -c credential.helper='!gh auth git-credential' push -u https://github.com/GoKwik/<repo>.git <branch>` (2 Dec).
- core-api integration tests (testcontainers): the symlinked node_modules lacks `testcontainers`, so `npm ci` in the
  worktree; with colima set `DOCKER_HOST=unix://$HOME/.colima/default/docker.sock
  TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock TESTCONTAINERS_HOST_OVERRIDE=127.0.0.1`.
- To show a local diff before pushing: `git diff | npx -y diff2html-cli -i stdin -s side -F <scratchpad>/x.html`, serve it
  with `python3 -m http.server --bind 127.0.0.1` (the Chrome tool refuses file://) and open that tab.
- Merge conflicts, after resolving only the hunks (`--theirs` dropped the branch's other edits, 2 Dec): check `git diff
  <branch-tip> -- <file>` shows just the intended lines. Both sides appending test blocks at the same spot: no text union
  (git splits the shared closing `});` and nests one block in the other); keep stable's side, re-append the branch's blocks,
  then check `git diff --numstat origin/releases/stable` per file equals the branch's own delta (15 Dec, #1301).
  Retargeting a PR to another base (e.g. `develop`): merge that base, not stable, then compare the delta with it. The
  merge commit's lint-staged prettier can reformat lines from the merged side (whitespace only); say so (18 Dec, #168).
- Back-merge main → releases/stable after a hotfix: resolve to stable's side, then check `git diff origin/releases/stable
  HEAD` (empty = history only). Without it the next stable → main release PR conflicts in the same files (#1602).

## Reaching dev services and data

- Dev Redis (core-api caches): `redis-cli -h gkwk-dev-main-redis.lpufsx.ng.0001.aps1.cache.amazonaws.com` (no auth on VPN).
- merchant service on a colour: `curl` with `Gk-App-Id: gokwik` (dev app id) and a `Gk-Request-Id`.
- Regular dev core-api: `https://dev-core-api.dev.gokwik.io`.
- Logs: claude.ai SigNoz `search_logs` with `k8s.pod.name contains <svc>-red`. **Not in SigNoz in any env**: merchant
  service and prod crons (except the checkout-core-scripts task: › One-off prod scripts). platform-resolver prod:
  `k8s.namespace.name = 'prod'` + pod name.
- npm behind the corporate proxy: `--cafile ~/oncall-console/data/ca.pem` and `NODE_EXTRA_CA_CERTS` with the same file.

## Test store and Shopify apps

- Test store: `dev-gokwik.myshopify.com` (merchant `1o0jov7jskptrcc74`). Never test on another merchant's row — a
  "dev" merchant can point at a live store (26 Nov a dev test rotated a live store's credentials).
- Storefront is password-protected: the user clicks Enter. Product page has a "GoKwik canary environment" select
  (Default/Blue/Red/Green) that routes checkout to that colour; it resets on reload unless already stored.
- A COD order needs no payment details; check it landed via Admin API `orders.json` with the row's token.
- Switching the store's checkout app: back up the row first (owner-only file), then point `app_id`/`app_secret` at the
  other app via `PUT /v3/merchants/<id>`, clear core-api's `merchant_info_*`/`merchant_data_*` keys, restore at the end.
- Dev Dashboard org `129006046` also holds GoKwik's live public apps — touch only the test apps.
- Client id/secret: Settings → Copy buttons → `pbpaste` into a chmod-600 file. Revealing the secret may ask for a
  6-digit code sent to the user's phone — they enter it.
- New apps: protected customer data must be enabled (Settings → Protected customer data → Development access) or
  orders/customers calls return 403 and checkout falls back to "High demand…". Regular dev core-api requests
  subscription-contract/customer-location scopes a new app isn't approved for (red has a scopes override).
- To get a token outside core-api: add `http://localhost:3456/callback` as a redirect, run a tiny local listener
  that writes the callback query to a chmod-600 file, have the user approve the install, exchange the code yourself.

## Prod checks (read-only)

- No `aws` CLI: use Claude in Chrome on the signed-in console, region ap-south-1. Cron schedules:
  `/ecs/v2/clusters/<cluster>/scheduled-tasks` (most in `gkwk-prod-ncde-ecs-cluster`, 2+ pages). Look, never change.
- shipping-service's Mongo (carrier configs, `edd_display_config`) is in neither kwik-db nor Workstation's data
  sources: "how many merchants use setting X" can't be sized there; say so (18 Dec, 28710).
- Is a job live? Pair the schedule state with prod DB evidence (rows processed recently).
- "Reachable from the internet" is decided at the gateway: check the prod APISIX export (Shivam shared
  `apisix_configs.json` in the security Slack group DM, 30 Nov). Only host `api.gokwik.co` reaches core-api;
  `/v1/internal/*`, `/v2/internal/*` return a mocked 404 there; everything else falls to an unauthenticated `/*`
  catch-all (rate limit + UA/IP blacklist only).
- Merchant bulk lookup: `POST https://prod-merchant-srv-v4.gokwik.io/v3/merchants/bulk/fetch` with headers
  `gk-request-id` (uuid) + `gk-app-id`, body `{"field":"m_id"|"id"|"website","values":[≤100]}` → `data.merchants[]`;
  keep only the fields you need (the response carries creds). KwikScout's `merchant-lookup` is one-at-a-time and
  rate-limited. For a Google Sheet: copy the column out (name box → range → ⌘C → `pbpaste`), `pbcopy` the result, paste
  at the first cell, read back via the sheet's `gviz/tq?tqx=out:csv`.
- platform-resolver consumers: core-api (`connections/create-access-token`), merchant_service
  (`connections/refresh-access-token`) and checkout-aux (`/v1/discounts/{get,create,update,set-status,delete}`; maps
  errors by code only).
- After a prod release of guards: compare each guard's refusal message in `core-api-prod` logs over clean windows (before
  the Prod Deploy *started*, after it *finished*), then trace new refusals per cart. Report which specific flows fail
  every time, not volume tables ("dont talk about metrics"). A refusal of exactly the attack shape (cart customer ≠
  address owner without OTP) is the guard working: don't offer to weaken it; UX fixes belong in the frontend. Low-volume
  side effects get ignored, not hotfixed.
- core-api COD order paths: `createCODShopifyOrder` runs only for COD orders not paid by Gyftr/Qwikcilver
  (`createOrder.js:1400`); those go through capture-payment confirmation (L1793). PPCOD arrives as `upi`, so
  `is_ppcod` is always false in COD-only code. Check which path a change lands on before calling it covered (#1680).
- SKIP_GK_LINE_KEY sizing: recent `line_items` by id window, rows without `additional->>'line_key'` = skip-list merchants
  (~40% on 11 Dec, mostly two MIDs).

- Payment-start failures in SigNoz (`service.name = 'core-api-prod'`, group by `message`, count_distinct `contextId`): first
  try = `methodName = 'createOrder'` + `additionalInfo.error_type = 'PaymentsError'`; retries go through
  `/order/create/back`, logged as `fileName = 'orderBackButtonUpdate.js'` with `methodName` "null", so
  `methodName = 'updateOrders'` finds nothing. Count both: the biggest failure showed only on the retry side (22 Dec).

## Ellora (core-api `ms-interfacing/ellora*Service`)

- Order mapping (`elloraOrderService`, 9 Dec, #1646): `price_breakup` on Ellora is derived on read from order fields
  (discounts, other_charges, shipping_details, tax_details, line-item metadata), never saved as metadata copies
  ("without saving anything extra"). The order service stores undeclared fields in the model's `Extra` (`json:"-"`) but
  builds responses by JSON-encoding `models.Order`, so such a field is returned only once it is declared in both
  `models.Order` and `OrderDataDTO`.
- Widening an Ellora reads env (e.g. `..._READS=all`, 9 Dec): `all` also sends every read *without* a merchant id to
  Ellora, so list those call sites and trace each one against a real-data field diff before rollout. Autoscaled pods
  pick up the new env early. Verify after: per-message error logs on new vs old pods, plus money signals in lakehouse
  `payments_transactions` (`bank_status='payment_successful'`; confirmed / pending / auto-refund counts vs the same
  window a day earlier). Pending-but-paid rows are settled by Payments' 00:00 UTC recon. Ellora cart search (read-only):
  `POST https://prod-cart-v4.gokwik.io/v3/carts/search`, same headers as orders.
- What Ellora holds for an order: always call its get-order API, `GET https://prod-order-v4.gokwik.io/v3/orders/<core
  order id>` (read-only, no VPN trick or DB access needed), and compare with the Postgres row; never report it as
  unreadable or infer it from code (16 Dec). Print only non-PII fields.
- Comparing Ellora with Postgres (17 Dec): compare line items too, not only status/total/moid. `line_items[].metadata.old_id`
  is the Postgres row id; a line without it was never merged, and its `price` is in paise. Other differences that are not
  bugs: PPCOD `total` is the full total (`payable_on_delivery` = the COD part), `order_source=external` statuses are
  capitalised, `gkp_rto` orders are not in Ellora, the field is spelled `fullfilled`.
- Failed Ellora writes (503, 500 ms timeout) are logged, not retried: list them from `core-api-prod` error logs
  (`elloraOrderService`, `updateOrder` / `applyLineItemChangesToOrder` / `createOrder`) and compare each order by id.
- "Started before the flag, so not caused by it" needs proof the flag was off then; check the code path first (17 Dec).
- Nector debit proof: non-blank `gokwik_nector_creditwallettransaction_id` in the `createShopifyOrder: callShop` log body.
- Checking a mapping on real prod documents: Ellora orders `POST https://prod-order-v4.gokwik.io/v3/orders/search` with
  headers `gk-source: core`, `gk-merchant-id: NA`, a fresh `gk-request-id`, body
  `{"filters":[{"key":"request_id","operator":"=","value":…}],"limit":1}` (read-only). Save responses chmod 600 in the
  scratchpad, run the real transform via a temporary copy of the test file (its harness), compare with the order's
  Postgres row, print only pricing fields, delete the files and the temp test.
- Ellora release page (Confluence): PR link in the component row; env as a code block `KEY=value`, secrets as
  `KEY=<will be shared>`; DB change = the DDL in a code block. Never put key values on the page.
- Editing a Confluence page (e.g. the DE mapping doc 2320171015, 22 Dec): the Atlassian MCP's update needs the whole
  88 KB body sent back, which doesn't fit. Instead, in their logged-in Chrome tab, `fetch('/wiki/api/v2/pages/<id>?body-format=storage')`,
  replace each changed cell inside its `<tr ac:local-id=…>` row (assert each old text occurs once), then `PUT` the same
  endpoint with `version.number + 1` and a change note; re-read the rendered rows to confirm, close the tab.
- Ellora `refunds[]` from core carry only `type` + `initiated_at` (no refund id), and order service
  `POST /v3/orders/fetch` calls Payments' refund verify per entry, so it 500s on any auto-refunded order until
  order_service PR #130 (EL-13893) merges (18 Dec).
- Ellora UI calls shipping-service directly and its Joi pipe rejects unknown keys: a new field the UI always sends
  needs shipping-service deployed first; say the order in the review (CHECKOUT-30524).

## One-off prod scripts (9 Dec, PAYM-26135)

- A script in GoKwik/checkoutscripts with its own `.<Name>.Dockerfile`, built by prod Jenkins
  `gkwk-deployments/gkwk-automations/upload-image-crons` (pick branch + Dockerfile; login needed), run as ECS task
  `gkwk-prod-checkout-core-scripts` (cluster `gkwk-prod-ncde-ecs-cluster`) via Run task or the one-shot cron on
  EventBridge rule `gkwk-prod-ncde-checkout-core-scripts-event-rule`. Its env is the single file
  `s3://gkwk-prod-cicd/dot-env/prod-services/gkwk-prod-checkout-core-scripts-cron/.env`, rewritten per script with the
  old one kept as `.env_<date>`. Dev AWS has no route to prod's internal hosts (10.10.x). A PR there is a draft
  "do not merge", only so the branch can be built.
- Logs: no CloudWatch; stdout reaches SigNoz via firelens (`container_name = 'gkwk-prod-ncde-checkout-core-scripts'`).
  Progress = its own log lines; the target service's traces only confirm status/latency (other callers share the endpoint).
- On their VPN, npm inside Docker fails with SELF_SIGNED_CERT_IN_CHAIN: build from a temp Dockerfile copy with
  `npm config set strict-ssl false`, never change the branch's Dockerfile for it.
- Before the full run: send ~100 real items yourself and check the response/traces, then start the job after them.
- Build the Docker image locally and run the container end to end (local Postgres + mock) before calling it tested.
- Long HTTP loops on node:18 images: keep-alive is off by default (one TLS handshake per call), so use an axios client
  with keep-alive agents. Put a statement_timeout on DB queries.

## UAT (= sandbox) — learned 30 Nov on the security PRs

- UAT runs `releases/stable`. core-api is `https://sandbox.gokwik.co`; logs in SigNoz as `service.name = core-api-uat`
  (namespace `uat`), not `gokwik-core-api-eks-sandbox`. Filter on `contextId` = the cart's request_id.
- Store `sandbox-gokwik.myshopify.com` (mid `eey3k3mkrg55tcs`; has a storefront password since Dec: ask the user to enter it), checkout iframe
  `sandbox.pdp.gokwik.co`, dashboard `sandbox-mdashboard.dev.gokwik.in` (lists other testers' orders + request_ids).
- The user's browser is usually logged in. The checkout iframe's requests aren't visible to the browser tool, so replay
  calls from the storefront page with `fetch` to sandbox.gokwik.co using the `SANDBOXELRTOKEN` localStorage value as
  `x-gokwik-token`. Never print the token or customer data; return only status/message.
- Body gotchas: `/v1/user/merchant/discount-shipping` needs `intent: 'shipping'` and `cart_id` (else "Cart not found in
  context" and a fake 200); `/v1/giftCard/apply` needs `cart_id`. Another customer's cart_id/aid: core-api-uat
  `addShipping` logs for the merchant (`additionalInfo.body.aid`, `resData.cart_id`). Always pair an attack with an
  own-data control and confirm the refusal's log line points at the new guard.
- Thank-you page domain on UAT has a bad TLS cert (Privacy error) — not ours.
- QA's PPCOD/KwikFlow store is `sandbox-auto-gokwik.myshopify.com` (mid `19g6jll23cfiz`, browser already logged in). Its
  config is in console Redis "Core Redis" (sandbox) as `merchant_config_<mid>` (JSON, has creds: read fields only). The
  console splits on whitespace, so read fields with `EVAL return(loadstring("local\32r=cjson.decode(redis.call('GET',KEYS[1]))\nreturn\32cjson.encode({rto=r.rto_enabled})")()) 1 merchant_config_<mid>`.
- KwikFlow ran on a /methods call iff core-api-uat logs `KWIK AI interventions` (rto-utils.js) for that contextId; it
  only runs with `merchant_config.rto_enabled` true (methods.js:332). KwikFlow PPCOD ignores `payment_methods`/tags.
  Config changes: `Payment Config updated` (core-api) and rto-dashboard-uat `updateRule` logs (9 Dec, CHECKOUT-30556).

## Prod hotfix release (Jenkins flow since 16 Nov, #superbuilders)

- Not git tags. Push `hotfix/*` → Jenkins builds image `<branch>-<sha>`; PR hotfix → `main` (SDE4/EM approval); Prod
  Deploy (`jenkins.gokwik.co/job/Checkout/job/prod-deploy/job/core-api`) → pick HOTFIX build #N. Its Main Code Check
  blocks an image that isn't exactly `main`, so deploy the build of the hotfix head that merged. If other PRs merged
  into `main` after that build (#1741 predated #1737/#1739), don't rebase the old branch: cut a new hotfix PR from latest
  `main` and deploy its build (#1742, 18 Dec). Then PR `main` → `releases/stable`. Every merge into the hotfix branch is
  a new build.
- When stable has extra changes: `fix/<x>` and `hotfix/<x>` both new from `main`, cherry-pick only the stable commits
  needed, PR fix → hotfix. Resolve conflicts for `main`, then compare added lines vs stable per file.
- Hotfix of an already-merged PR onto `main` (merchant_service, platform-resolver): branch from `origin/main`,
  `git diff <merge>^1 <merge> | git apply --3way --index`, compare the file list with the original PR, build + test
  (worktree `node_modules`, resolver's pre-push: › Worktrees).
- "Give me PR #N against releases/stable": if `git rev-list origin/releases/stable..origin/<head>` is only the PR's own
  commits, retarget it (`gh pr edit N --base releases/stable`); don't open a cherry-pick duplicate (pdp #830/#854).
- "Give releases stable to main PR": check none is open (`gh pr list --base main --head releases/stable`), confirm it
  merges cleanly (`git merge-tree --write-tree origin/main origin/releases/stable`), open it listing the included PRs.
- Is it in pdp prod? Grep the live bundle (`pdp.gokwik.co/v5/build/checkout.js`), not the branch.

## Jenkins standardPipeline builds (3 Dec)

- Per-app config lives in `GoKwik/gokwik_jenkins` `services/<app>.yaml` (lang, Node `version`, envs); it picks the build
  image (`node:<version>-alpine`) and blocks on failing unit tests. Read the failure in `.../job/<app>/lastBuild/consoleText`.
- merchant-integration-ui (`gokwik.merchant.integration`) is set to Node 14 but uses vitest 4 (needs Node ≥20):
  tests die with `SyntaxError: Unexpected token '??='`. Fix is `version: 20` in that yaml (DevOps repo), not the tests.
- gokwik.pdp `ci/lint` fails on every PR (broken ESLint flat config, `env` key; still so 17 Dec) and stops the pipeline
  before tests/semgrep/trivy: say so and run the touched tests + svelte-check locally (#871). Same for gk-thank-you-page
  (21 Dec), shipping-service and ellora (ellora has no eslint config): `npm ci` with the Netskope CA bundle, run jest (11 Dec).

## Dev end-to-end testing: upsell / SLOB (CHECKOUT-30702, 9 Dec)

- Dev dashboard `https://dev-mdashboard.dev.gokwik.in` (they log in with Google); switch merchant by m_id. Its "Upsell on
  Checkout" Save rewrites the whole add-ons upsell rule list (re-creates the rules it shows under new ids, drops rules
  made via the add-ons API). Change dashboard settings (e.g. "Cap Quantity" = `cart_upsell.item_count`) first, then
  create API test rules; restore in reverse.
- Dev gets overwritten mid-test: any push to pdp `develop` auto-deploys dev (bot comments on PR #740), and teammates
  `/deploy dev` their own branches. Before and during a test, check bot "Deploying" comments since your deploy in every
  repo (`gh api repos/GoKwik/<repo>/issues/comments?since=...`) and that the live bundle has your code
  (`curl --compressed https://dev.pdp.gokwik.co/build/checkout.js | grep <new string>`).
- Dev core-api logs aren't in SigNoz and the iframe's calls aren't visible (› UAT): verify by calling add-ons directly
  (`/slob/eligibility`, `/upsell/rules/resolve`) and by what the checkout shows.
- Reopening checkout starts a new GoKwik cart from the Shopify cart, so upsell lines are gone; test each flow in one
  session. Add-ons never offers a product already in the cart (`upsell.service.ts:111`).
- SLOB mocks: add-ons' SSRF guard refuses private hosts and every dev host is private (10.4.x), so no mock endpoints
  on dev. Use `https://httpbin.org/base64/<urlsafe b64>`: the request expression builds the merchant's reply per
  pincode and the merchant's real response expression runs unchanged. Request timeout ≤ 1000 ms; provider ≤ 64 chars.
- Add-ons rules API on dev (`/upsell/rules/resolve`) needs header `x-product: checkout1_0`; with `checkout` it returns
  no rules. SLOB config `context` takes only string/number/boolean values. GET `/slob/config` before testing and compare
  after restoring (16 Dec).
- Prod SLOB e2e on `gokwikproduction` (they allow dashboard changes there, 9 Dec): dashboard → Integrations → SLOB
  eligibility API → Raw JSON holds the httpbin pincode mock ("Pincode mock (CHECKOUT-30702)"); edit the pincodes via
  the textarea's native value setter + `input` event, Save, then use the Upsell switch to turn it on/off. Turn the
  switch OFF after, since it affects other testers' COD orders. Logs: `core-api-prod`, merchantId `12wyqc2guqmkrw6406j`, message
  "Cart upsell: SLOB ineligible lines removed" (reduced/removed counts).
- Prod SLOB setup for a merchant (HUFT, 17–18 Dec): the SLOB PUT/test 404s "Merchant config not found" until the
  merchant has an add-ons `merchant_config` row; Order Confirmation Page on → Save → off → Save creates it, then reload
  the SLOB page (Save stays disabled until it reloads). "Upsell not showing": an add-ons merchant
  (`UPSELL_ADDONS_MERCHANT_IDS`) reads add-ons `upsell_rules`, not core `cart_upsell`; core-api-prod log
  `SLOB eligibility` with `sent: 0, outcome: empty` = no rule candidates, so check the rule's `created_at` against the test time.
- 9 Dec: COD order placement on dev hung and fell back to Shopify checkout even with no upsell lines (env, not ours).

## Prod/UAT config and reach (CHECKOUT-30449 release, 30 Nov)

- Vault prod: `credentials/prod/<svc>/default` (merchant-srv, platform-resolver, core-api, checkout-aux). Copy buttons on
  prod often leave the clipboard empty. To check a value without printing it: JSON toggle on, in-page JS that returns
  only key names / caller names / true-false comparisons, JSON toggle off again. With JSON on, the values are in
  `document.body.innerText` (no CodeMirror object); a direct `/v1/credentials/data/...` fetch from the page gets 403.
  Key names alone (JSON off) are in innerText too, which is enough for "is it set". Plain URLs: eye icon, then hide.
- Reachable from the Mac on VPN: prod MS `https://prod-merchant-srv-v4.gokwik.io`; prod platform-resolver
  `https://platform-resolver.gokwik.co` (internal ingress; in-cluster `http://platform-resolver.prod.svc.cluster.local:3000`);
  prod core-api Redis primary = `REDIS_HOST` in prod/core-api (no auth). So ops scripts can run locally.
- platform-resolver prod autoscaling (gokwik_jenkins `deploy/apps/kwikstore/platform-resolver/values-prod.yaml`): 5–10 pods,
  75% CPU or 75% memory of the 256 MiB request, measured per pod with the networking proxy included. Memory sits at
  115–135% of the request and doesn't fall as pods are added, so pods stay pinned at 10 (since 18 Dec) while CPU is ~12%.
  Load = ~1 token renewal per merchant per hour (size-independent; ~5.7k/h on 21 Dec), so it grows with migrations, not sales.
- UAT: `uat-merchant-srv.dev.gokwik.io`, `uat-platform-resolver.dev.gokwik.io`; UAT core-api Redis = dev main Redis.
  UAT MS Postgres `merchant_srv_sandbox`, creds `MERCHANT_SRV_DB_*` in `uat/merchant-srv/default` (read checks with
  `PGOPTIONS='-c default_transaction_read_only=on'`).
- merchant_service migrations are manual (no tracking table). Before deploying MS, check the new columns in
  `information_schema.columns`: UAT got the code without `013`, the first token write 500'd and the sandbox store's
  token was lost until 013 ran and the migration was re-run (30 Nov).
- `gokwikproduction` (dashboard `gokwikproduction2`, core merchant 90): payment methods follow the shipping method —
  "Standard Shipping For COD" = COD only, "Express Shipping For UPI" = prepaid. PPCOD test product: Amsterdam Stripe
  Sock[PPCOD TAG], SKU 30574, KwikFlow "ppcod". Partial COD shows only with the flow on AND Kwik Payment → Settings →
  Payment Configs → COD/Partial COD → Partial COD → Enable PPCOD on (both off by default; Enable RTO API not needed) (9 Dec).
- GoKwik test stores on prod with a shopify/checkout row: `gokwikproduction` (dev store, admin-created `shpat_`; the user's
  own staff account (set up per person) there has no permission), `teststore23-wx8lypym` and `onbaording-merchant-test-prod` (empty checkout
  rows), `eventengine2`. Under-integration test merchant from Nishant Arya: Dr Dog `19nqrfxegtse` (`vng1uk-da`, `shpca_`,
  no collaborator access yet).
- Slack connector drops with the claude.ai login: read DMs in Slack web via Chrome (Cmd+K), ask them to `/login`.
- Picking a token-migration batch (10 Dec): low-order merchants from Data source "Health ClickHouse" (prod)
  `stream.daily_merchant_orders` (merchant_id = m_id, product/platform, daily_orders); token TYPE per merchant from prod MS
  `GET /v3/merchants?m_id=&platform=shopify` with `Gk-App-Id: token-migration-script` (print prefix shpca/shpat only, never
  values; skip Appflow slots). Store access = GoKwik partner org's collaborator list, dev.shopify.com/dashboard/130401800/stores
  (fetch `?page=N` with header `Turbo-Frame: stores-table` from that tab; lists primary domains only) → match by name, confirm
  with the storefront's `Shopify.shop = "<handle>.myshopify.com"`. The user's own Shopify login (set up per person) opens only sandbox.gokwik.
- Counting expiring-token merchants: lakehouse `merchants_svc_merchant_platform_level_details` allows only 7-day `created_at`
  windows and migrated rows keep their old created_at, so sweep week by week (`access_token_expires_at IS NOT NULL`).
- After a migration batch: renewals start ~1 h after the swap, so check them then. One Shopify "Invalid API key" within
  seconds of a swap is a request still using the old token (expected); errors that keep coming are real. A token lost right
  after the merchant uninstalls an app (KwikPass, 18 Dec) is caused by the uninstall, not the migration.
- The migration script purges only `merchant_info_*_checkout` + `merchant_data_*`; core-api also caches `_kwik_checkout`,
  `_kwik_cart`, `_kwikpass`, `_kwik_engage` keys (prod has them). Harmless while other product rows use their own `shpat_`
  tokens (true for every OAuth merchant sampled 10 Dec); check before migrating one that shares the checkout token.
- Token-migration runs (19–21 Dec): migrate a group (e.g. Appflow) only once its flow was tested live on a comparable
  merchant (GIRORGANIC for Appflow). Before each group, rescan the not-yet-migrated merchants (the list is an 11 Dec
  snapshot that missed empty or junk app-flow entries); smallest order volume first. Back up the current tokens, check
  the first 10 at Shopify, then go in groups of 10 ~15 s apart and stop the whole run on the first failure (to speed up,
  shorten gaps, never drop checks). core-api's cache is cleared only after a clean run, so after a timeout clear it
  yourself. Held for a separate run: merchants over 2,000 orders/day, custom-app-token Appflow slots, and mixed
  shpca+shpat merchants until the resolver fix ships. Keep the VPN on; start the run as a tracked task of the session
  (Workstation's machine cleanup killed a detached run twice as an orphan).
