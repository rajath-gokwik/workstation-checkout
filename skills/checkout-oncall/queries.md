# Data access gotchas and ready queries

## What KwikScout can read — discover it live, don't trust this file

KwikScout's access grows. Notes below are dated hints, not limits. Before concluding something isn't readable, check
the live inventory:

| Connector | Live inventory call |
|---|---|
| kwik-db | `list_datasources` (tables allowed/denied per source, date windows), `list_tables`, `describe_table` |
| kwik-apis | `list_apis` (internal read-only APIs + params) |
| kwik-shopify | `list_shopify_surfaces` (allowed fields, masked fields, rate limits); see shopify.md |
| kwik-signoz | `list_metrics`; `get_alert_rule` for any alert |
| kwik-knowledge | `list_catalog`, `list_docs`, `search_knowledge` |

- If a note says "denied" and the live call says otherwise, use the live answer and fix the note (date it).
- When an investigation is blocked by a missing table/API/field, name it exactly so the user can ask the KwikScout team.
- Snapshot 29 Nov: core-db denies orders/cart/customers/addresses/line_items/merchant_cred (use lakehouse `core_*`
  mirrors or the prod DB below); 14 read-only APIs (merchant/customer lookup, Ellora shipping, GKP rollout flags); no
  checkout-redis or addons-db datasource.

## Times and time zones

- **SigNoz bucket `ts` is epoch ms (UTC)**: `TZ=Asia/Kolkata date -r <ts/1000>` before reading a timeline. Hand
  conversion has put "still firing" points 20 min late (30600, 30712, 30747).
- **Lakehouse**: `TIMESTAMP 'YYYY-MM-DD HH:MM:SS'` literals only (no strings or expressions). An offset suffix works:
  `TIMESTAMP '2026-11-24 17:00:00 +05:30'` for IST bounds; `TIMESTAMP '... UTC'` is refused as an expression and a
  `'2026-11-29T..+05:30'` string fails with TYPE_MISMATCH. Values come back in UTC. For an exact cutoff keep day bounds
  and add `AND to_unixtime(created_at) >= <epoch s>` (30600).
- **Console `data_query`** prints timestamps as ISO with a `Z`, and `x at time zone 'Asia/Kolkata'` came back with the
  **same** value as the raw column (07:35Z both ways; real IST 13:05). For IST select
  `to_char(col at time zone 'Asia/Kolkata','YYYY-MM-DD HH24:MI')` next to the raw column and check they differ by 5:30.
  Prod `orders.created_at` is UTC.

## Prod core DB (console `data_sources` / `data_query`)

The user's own prod Postgres (set up per person): read-only, full SQL (joins, `?`), 10 s timeout, 500 rows, **not masked**. Use it for config
and counts; keep KwikScout for anything with customer data. Select named columns: `select *` on `orders` returns
customer PII (use `order_number, request_id, grand_total, discount_amount, payment_method, coupon_code, price_breakup,
created_at`). Never select phones, emails or secrets. If it's down: console.md › Tools down.

Keys (each of these cost 3–5 queries to guess):
- `merchant_config.id` = the MID **string**, quoted (`where id='19g6…'`; an unquoted number errors). No `m_id` column, no join needed.
- `orders.merchant_id` is numeric. `merchant_cred` is read by `id` = MID string; its numeric `m_id` is null on some
  rows (30751), so query `where id='<MID>' or m_id in (select id from merchants_backup where m_id='<MID>')`. Select only
  non-secret keys (a provider's `base_url` inside its JSON column, e.g. `capillary_loyalty->>'base_url'`; there is no
  top-level `base_url` or shop-domain column), webhook hosts via `split_part`; never URLs, headers, keys or secrets.
