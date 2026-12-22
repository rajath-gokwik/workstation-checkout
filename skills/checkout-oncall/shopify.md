# Shopify (merchant stores)

## Default: KwikScout `kwik-shopify` connector (read-only API)

Reads any GoKwik merchant's store through GoKwik's app credentials — no admin login needed.
`list_shopify_surfaces` shows what's allowed (verified 2026-11-29):

- **admin** (API 2026-07): `order`/`orders`, `customer`, `product`/`products`/`productVariant`,
  `collections`, `codeDiscountNodeByCode`, `giftCard(s)`, `segments`.
  `discountNode(id:)` is rejected (not allowlisted): look a discount up by one of its codes instead —
  `codeDiscountNodeByCode(code:)` → `codeDiscount { ... on DiscountCodeBasic { title status codesCount { count } } }`.
- Collection membership (CHECKOUT-30757): there is no singular `collection(id:)` root (`field-not-allowlisted`). Use
  `collections(first:1, query:"id:<numeric id>") { nodes { title updatedAt productsCount { count } hasProduct(id:"gid://shopify/Product/<id>") } }`.
- **storefront**: `cart` (by cart token).
- PII fields are masked (email, phone, names, addresses, note) — **but not inside `events { message }`**:
  order events came back with the customer's name and email and the staff member's name in plain text
  (CHECKOUT-30651). Select `events { createdAt appTitle }` only; `appTitle` alone tells who acted
  ("Shopify Web" = merchant staff in admin, "Gokwik <> <store>" = our app). `staffMember` is ACCESS_DENIED.
  Field aliases are refused, so one order per query. Tight rate limits —
  admin 1 call / 10 s, 3 / min, 7 / 5 min (back-to-back calls get "retry in ~6s"); batch what you need into one
  GraphQL query, retry after waiting. `productsCount` isn't allowlisted, and a `products` page of 100 fills the context:
  for a full catalogue use the storefront `https://<store>/products.json?limit=250&page=N` feed in a script (30743).
- Schema quirks (CHECKOUT-30745): `Order.app` has `name`, not `title`, and both `name` and `app.name` come back masked.
  `__type` introspection is refused (`introspection-blocked`). To learn which fields an input type takes (e.g. "can
  orderCreate set X?"), read shopify.dev's input-object page with the web-fetch agent.
- **60-day order window**: GoKwik's app has no `read_all_orders`, so `orders` / `customer.orders` return only the
  last 60 days (CHECKOUT-30662). An "order not found" older than that proves nothing. Check the store's oldest readable
  order with `orders(first:1, sortKey:CREATED_AT)`. `customer.numberOfOrders` still counts all of them.
- Pass `investigation_id`. Used for: an order's real line items/discounts/tags vs ours, whether a
  customer profile was created/duplicated, a discount code's real config, product status/inventory
  (e.g. "product not active", out of stock), a live Shopify cart.

## Shopify admin UI (Claude in Chrome) — via the Dev Dashboard

Merchant admins are reached through the **GoKwik organization's Shopify Dev Dashboard**, not the
admin.shopify.com store switcher (that only shows the user's own dev store, set up per person, e.g. `gk-network-access-test`).
Verified 2026-11-29 with the user's Chrome (logged in to Shopify as them).

1. `navigate` to `https://dev.shopify.com/dashboard/129006046/stores` (org: GoKwik Commerce Solutions).
2. The **Stores** table lists every store the org can access — Type `Collaborator` = merchant stores
   (e.g. Physicswallahstore, Wellbeing Nutrition, Libas, boAt Lifestyle), `Dev` / `Client transfer` =
   GoKwik test stores (dev.gokwik, qa.gokwik, sandbox.gokwik, sandbox-gokwik-2, eventengine2).
   Use **Search stores** to find one; the list is not every GoKwik merchant — only those that granted
   collaborator access.
3. Open a store: `find` "actions (⋮) menu button in the <store> row" → click → **Log in**. The menu's
   next item is **Remove access** (revokes GoKwik's collaborator access) — screenshot after opening
   the menu and click Log in precisely; never Remove access. Log in opens the admin in a **new tab**
   (`tabs_context_mcp` to get its id) at `https://admin.shopify.com/store/<handle>`. The handle can
   differ from the domain (Libas www.libas.in → `libasdelhi`). Once opened, that URL works directly.
4. Not listed → **Request store access** sends a collaborator request to the merchant. That's an
   outward-facing request: only with the user's OK (usually via the merchant's account manager).

Rules for merchant admins (they are **live production stores**):
- **Read-only by default.** Orders, products, discounts, apps, themes, checkout settings, payments —
  look only. Any edit/save/install/uninstall, or "Transfer store", needs the user's explicit OK.
- Admin pages show customer PII and revenue — debug with it, never copy into Slack/Jira.
- Prefer the `kwik-shopify` connector for data questions (orders, customers, discounts, products);
  use the admin UI for what the API can't show: theme/app embeds, checkout & payment settings, app
  installs, scripts/pixels, order timeline details.
- Before testing tokens or apps on any store, confirm it isn't a live store.
