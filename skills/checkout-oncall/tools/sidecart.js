// Opens a store as a fresh shopper, adds the first in-stock variant, opens the GoKwik side cart (KwikCart),
// screenshots it and saves kwik-cart valid-offers / widget-offers responses. Read-only, no login, no PII.
const path=require('path');
const { chromium } = require(path.join(__dirname,'node_modules/playwright'));
// usage: node sidecart.js <out-dir> [store-domain] [code-to-find]
const out=process.argv[2]; if(!process.argv[3]){console.error('usage: node sidecart.js <out-dir> <store-domain> [code-regex]');process.exit(2);} const STORE='https://'+process.argv[3]; const CODE=new RegExp(process.argv[4]||'^$','i');
require('fs').mkdirSync(out,{recursive:true});
(async()=>{
  const b=await chromium.launch({ channel: 'chrome', headless:true});
  const ctx=await b.newContext({viewport:{width:1280,height:900}});
  const p=await ctx.newPage();
  const hits=[]; const urls=new Set();
  p.on('response', async r=>{
    const u=r.url();
    if(!/gokwik|kwik|discount|offer|coupon/i.test(u)) return; if(u.includes('kwik-cart/valid-offers')||u.includes('kwik-cart/widget-offers')){ try{ const t=await r.text(); require('fs').writeFileSync(out+'/'+u.split('?')[0].split('/').pop()+'.json', t);}catch(e){} }
    urls.add(r.status()+' '+u.split('?')[0]);
    try{ const t=await r.text(); if(CODE.test(t)) hits.push({url:u.split('?')[0], status:r.status(), snippet:t.slice(Math.max(0,t.search(CODE)-300), t.search(CODE)+300)}); }catch(e){}
  });
  await p.goto(STORE+'/',{waitUntil:'domcontentloaded',timeout:60000});
  const v=await p.evaluate(async()=>{const d=await (await fetch('/products.json?limit=50')).json(); const v=d.products.flatMap(x=>x.variants).find(v=>v.available); await fetch('/cart/add.js',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:v.id,quantity:1})}); return v;});
  await p.reload({waitUntil:'domcontentloaded'}); await p.waitForTimeout(6000);
  for (const sel of ['#gk-sidecart-header-actions_cart','[href="/cart"]','.header__icon--cart']) { const el=await p.$(sel); if(el){ try{await el.click({timeout:3000}); break;}catch(e){} } }
  await p.waitForTimeout(10000);
  await p.screenshot({path:out+'/sidecart.png'});
  const txt=await p.evaluate(()=>document.body.innerText);
  const fr=[]; for(const f of p.frames()){ try{ fr.push(f.url().split('?')[0]); const t=await f.evaluate(()=>document.body?document.body.innerText:''); if(CODE.test(t)) hits.push({frame:f.url().split('?')[0], text:'code in frame text'});}catch(e){} }
  require('fs').writeFileSync(out+'/report.json', JSON.stringify({variantPrice:v.price, codeInPageText:CODE.test(txt), coupons: (txt.match(/[^\n]*(coupon|offer|off\b)[^\n]*/gi)||[]).slice(0,40), hits, urls:[...urls], frames:fr},null,1));
  await b.close();
})().catch(e=>{console.error(e);process.exit(1)});