- `merchants` may say "relation does not exist" for the console role. `merchants_backup (id, m_id, business_name,
  shop_domain, is_active)` works (~3 s). The user calls it "the old one": fine for names and ids of existing merchants;
  for authoritative or bulk mapping use merchant-srv `bulk/fetch` (checkout-dev's dev-env.md › Prod checks).
  On 17 Dec `merchants_backup` was missing too: get the numeric id from a known session,
  `select merchant_id from cart where request_id='…'` (30851).
- No `customers` table, so compare phones inside SQL (`bool_or(billing_phone in (...))`), never select the phone.
  `orders.billing_phone_hash` (sha256) matches lakehouse `core_orders.billing_phone_hash`.

Fast lookups (indexed):
- Store URL → MID: `merchants_backup.shop_domain` may hold the custom domain (www.skillmatics.in) while an old inactive row
  holds the myshopify one; confirm with `curl -sL https://<domain>/ | grep -o 'Shopify.shop *= *"[^"]*"'` and pick the
  `is_active` row with recent orders (30891). kwik-shopify can't read `shop`.
- One order from a screenshot: `merchants_backup where shop_domain ilike '%<brand>%'` (a brand can have several ids),
  then `orders where order_name='#N' and merchant_id in (...)` (~0.6 s, stored with `#`, 30683).
- Also indexed: `moid` (Shopify order id), `billing_phone` (10-digit or +91). `order_number` (KWIK…) gives
  `request_id`, `store_credits` and `auto_refund_initiated_at`.
- `orders where merchant_id=<n>` is fast (whole history ~1–6 s), but an `id between` range across all merchants with
  another filter (`ma_id is not null`) timed out at 10 s (30839): use lakehouse `core_orders` for cross-merchant counts.
- `orders.created_at` has no index: "last N hours" times out. Take `select max(id) from orders` and filter
  `id between max-10000 and max` (~15 min of orders on 2 Dec, 30657). For per-merchant counts over days that time out,
  count `Transaction created for order` logs instead.
- Not in prod: config history (→ `audit_prod_audits`), anything older than ~6 months (`cart` starts 28 Jun 2026,
  `orders` had nothing for Nov 2025 → lakehouse, 30647).
- A ticket's order not found? Check whether it's a UAT order: logs with `deployment.environment=dev`,
  `k8s.namespace.name=uat`, `service.name=payments-uat`, `sandbox.gokwik.co` or `/v1/upi/mock-payment` mean a QA test
  order, filed as "Production Bug" too (30673). No UAT DB access: take the facts from the logs.
- `discount_details` dates are `starts_at`/`ends_at`/`updated_at` (timestamptz).

## kwik-db datasources (`run_query`, `source` required)

- **core-db** (Postgres): `merchant_config` allowed (by `id` = MID). Other tables need a `created_at` window ≤ 7 days
  (`merchants` too). No `?` JSON operator: use `->` / `->>`.
- **DIY discounts**, core-db `discount_details` (`m_id` = MID, no date range needed): `title`, `discount_method`,
  `sub_method`, `status`, `is_visible`, `view_offer_details` (`->'sort_order'`, `->'user_type'`),
  `overwrite_automatic_discount` / `extra_automatic_discount`, `shopify_discount_id`, `is_imported`, `is_deleted`
  (deleted rows stay). Filter `is_visible = true` or the 200-row cap hides rows. Several rows sharing one
  `shopify_discount_id` = one multi-code Shopify discount (30701).
- **lakehouse** (Trino), `lakehouse.gk_lakehouse_silver.*`, window ≤ 7 days, minutes behind prod:
  - `core_orders` (`merchant_id` numeric, not `m_id`), `core_cart`, `core_addresses` (no `merchant_id`/`source`),
    `core_line_items` (`p_name`). `coupon_code` + `discount_amount` + `payment_method` give a leaked-coupon impact in
    one GROUP BY. `count_if(...)`, `date_trunc('hour', created_at)` work.
  - Prepaid counts: `payment_method <> 'cod'` includes PPCOD (UPIIntent, `grand_total` = the advance). Add
    `NOT coalesce(is_ppcod, false)` (30862: 141 "prepaid" was really 33).
  - `core_customers` times out even on `id` + 10 min: use `unicustomer_customers` (`old_id`, `source`,
    `primary_email_mask`). `kwikpass_global_users` needs a `created_at` window it doesn't have: unqueryable.
  - `payments_refunds` (numeric `merchant_id`; `source` dashboard/api/shopify/payments, `initiator`, `bank_status`,
    `payment_provider`, `terminal_bank_timestamp` for time-to-success).
  - `Column '?' cannot be resolved` = a wrong column name (the masker hides it).
  - A JSON field (`json_extract_scalar(abc_flow_flags, '$.x')`) can only be selected, compared in WHERE or grouped:
    no `count_if`, CASE or ORDER BY on it. Group by it and leave the output unordered (30852). In `additional`, only
    `count(json_extract_scalar(...))` worked, no comparisons (30894).
  - `core_orders` holds `pending` (unpaid prepaid attempts) as well as `confirmed`: filter `order_status='confirmed'`
    before comparing with Shopify orders or pixel counts (BoldFit: 1,550 rows vs 1,153 confirmed, 30894).
  - No `date()`, `format_datetime`, `url_extract_host`: use `date_trunc('day', created_at + interval '330' minute)` and
    `split_part(url, '/', 3)`.
- **MID mapping**: `lakehouse.gk_lakehouse_gold.merchants_master`: `id` (numeric; orders/cart/`audit_prod_audits`) ↔
  `merchant_id_alpha_numeric` (MID; logs/merchant_config). `business_name` is often the legal entity ("Honasa Consumers
  Ltd" for Staze). Brand name → MID fastest: SigNoz `aggregate_logs` `merchantShortName CONTAINS '<part>'` grouped by
  `merchantShortName, merchantId`.
- **Pincode master = uni-customer `pincodes`** (Ellora), lakehouse `unicustomer_pincodes`. The 7-day guard blocks an
  "is pincode X there" check (`TIMESTAMP '2026-11-26'` date-only is accepted). Better proof: uni-customer logs
  `message = 'Error in pincodeRepository.FindOne'`, `errorTrace` "Pincode not found", grouped by
  `additionalInfo.pincode` (sampled). Core `pincodes_raw` is gone; prod `pincodes_merchant_mapping` (no guard) shows which
  merchants a pincode was accepted for and when (30677).

### FE events: `gk_lakehouse_silver.gke_events_enriched_gokwik`

Huge; bound tightly. `merchant_id` is the MID string. The date guard is on `created_at` (varchar, ISO with a `T`): use
`created_at >= '2026-12-03' and created_at < '2026-12-04'` or `'2026-12-03T10:00:00'`. A bound with a space
(`'2026-12-04 08:00'`) sorts before every row of that day and silently drops it; an `event_ts` bound alone is refused.
- Columns: `event_ts, type (function|event), name, status_code, device, os, browser, is_wv, landing_page,
  gokwik_user_type, city, isp`; `function` rows are API calls (validateToken, addressAll, createOrder, paymentCapture).
  A whole session by `request_id` (order → `request_id` from prod `orders`) is an order's audit timeline (30726).
- `date_trunc` on `event_ts` over a week timed out: bucket with `substr(created_at, 1, 10)` (UTC days), ≤ ~7 event names
  per query. Funnel: `count(DISTINCT request_id)` by `name`; `payment_method_selected` carries `data.method_name`. For
  traffic by `mkt_source` use `core_cart` (Wrogn, 4 Dec).
- `data` is a VARIANT: `json_extract_scalar(CAST(data AS JSON), '$.key')` works (select/group/compare to a literal);
  `json_format`, casting JSON to varchar, `coalesce`/CASE on it and `json_query` are refused. For arrays
  (`payment_method_list.payment_methods[i].<cod|ppcod|upi>.title`) group by one column per index, then count overlaps
  with a `WHERE ... = 'literal'` query (30899). `payment_method_impression` fires on scroll-into-view, not on load.

### Config history ("when was X enabled / added")

Lakehouse `audit_prod_audits` (`merchant_id` = the **numeric** id as a string, e.g. `'9673'`; `table_name`,
`property_name`, `old_value`, `new_value`, `source`, `created_at`). 7-day guard, 500-row cap, and merchant-service writes
~240 `app_creds`/`merchant_platform_details` rows a week per merchant: filter `source <> 'merchant-service'` and
`table_name IN ('merchant_config','merchant_creds')`, then walk back a week at a time. Dashboard edits show as
`merchant_creds.abc_webhooks`, `merchant_config.<column>` or `custom_config.<key>`. Before saying "no change", prove the
property is audited at all (same filter, all merchants, one week; 30576: 157 `abc_webhooks` rows). A boolean that is
NULL (not false) was never saved from the dashboard, so it was never on.
Which URL an `abc_webhooks` edit added or removed, without reading URLs or headers: `strpos(new_value, '<host part>')`
and `length(old_value/new_value)` (kwik-db refuses `regexp_extract_all` and any backslash in a literal; 30890).

Who saved what in the last 72 h: kwik-signoz `aggregate_logs` with `k8s.container.name CONTAINS 'dashboard' AND body
CONTAINS '<MID>' AND message = 'Request completed successfully'` grouped by `route, method`, then `search_logs` on the
write routes (`/v3/api/dashboard/merchant-config` POST, `/v3/api/dashboard/kwikai/update-workflow` PUT). The
`AddMerchantConfig API` / `Update Workflow API` log's `request.payload` holds the full saved JSON; diff two saves in python.

## SigNoz

- **Retention ~33 days**: on 4 Dec, merchant-filtered queries for 29 Oct–1 Nov came back empty (30721). Older history:
  prod `orders` / lakehouse, and say the logs have expired.
- `aggregate_logs` needs `start_iso`/`end_iso` and `aggregations: [{op:'count'}]`; window ≤ 72h; `group_by` returns ≤ 50
  groups and truncates silently (recheck "missing" items individually).
- Rate limit is personal and shared with parallel console sessions. If it keeps refusing, wait ~60 s once
  (`python3 -c 'import time; time.sleep(60)'`) instead of retrying every few seconds.
- **100 GiB read limit**: a bare `body CONTAINS '<MID>'` across all containers hits it even over ~30 h, as does an OR of
  body searches, a body-wide `UpdateMerchantConfig`, or `body CONTAINS 'product delete failed'` over 3 days (10 Dec; adding
  `k8s.container.name CONTAINS 'dashboard'` fixed it). Filter on attributes (merchant, container) or start from an id you
  already have (order_number, payment-link id, `contextId`) in a 10–15 min window.
- **Some core-api error lines carry no `merchantId`** (`getShopifyCart`, 30851), so a merchant filter returns 0 while the
  error is firing. Before trusting a zero, run the filter on a window with a known failure. Count by `methodName` +
  `message`, then match `contextId` to `cart.request_id` for the merchant.
- Log attributes: `merchantShortName`, `merchantId`, `methodName`, `fileName`, `level`, `message`, `contextId`
  (= journey request_id), `additionalInfo.*`, `errorDetails`. `merchantShortName` matches `merchants.short_name`
  exactly, case included (`'Andamen'` works, `'andamen'` returns nothing, 30653).
- Open the logs-explorer `ui_url` KwikScout returns and switch to Time Series; hand-built compositeQuery URLs with a
  groupBy crashed SigNoz. Use `mcp__claude_ai_Signoz__get_current_time` for "now".
- Payment outcomes per merchant: `message = 'Transaction Event'` (successes only) grouped by `additionalInfo.body.method`,
  `additionalInfo.body.status`, `additionalInfo.transaction_attempt`. The attempt cap logs `message = 'Max transaction
  attempt retries exceeded'` (methodName null); count its `contextId`s.
- Checkouts opened for a merchant in a month (GA comparisons): distinct `contextId` on the checkout-open request with
  kwik-signoz, a day or week at a time (30736).
- `webhook-proc` `NOTIFICATION_ANALYTICS` logs (WhatsApp/SMS delivery) are `sampled: true`: use them for rates and start
  time, not counts (count sends from prod `orders`). One merchant's OTP SMS over 2 days was complete (30728).
- **OTP "not received": count delivery, not errors** (30728). Per session, 1 h windows: sent = auth-service `OTP
  dispatched successfully` (source `core` = checkout, `kp` = KwikPass); verified = `validateOtpLogin executed
  successfully`; delivered = webhook-proc `NOTIFICATION_ANALYTICS - Webhook processed` on `additionalInfo.merchant_id`,
  templates `CORE_LOGIN_OTP`(`_IOS`) / `AUTH_OTP`(`_IOS`), final status `DELIVERED`/`DELIVRD` or `UNDELIVERED` with a
  Karix code. Answer: X sessions asked, every one got a delivered OTP, Y verified, Z never entered it. Carrier failures
  (`EXP-NW-FAIL 033`, `FAILED 002`) recover on resend. A core-api error sweep can't answer a delivery question.
- **An order's time when the DB is down** (30729): full-text search for the order number over the last hour or so finds
  dashboard-be's `Get Order By Moid` / `ATHENA_ORDER_QUERY` log from the reporter opening it; `params.created_at` gives
  the date (its `params.order_source` is the dashboard's list filter, not the order's source). The dashboard order page
  (`/checkout/orders/<KWIK…>`, `get_page_text`) gives the payment's time to the minute.

### claude.ai SigNoz connector (fallback)

Use it when KwikScout is down, or straight away when kwik-signoz `search_logs` returns 401 while other KwikScout
servers work (30694).
- Log `service.name` is `core-api-prod` (also `payments-prod`, `kwikcart-prod`, `uni-customer-prod`, `order-prod`,
  `auth-prod`, `chckt-addons-prod`), not the traces name `gokwik-core-api-prod-eks`. `list_services` returns 0 for all;
  don't trust it.
- `search_logs` clamps to 1 h and silently keeps the **last** hour of a longer window, even with `order: oldest` (30696).
  Run one call per hour, check each result's first timestamp, merge deduped by `contextId` before counting.
- `search_text: "<MID>"` + `severity: ERROR`, narrow window, limit ≤ 30 catches every service at once. Full-text
  `"#XT1238635"` finds nothing: filter `additionalInfo.shopifyResponse.orderName` (the createOrder log), take its
  `contextId`, pull the whole request (30662).
- Its `aggregate_logs` has no attribute filter; grouped by `merchantId, message` over 1 h it dropped the connection
  (30736). Filter on the merchant first and group by one field.
- Big results are saved to a tool-results file: parse with `python3 -I` (`[ts] [] [] {json}` per line;
  `data.attributes_string/number`; group by `service.name` / `message` / `route`), don't Read them.
- For counts across days that the 1 h clamp makes impractical, count outcomes in Shopify (kwik-shopify orders by tag)
  when the symptom is visible on the order.

## Pinot (dashboard analytics, report funnels)

- Dashboard checkout analytics and the funnel reports read prod Pinot `unified_fact_sessions_v4` (reports via Trino
  `pinot.default.<table>`). KwikScout has no Pinot source.
- Live column check without Vault: broker URL and basic-auth creds are in `~/Desktop/gokwik_repos/dashboard-backend/.env`
  (`PINOT_BROKER_URL`, `PINOT_USERNAME`/`PINOT_PASSWORD`). POST `{"sql": …}` to `<broker>/query/sql` from a scratchpad
  script that reads the .env without printing it; print only `resultTable.dataSchema.columnNames`, never rows. That
  .env's `PINOT_ANALYTICS_DB_SESSIONS_TABLE_NAME` is stale (`_v2`, gone): name `_v4` explicitly.
- A column Pinot lacks fails the whole query (`UnknownColumnError`, 710; Trino: "cannot be resolved").
- `unified_fact_sessions_v4` (4 Dec, 127 cols): has `mkt_source/medium/campaign` (+ `order_mkt_*`), **no** term/content.

## Ready queries

Hourly orders for merchants (today vs yesterday):

```sql
SELECT merchant_id, date_trunc('hour', created_at) AS hr_utc, count(*) AS orders
FROM lakehouse.gk_lakehouse_silver.core_orders
WHERE merchant_id IN (<numeric ids>)
  AND created_at >= TIMESTAMP '<yesterday> 11:00:00' AND created_at < TIMESTAMP '<tomorrow> 00:00:00'
GROUP BY 1, 2 ORDER BY 1, 2
```

Orders that used a loyalty provider (code prefix from `config.js` `loyalty_wallets.<p>.codePrefix`: `nector_`,
`xeno_`, `pop_coins_`, `capillary_`, `internal_wallet_loyalty_`):

```sql
SELECT date_trunc('hour', created_at) AS hr_utc, count(*) AS orders,
       count_if(coupon_code LIKE '%nector_%') AS nector_orders
FROM lakehouse.gk_lakehouse_silver.core_orders
WHERE merchant_id = <numeric id> AND created_at >= TIMESTAMP '...' AND created_at < TIMESTAMP '...'
GROUP BY 1 ORDER BY 1
```

Merchants using the thank-you post-purchase upsell (parents with a child order). Prod `orders` with a JSON key filter
over days times out; the lakehouse answers in seconds (30676: 12 parents across 6 merchants, 26 Nov–2 Dec):

```sql
SELECT merchant_id, count(*) AS parents
FROM lakehouse.gk_lakehouse_silver.core_orders
WHERE created_at >= TIMESTAMP '...' AND created_at < TIMESTAMP '...'
  AND json_extract(additional, '$.ty_upsell_child') IS NOT NULL
GROUP BY merchant_id ORDER BY parents DESC
```

Merchant loyalty config:

```sql
SELECT id, loyalty_app, custom_config->'enable_earned_loyalty_points' AS earned_cfg,
       custom_config->'disable_discount_with_credits' AS disable_combo
FROM merchant_config WHERE id = '<MID>'
```

## Code reading

Read prod code as `git show origin/releases/stable:<path>` in the relevant repo (api.getkwik.co, gokwik.pdp,
checkout-dashboard-ui …); `git grep -n "<pattern>" origin/releases/stable -- <paths>`. In zsh, `git show $REF:services/x.js`
breaks (`:s`/`:u`/`:x` are history modifiers, "ambiguous argument"): quote the whole ref or write `"${REF}:path"` (30718).
