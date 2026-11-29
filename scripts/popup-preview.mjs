#!/usr/bin/env node
// Local UI preview only. No bridge requests, browser permissions, or pairing credentials.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = new Set(["popup.html", "popup.css", "popup.js", "about.js", "build-info.js", "config.js", "connection-string.js", "vibink-mark.svg"]);
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const states = [["ready", "Disconnected"], ["paired", "Connected"], ["active", "Toolbar open"], ["offline", "Bridge offline"], ["expired", "PIN expired"], ["denied", "Permission denied"], ["restricted", "Restricted page"]];
const shell = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vibink popup preview</title><style>
*{box-sizing:border-box}[hidden]{display:none!important}body{margin:0;background:#0d0a13;color:#f7f4ff;font:16px/1.5 system-ui}header .intro{padding:16px}h1{font-size:18px;margin:0}p{margin:0;color:#b8b1c9;font-size:14px}
[role=tablist]{display:flex;flex-wrap:wrap;border-bottom:1px solid #47394f}button{font:inherit;min-height:44px;padding:10px 16px;background:transparent;border:0;color:#c5bdcf;cursor:pointer;transition:background-color 140ms ease,padding-block 90ms ease}button:hover,button:focus-visible{outline:none;background:#ffffff16;color:#fff}button:active{padding-block:12px 8px}[role=tab][aria-selected=true]{background:#7135c8;color:#fff}
main{padding:24px;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,402px),402px));justify-content:center;align-items:start;gap:24px}article{min-width:0}.state-heading{display:flex;align-items:center;justify-content:space-between}h2{font-size:14px;margin:0;color:#c5bdcf}iframe{display:block;border:1px solid #47394f;border-radius:12px;width:100%;height:220px;background:#0d0a13}.reopen{width:100%;border:1px solid #47394f;border-radius:12px}
@media(max-width:480px){main{padding:12px;gap:16px}}@media(prefers-reduced-motion:reduce){button{transition:none}button:active{padding-block:10px}}
</style><header><div class="intro"><h1>Vibink popup preview</h1><p>Live files. Simulated connections.</p></div><div role="tablist" aria-label="Popup states">${[["all", "All states"], ...states].map(([key,label])=>`<button role="tab" id="tab-${key}" data-view="${key}" aria-controls="previews" aria-selected="${key === "all"}" tabindex="${key === "all" ? 0 : -1}">${label}</button>`).join("")}</div></header>
<main id="previews" role="tabpanel" aria-labelledby="tab-all">${states.map(([key,label])=>`<article data-state="${key}" aria-labelledby="heading-${key}"><div class="state-heading"><h2 id="heading-${key}">${label}</h2><button class="reset" aria-label="Reset ${label.toLowerCase()} preview">Reset</button></div><button class="reopen" hidden>Reopen popup</button><iframe title="${label} popup" src="/popup.html?preview_state=${key}"></iframe></article>`).join("")}</main><script src="/preview-shell.js"></script></html>`;
const shellJs = `const tabs=[...document.querySelectorAll('[role=tab]')],cards=[...document.querySelectorAll('[data-state]')],panel=document.querySelector('#previews');let revision='';
function select(view,focus=false){
  const selected=tabs.find(tab=>tab.dataset.view===view)||tabs[0];
  for(const tab of tabs){const active=tab===selected;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;}
  for(const card of cards)card.hidden=selected.dataset.view!=='all'&&card.dataset.state!==selected.dataset.view;
  panel.setAttribute('aria-labelledby',selected.id);history.replaceState(null,'','#'+selected.dataset.view);if(focus)selected.focus();
}
function reset(card){const frame=card.querySelector('iframe');frame.hidden=false;card.querySelector('.reopen').hidden=true;frame.src='/popup.html?preview_state='+card.dataset.state;}
for(const tab of tabs){tab.addEventListener('click',()=>select(tab.dataset.view));tab.addEventListener('keydown',event=>{
  const index=tabs.indexOf(tab);let next;if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft')next=(index+tabs.length-1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;
  event.preventDefault();select(tabs[next].dataset.view,true);
});}
for(const card of cards)for(const button of card.querySelectorAll('button'))button.addEventListener('click',()=>reset(card));
addEventListener('message',event=>{
  if(event.origin!==location.origin)return;const card=cards.find(card=>card.querySelector('iframe').contentWindow===event.source);if(!card)return;const frame=card.querySelector('iframe');
  if(event.data?.kind==='popup-close'){frame.hidden=true;frame.src='about:blank';card.querySelector('.reopen').hidden=false;}
});
select(location.hash.slice(1)||'all');
setInterval(async()=>{try{const next=await(await fetch('/revision',{cache:'no-store'})).text();if(revision&&next!==revision)for(const card of cards)if(!card.querySelector('iframe').hidden)reset(card);revision=next;}catch{}},1000);`;
const mockJs = `let view=new URLSearchParams(location.search).get('preview_state')||'ready';let paired=['paired','active','offline'].includes(view),active=view==='active';
const endpoint='http://127.0.0.1:59645';
let previewPrimed=false;
function primeErrorPreview(){if(previewPrimed||!['expired','denied','restricted'].includes(view))return;previewPrimed=true;const input=document.querySelector('#connection-string');input.value=endpoint+'?pin=123456';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#connection-form').requestSubmit();}
globalThis.chrome={runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getManifest:()=>({version:'__PREVIEW_VERSION__'}),sendMessage:(message,callback)=>setTimeout(()=>{
let result={ok:true};if(message.type==='VIBINK_GET_STATUS')result={ok:true,config:{baseUrl:endpoint},health:{ok:view!=='offline'},paired:paired&&view!=='offline',hasStoredSession:paired,active};
else if(message.type==='VIBINK_PAIR'){if(view==='expired')result={ok:false,error:'The PIN has expired. Ask your agent for a fresh connection string.'};else paired=true;}
else if(message.type==='VIBINK_TOGGLE_ACTIVE'){if(view==='restricted')result={ok:false,error:'Open an ordinary webpage to use the toolbar.'};else active=!active;}
else if(['VIBINK_DISCONNECT','VIBINK_FORGET_OFFLINE_SESSION'].includes(message.type)){paired=false;active=false;if(view==='offline')view='ready';}
else if(message.type==='VIBINK_FIND_TASKS')result={ok:true,tasks:[]};callback(result);if(message.type==='VIBINK_GET_STATUS')queueMicrotask(primeErrorPreview);},120)},permissions:{request:async()=>view!=='denied',contains:async()=>true}};
window.close=()=>parent.postMessage({kind:'popup-close'},location.origin);
// Same-origin preview: fit the frame before paint. Posting the height to the
// parent deferred the resize and briefly introduced scrollbars during expansion.
new ResizeObserver(()=>{const frame=window.frameElement;if(frame)frame.style.height=(Math.ceil(document.querySelector('main').getBoundingClientRect().height)+2)+'px';}).observe(document.querySelector('main'));`;

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const path = new URL(req.url, "http://127.0.0.1").pathname.slice(1);
    if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
    if (!path) { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(shell); return; }
    if (path === "preview-shell.js" || path === "preview-mock.js") { res.setHeader("Content-Type", "text/javascript; charset=utf-8"); res.end(path === "preview-shell.js" ? shellJs : mockJs.replace("__PREVIEW_VERSION__", JSON.parse(await readFile(join(root, "extension", "manifest.json"), "utf8")).version)); return; }
    if (path === "revision") {
      const stamps = await Promise.all([...files].map(file => stat(join(root, "extension", file)).then(s=>s.mtimeMs).catch(()=>0)));
      res.setHeader("Content-Type", "text/plain"); res.end(stamps.join(",")); return;
    }
    if (!files.has(path)) { res.writeHead(404); res.end(); return; }
    let content = await readFile(join(root, "extension", path), "utf8");
    if (path === "popup.html") content = content.replace('<script type="module" src="popup.js">', '<script src="/preview-mock.js"></script><script type="module" src="popup.js">');
    res.setHeader("Content-Type", `${types[path.split('.').pop()] || 'text/plain'}; charset=utf-8`);
    res.end(content);
  } catch { res.writeHead(404); res.end(); }
});
server.listen(Number(process.env.VIBINK_POPUP_PREVIEW_PORT || 4174), "127.0.0.1", () => {
  console.log(`Vibink popup preview: http://127.0.0.1:${server.address().port}/`);
});
