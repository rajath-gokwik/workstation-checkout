// Applies a discount code on the Shopify cart (/cart/update.js {discount}), clicks Checkout and records whether
// GoKwik checkout shows it (checkout frame text + GoKwik API responses). Never pays. (CHECKOUT-30604)
// Usage: node cartcode.js <out-dir> <store-domain> <code> [--logged-in]
// report.json is redacted for phone/email only; the logged-in frame text and screenshots show the user's
// name and address — read locally, never attach or quote.
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(__dirname, 'node_modules/playwright'));
const [out, store, CODE] = process.argv.slice(2);
const LOGGED_IN = process.argv.includes('--logged-in');
if (!CODE) { console.error('usage: node cartcode.js <out-dir> <store-domain> <code> [--logged-in]'); process.exit(2); }
const STORE = 'https://' + store;
fs.mkdirSync(out, { recursive: true });
const redact = (t) => t.replace(/\b[6-9]\d{9}\b/g, '<phone>').replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '<email>');
(async () => {
	const b = await chromium.launch({ channel: 'chrome', headless: true });
	const ctx = await b.newContext({
		...(LOGGED_IN ? { storageState: path.join(__dirname, '.auth', 'state.json') } : {}),
		viewport: { width: 414, height: 896 },
		isMobile: true,
		userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
	});
	const p = await ctx.newPage();
	const calls = [];
	ctx.on('response', async (r) => {
		const u = r.url();
		if (!/gokwik\.co|gokwik\.io/.test(u) || /\.(js|css|png|svg|gif|woff2?|jpg|webp)(\?|$)/.test(u) || /hits\.gokwik|otel-public/.test(u)) return;
		let body = '';
		try { body = await r.text(); } catch (e) {}
		const req = r.request();
		calls.push({ status: r.status(), method: req.method(), url: redact(u.split('?')[0]), reqBody: redact((req.postData() || '').slice(0, 3000)), body: redact(body.slice(0, 20000)) });
	});
	await p.goto(STORE + '/', { waitUntil: 'domcontentloaded', timeout: 60000 });
	const variant = await p.evaluate(async () => {
		const d = await (await fetch('/products.json?limit=50')).json();
		const v = d.products.flatMap((x) => x.variants).find((v) => v.available && Number(v.price) > 500) || d.products.flatMap((x) => x.variants).find((v) => v.available);
		await fetch('/cart/add.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: v.id, quantity: 1 }) });
		return { id: v.id, price: v.price };
	});
	// Same as typing the code in the cart page's discount box
	const cart = await p.evaluate(async (code) => (await fetch('/cart/update.js', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ discount: code }) })).json(), CODE);
	fs.writeFileSync(out + '/shopify-cart.json', JSON.stringify({ discount_codes: cart.discount_codes, cart_level_discount_applications: cart.cart_level_discount_applications, total_discount: cart.total_discount, total_price: cart.total_price, line_allocations: cart.items?.map((i) => i.line_level_discount_allocations) }, null, 1));
	await p.goto(STORE + '/cart', { waitUntil: 'domcontentloaded', timeout: 60000 });
	await p.waitForTimeout(6000);
	await p.screenshot({ path: out + '/1-cart.png' });
	let clicked = null;
	for (const sel of ['button[name="checkout"]', '#checkout', 'button:has-text("Checkout")', 'button:has-text("CHECKOUT")', 'a:has-text("Checkout")']) {
		const el = await p.$(sel);
		if (el) { try { await el.click({ timeout: 4000 }); clicked = sel; break; } catch (e) {} }
	}
	await p.waitForTimeout(20000);
	await p.screenshot({ path: out + '/2-checkout.png' });
	const frameTexts = [];
	for (const f of p.frames()) {
		try { if (/pdp\.gokwik\.co\/index\.html/.test(f.url())) frameTexts.push(redact((await f.evaluate(() => document.body?.innerText || '')).slice(0, 4000))); } catch (e) {}
	}
	const shown = frameTexts.some((t) => t.toUpperCase().includes(CODE.toUpperCase()));
	fs.writeFileSync(out + '/report.json', JSON.stringify({ variant, clicked, codeShownOnCheckout: shown, frameTexts, calls }, null, 1));
	console.log(JSON.stringify({ clicked, codeShownOnCheckout: shown, shopifyDiscountCodes: cart.discount_codes }));
	await b.close();
})().catch((e) => { console.error(e); process.exit(1); });
