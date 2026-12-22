# Opening the merchant dashboard (dashboard.gokwik.co)

Verified 2026-11-29 with Claude in Chrome.

## How

1. Use **Claude in Chrome** (the user's Chrome is already logged in to the dashboard as them). The Playwright
   probe can't — its fresh profile has no dashboard login, and Claude must never type a password or
   do SSO for them. If Chrome shows the login page, ask the user to log in themselves.
2. `navigate` to `https://dashboard.gokwik.co` → lands on `/executive-summary` for the last selected
   merchant (top-right chip shows it).
3. **Switch merchant**: click the merchant chip (top right) → "Switch merchant" dialog → click the
   **Search merchants** box (use `find` "Search merchants input" — the list re-renders and steals the
   first click) → type name, MID or website (e.g. `bearhouse`; each row shows website · MID · numeric id)
   → click the row → **Set Merchant**. The header then shows the merchant and its Account Manager.
4. Left nav: Executive Summary, Orders, Kwik Checkout, Kwik Payment, Kwik Pass, KwikAds, Kwik RTO,
   Kwik Flows, Kwik Engine, Kwik Engage, Return Prime … Checkout settings live under **Kwik Checkout**.

## Rules

- The `#kwiksupport-root` chat widget can sit over row menus (e.g. a rule's Delete): hide it locally with
  `javascript_tool` (`style.display='none'`) and target only that element (30638).
- **Read-only by default.** The dashboard edits live merchant config. Any Save / toggle / Set / rule
  change is a write → describe it and get the user's OK first. Switching the viewed merchant is fine.
- Pages show merchant GMV, customer and order data — use for debugging, don't screenshot into Slack/Jira.
- Leave the dashboard on the merchant you were asked about, and tell the user it's switched (their next
  manual visit opens on it).

## Why Claude in Chrome (not Playwright) for the dashboard

A saved Playwright dashboard session would be a full login with edit rights on every merchant — not
worth storing for viewing. Claude in Chrome can't read response bodies, so for "what is actually
stored / returned" go to the source instead: core-db `merchant_config` (stored value),
`checkout-dashboard-ui` code (how the page reads/shows it), the live bundle (build-time env values).
Revisit Playwright only for automated checks across many merchants or capturing what a page sends on save.

## Useful for

- **GA4 / analytics settings** (CHECKOUT-30736): `/checkout/settings/integrations` → Ads & Analytics. An
  integration that's on shows a **Customise** button (use `find`). GA4's panel shows the Measurement ID, the "Enable Server
  Side Events" toggle (off = client gtag on the store page) and the ticked custom/standard events. Close it with the X, never
  Save. DataLayer, Elevar and Google Ads have their own rows.
- Seeing what a merchant actually configured vs what checkout does (upsell rules, payment settings,
  "Multiple Account Creation with KwikPass" toggle — note its missing-value-shows-OFF quirk in
  merchant-cases.md).
- The deployed dashboard bundle: `https://dashboard.gokwik.co/checkout/gokwik-checkout.js` (env values
  baked in at build time, e.g. the upsell addons MID list).

## Reading stored data through the dashboard's own APIs (CHECKOUT-30757, 5 Dec)

From a dashboard tab (merchant switched), `javascript_tool` + `fetch(..., {credentials:'include', headers:{'merchant-mid':'<MID>'}})`
returns JSON. GETs and read-style POSTs only. Hosts (find others with `performance.getEntriesByType('resource')`):
- TY (post-purchase) upsell rules: `GET https://api.gokwik.co/addons/upsell/rules` plus headers `x-platform: shopify`,
  `x-product: thankyou_page`. Returns status, priority, `applicable_conditions` (collection/product triggers, cart band),
  `upsell_products`, created/updated_at. This beats opening the rule editor.
- item-service copy: `POST https://api.gokwik.co/v3/api/dashboard/collection/get-collection-details` `{collectionId:[..]}`
  (record `updated_at`) and `.../product/get-product-details` `{product_query:[{product_id}]}` (`collections` map, variant qty/policy).

## Edit order (Orders → order → Edit) — learned on CHECKOUT-30672, 3 Dec

- One edit per order (`order_edit_status`); the Edit button needs `enable_edit_order`, unfulfilled, edit status 0.
- The edit screen's per-line Total/Discount come from GoKwik's own `line_items` (core-api `editOrder.js:50`), not
  Shopify's allocation. GoKwik's BOGO shows the free item at ₹0 with the full discount; Shopify holds the same
  discount as one manual order discount split by price. So the screen's grand total after Replace/Remove can differ
  from what Shopify saves. Check Shopify `discountAllocations` per line (kwik-shopify) when totals move after an edit.
- Replace = quantity 0 on the old line + add the new variant; the old line's Shopify allocation leaves with it
  (fix PR api.getkwik.co#1628, still open 21 Dec, carries the share onto the new line).
- Sandbox (`sandbox-mdashboard.dev.gokwik.in`, Sandbox.Gokwik) edit order was broken on 3 Dec: `get-edit-order`
  400 "merchant service error: 404 merchant not found" → empty edit page. Recent sandbox orders are single-item
  with no discount, so a Replace-with-discount repro needs a fresh order. Orders list API from the page:
  `api-gw-v4.dev.gokwik.in/dev-green/v3/api/dashboard/orders/all` with `credentials:'include'` (item counts are blank).

## Watching a merchant's Drive video (ticket attachment links)

- `navigate` to the Drive `/file/d/<id>/view` link in Chrome (the user's Google login). The player is in an iframe, so
  no JS seek: hover the video to show controls, read the time from a `zoom` of the control bar, click the progress
  bar to seek (x ∝ time), move the mouse off the video, wait 3 s, then `zoom` the frame to read amounts.
- Recordings show customer details: use them for the investigation only; never quote names/phones/addresses.
