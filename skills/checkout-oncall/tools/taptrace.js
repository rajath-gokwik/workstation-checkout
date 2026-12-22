#!/usr/bin/env node
/*
 * taptrace.js: time from tapping a store's Buy Now to the GoKwik phone field, and what runs in between.
 * Fresh phone-sized Chrome, 4G throttle (9/1.5 Mbps, 60 ms RTT, 4x CPU). Stops at the phone field; never logs in or pays.
 *
 *   node taptrace.js <product-url> <button-selector> <out-prefix> [--stub <url-pattern>] [--settle <s>] [--no-throttle]
 *
 * --stub answers matching scripts on the store's own page (not the checkout iframe) with an empty file, to test
 * whether the page needs them, e.g. --stub '*pdp.gokwik.co/build/checkout.js*'.
 * Writes <out-prefix>.json (requests after the tap: t = start ms, d = duration, top = store page) and .png.
 */
const {chromium,devices}=require('playwright');const fs=require('fs');
const A=process.argv.slice(2),take=f=>{const i=A.indexOf(f);return i<0?null:A.splice(i,2)[1]};
const stub=take('--stub'),settle=take('--settle')||8,ni=A.indexOf('--no-throttle'),thr=ni<0?'1':'0';if(ni>=0)A.splice(ni,1);
const [url,sel,out]=A;if(!out){console.error("usage: node taptrace.js <product-url> <button-selector> <out-prefix> [--stub <pattern>] [--settle <s>] [--no-throttle]");process.exit(2)}
(async()=>{
 const b=await chromium.launch({headless:true,channel:'chrome'});
 const c=await b.newContext({...devices['Pixel 7'],ignoreHTTPSErrors:true});const p=await c.newPage();
 const throttle=async s=>{if(thr!=='1')return;await s.send('Network.enable');await s.send('Network.emulateNetworkConditions',{offline:false,latency:60,downloadThroughput:9e6/8,uploadThroughput:1.5e6/8});await s.send('Emulation.setCPUThrottlingRate',{rate:4}).catch(()=>{});};
 const s=await c.newCDPSession(p);await throttle(s);
 p.on('framenavigated',async f=>{if(f!==p.mainFrame()&&/pdp\.gokwik/.test(f.url())){try{const fs2=await c.newCDPSession(f);await throttle(fs2)}catch{}}});
 if(stub){const pats=[{urlPattern:stub}];
  await s.send('Fetch.enable',{patterns:pats});s.on('Fetch.requestPaused',e=>s.send('Fetch.fulfillRequest',{requestId:e.requestId,responseCode:200,responseHeaders:[{name:'content-type',value:'application/javascript'},{name:'access-control-allow-origin',value:'*'}],body:''}).catch(()=>{}));}
 const R=[];let t0=null;const now=()=>Date.now();
 const clean=u=>{const x=new URL(u);return x.host+x.pathname+(/index\.html|gokwik\.js|checkout\.js|integration/.test(x.pathname)?x.search.slice(0,60):'')};
 p.on('request',r=>{const e={r,s:now(),u:clean(r.url().startsWith('http')?r.url():'http://x/'),m:r.method(),ty:r.resourceType(),top:(()=>{try{return r.frame()===p.mainFrame()}catch{return null}})()};
   if(/graphql/.test(r.url())){const d=r.postData()||'';e.op=(d.match(/(mutation|query)\s+(\w+)/)||[]).slice(1).join(' ')||(d.match(/cart\w+|product\w*/)||[])[0];}
   R.push(e)});
 const fin=r=>{const e=R.find(x=>x.r===r);if(e)e.e=now()};p.on('requestfinished',fin);p.on('requestfailed',r=>{fin(r);const e=R.find(x=>x.r===r);if(e)e.fail=1});
 const errs=[];p.on('pageerror',e=>errs.push(e.message.slice(0,160)));
 const g0=now();await p.goto(url,{waitUntil:'load',timeout:90000}).catch(e=>errs.push('goto '+e.message.slice(0,80)));
 const load=now()-g0;await p.waitForTimeout(settle*1000);
 const pre=p.frames().filter(f=>/pdp\.gokwik/.test(f.url())).map(f=>clean(f.url()));
 const btn=p.locator(sel+':visible').first();await btn.scrollIntoViewIfNeeded().catch(()=>{});
 t0=now();await btn.evaluate(el=>el.click());
 let phone=null,frameVis=null;const end=now()+35000;
 while(now()<end&&!phone){for(const f of p.frames()){if(!/pdp\.gokwik\.co/.test(f.url())||/kwikpass/.test(f.url()))continue;try{const l=f.locator('input[type=tel],input[inputmode=numeric]').first();if(await l.isVisible({timeout:50})){const h=await f.frameElement();if(await h.isVisible())phone=now()-t0}}catch{}}await p.waitForTimeout(40)}
 await p.screenshot({path:out+'.png'}).catch(()=>{});
 await p.waitForTimeout(500);
 const rows=R.filter(x=>x.s>=t0-5).map(x=>({t:x.s-t0,d:x.e?x.e-x.s:null,m:x.m,ty:x.ty,top:x.top,u:x.u,op:x.op,fail:x.fail}));
 const before=R.filter(x=>x.s<t0&&/gokwik/.test(x.u)&&/(gokwik|checkout|integration)\.js|index\.html/.test(x.u)).map(x=>[x.s-t0,x.top,x.u]);
 fs.writeFileSync(out+'.json',JSON.stringify({url,stub,load,phone,pre,before,rows,errs},null,1));
 console.log(JSON.stringify({stub,settle,load,phone,pre,nreq:rows.length,errs:errs.length}));
 await b.close();
})().catch(e=>{console.error(e.message);process.exit(1)});
