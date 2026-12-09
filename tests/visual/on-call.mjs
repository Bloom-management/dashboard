/** Actual Cleaner Hub components in Chromium against ISOLATED design fixtures, NOT backend acceptance.
 * BLOOM_PLAYWRIGHT=/path/to/playwright/index.mjs node tests/visual/on-call.mjs
 */
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {readFile,mkdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';
const {chromium}=await import(pathToFileURL(process.env.BLOOM_PLAYWRIGHT ?? '/tmp/bloom-journey-browser-tools/node_modules/playwright/index.mjs').href);
const out='/tmp/bloom-on-call-visual';await mkdir(out,{recursive:true});
await build({entryPoints:['tests/visual/on-call-entry.tsx'],bundle:true,outfile:`${out}/app.js`,platform:'browser',format:'esm',external:['/fonts/*','/icons/*'],jsx:'automatic',loader:{'.woff2':'dataurl','.svg':'dataurl'},alias:{'@':'./src'},plugins:[{name:'framework-only-stubs',setup(b){b.onResolve({filter:/^(next\/(link|navigation|dynamic|image)|@clerk\/nextjs)$/},args=>({path:args.path,namespace:'stub'}));b.onLoad({filter:/.*/,namespace:'stub'},args=>({contents:args.path==='@clerk/nextjs'?"const none=()=>null;export const SignIn=none,SignUp=none,SignOutButton=none,UserButton=none;export const useAuth=()=>({isLoaded:true,isSignedIn:true,userId:'design-cleaner',getToken:async()=>null});export const useUser=()=>({isLoaded:true,isSignedIn:true,user:null});export const useClerk=()=>({signOut:async()=>{}});":args.path==='next/dynamic'?"import React from 'react';export default function dynamic(load){const L=React.lazy(()=>load().then(m=>({default:m.default??m})));return p=>React.createElement(React.Suspense,null,React.createElement(L,p));}":args.path==='next/image'?"import React from 'react';export default function Image(p){const {fill,priority,...rest}=p;return React.createElement('img',rest);}":"import React from 'react';export default function Link(p){return React.createElement('a',p)};export const useRouter=()=>({push(){},refresh(){},replace(){}});export const usePathname=()=>'/cleaner';export const useSearchParams=()=>new URLSearchParams();",loader:'js',resolveDir:process.cwd()}));}}]});
const server=createServer(async(req,res)=>{try{if(req.url.startsWith('/fonts/')||req.url.startsWith('/icons/')){res.setHeader('Content-Type',req.url.endsWith('.svg')?'image/svg+xml':'font/ttf');res.end(await readFile(`public${req.url}`));}else if(req.url.startsWith('/app.')){res.setHeader('Content-Type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(`${out}${req.url.split('?')[0]}`));}else{res.setHeader('Content-Type','text/html');res.end('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body style="margin:0;height:100vh"><div id="root" style="height:100%"></div><script type="module" src="/app.js"></script>');}}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}/`;
const browser=await chromium.launch({headless:true,executablePath:process.env.BLOOM_CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});
const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth);
try{
 for(const dark of [false,true]){
  // Desktop: rail tab, drawer column aligned with the week rows, rosters replace pills, day bells.
  const page=await browser.newPage({viewport:{width:1440,height:1000}});
  await page.goto(base+(dark?'?dark=1':''));
  const tab=page.getByRole('button',{name:'Show on-call weeks'});await tab.waitFor();
  await page.locator('.day-pill').first().waitFor();
  assert.equal(await page.locator('#ocr-column').evaluate(el=>el.getBoundingClientRect().width),0);
  assert.equal(await page.locator('.ocr-cell-roster').count(),0);
  await tab.click();await page.waitForTimeout(450);
  assert.equal(await page.getByRole('button',{name:'Hide on-call weeks'}).getAttribute('aria-expanded'),'true');
  assert.equal(await page.locator('#ocr-column').evaluate(el=>Math.round(el.getBoundingClientRect().width)),96);
  const aligned=await page.evaluate(()=>{const rows=[...document.querySelectorAll('.ocr-grid tbody tr')].map(r=>r.getBoundingClientRect());const weeks=[...document.querySelectorAll('.ocr-week')].map(w=>w.getBoundingClientRect());return rows.length===weeks.length&&rows.every((r,i)=>Math.abs(r.top-weeks[i].top)<1.5&&Math.abs(r.height-weeks[i].height)<1.5);});
  if(!aligned){console.log(JSON.stringify(await page.evaluate(()=>({rows:[...document.querySelectorAll('.ocr-grid tbody tr')].map(r=>{const b=r.getBoundingClientRect();return [b.top,b.height]}),weeks:[...document.querySelectorAll('.ocr-week')].map(r=>{const b=r.getBoundingClientRect();return [b.top,b.height]})}))));await page.screenshot({path:`${out}/misaligned.png`});}
  assert(aligned,'Each week button must line up with its calendar row');
  assert.equal(await page.locator('.ocr-grid .day-pill').count(),0,'Job pills are replaced while the drawer is open');
  assert(await page.locator('.ocr-cell-roster').count()>0);
  assert(await page.locator('.ocr-nobody').count()>0,'Empty days show Nobody');
  const join=page.getByRole('button',{name:/^Join on call, week of /}).and(page.locator(':not([disabled])')).nth(1); // next week: every day is still ahead, whatever today is
  const label=await join.getAttribute('aria-label');const week=label.replace('Join on call, week of ','');
  await join.click();
  const leave=page.getByRole('button',{name:`Leave on call, week of ${week}`});await leave.waitFor();
  assert.equal(await leave.getAttribute('aria-pressed'),'true');
  assert(await page.locator('.ocr-cell--on').count()>0);
  assert(await page.locator('.ocr-av.is-me').count()>0,'My ringed avatar appears on my on-call days');
  assert.equal(await page.locator('.ocr-day').count(),0,'Day bell toggle is removed; clicking the cell toggles the date directly');
  const firstOnCell=page.locator('td:has(> .ocr-cell--on) button[data-calendar-date]').first();
  await firstOnCell.click();
  await page.waitForTimeout(150);
  assert.equal(await page.locator('.ocr-cell--off').count(),1,'Clicking an on-call cell marks just that day off');
  // Clicking a single date cell in an off week selects ONLY that one date without opening day details or remounting cells.
  const singleOffCell=page.locator('td:not(:has(> .ocr-cell--on)):not(:has(> .ocr-cell--off)):has(.ocr-nobody) button[data-calendar-date]').last();
  const targetDate=await singleOffCell.getAttribute('data-calendar-date');
  await page.evaluate(d=>{window.__clickedTd=document.querySelector(`button[data-calendar-date="${d}"]`)?.closest('td');},targetDate);
  await singleOffCell.click();
  await page.waitForTimeout(150);
  const sameTd=await page.evaluate(d=>window.__clickedTd===document.querySelector(`button[data-calendar-date="${d}"]`)?.closest('td'),targetDate);
  assert.equal(sameTd,true,'Clicking a day cell must update in place without remounting the td');
  assert.equal(await page.getByRole('dialog').count(),0,'Clicking a day cell in backup mode must not open day details');
  assert.equal(await page.locator('.ocr-cell--on').count(),7,'Selecting a single date in an off week adds exactly 1 on-call day');
  await page.waitForTimeout(400);await page.screenshot({path:`${out}/desktop-open${dark?'-dark':''}.png`});
  await page.getByRole('button',{name:'Hide on-call weeks'}).click();await page.waitForTimeout(450);
  assert(await page.locator('.ocr-grid .day-pill').count()>0,'Pills return when the drawer closes');
  assert(await page.locator('.ocr-mark').count()>0,'My on-call days show a lifebuoy while closed');assert.equal(await page.locator('.ocr-cell--on').count(),0,'Closed cells keep their normal fill');
  assert.equal(await page.locator('.ocr-cell--off').count(),0);
  assert(await noOverflow(page));
  await page.screenshot({path:`${out}/desktop-closed${dark?'-dark':''}.png`});
  console.log(`PASS desktop${dark?' dark':''}: tab, aligned week column, rosters, join, day off, closed lifebuoy`);
  await page.close();

  // Phone: Backup toggle, gutter, sheet join/save, closed view shows the lifebuoy.
  const phone=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true});
  await phone.goto(base+(dark?'?dark=1':''));
  const toolbarBell=phone.getByRole('button',{name:'Backup'});await toolbarBell.waitFor();
  await phone.locator('.phone-month .day-pill').first().waitFor();
  await toolbarBell.click();await phone.waitForTimeout(400);
  assert.equal(await toolbarBell.getAttribute('aria-pressed'),'true');
  assert(await phone.locator('.oc-mobile-grid.is-oncall').count()>0);
  await phone.getByText('Showing who’s on call · tap a week’s bell').first().waitFor();
  assert.equal(await phone.locator('.phone-month .day-pill').count(),0);
  assert.equal(await phone.locator('.oc-mobile-grid .ocr-day').count(),0,'Day toggling on phone happens in the sheet');
  const weekBell=phone.locator('.oc-mobile-weekbtn:not([disabled])').nth(1); // next week, as on desktop
  const weekLabel=await weekBell.getAttribute('aria-label');
  await weekBell.click();
  const sheet=phone.getByRole('dialog');await sheet.waitFor();
  await sheet.getByText(/^Be on call · /).waitFor();
  assert(await sheet.locator('.ocs-chip').count()===7);
  await sheet.getByRole('button',{name:'Go on call'}).click();
  await sheet.waitFor({state:'detached'});
  assert(await phone.locator('.oc-mobile-weekbtn.is-on').count()>0);
  await phone.getByRole('button',{name:weekLabel}).first().click();
  await phone.getByRole('dialog').getByText(/^Your on-call week · /).waitFor();
  const chipIndex=await phone.locator('.ocs-chip').evaluateAll(chips=>chips.findIndex(chip=>chip.getAttribute('aria-pressed')==='true'));
  const chip=phone.locator('.ocs-chip').nth(chipIndex);await chip.click();
  assert.equal(await chip.getAttribute('aria-pressed'),'false');
  await phone.getByRole('dialog').getByRole('button',{name:'Leave on-call'}).waitFor();
  await phone.waitForTimeout(500);await phone.screenshot({path:`${out}/phone-sheet${dark?'-dark':''}.png`});
  await phone.getByRole('dialog').getByRole('button',{name:'Save'}).click();
  await phone.getByRole('dialog').waitFor({state:'detached'});
  assert(await noOverflow(phone));
  await phone.waitForTimeout(500);await phone.screenshot({path:`${out}/phone-oncall${dark?'-dark':''}.png`});
  await toolbarBell.click();await phone.waitForTimeout(400);
  assert.equal(await phone.locator('.oc-mobile-grid.is-oncall').count(),0);
  assert(await phone.locator('.phone-month .day-pill').count()>0);
  assert(await phone.locator('.ocr-mark').count()>0,'My on-call days show a lifebuoy while closed');
  assert.equal(await phone.locator('.ocr-cell--on').count(),0);
  await phone.locator('.ocr-mark').first().scrollIntoViewIfNeeded();await phone.waitForTimeout(400);await phone.screenshot({path:`${out}/phone-closed${dark?'-dark':''}.png`});
  console.log(`PASS phone${dark?' dark':''}: Backup toggle, gutter, sheet join/save, closed lifebuoy`);
  await phone.close();
 }
}finally{await browser.close();server.close();}
