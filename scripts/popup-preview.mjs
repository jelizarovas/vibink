#!/usr/bin/env node
// Local UI preview only. No bridge requests, browser permissions, or pairing credentials.
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = new Set(["popup.html", "popup.css", "popup.js", "about.js", "build-info.js", "config.js", "connection-string.js", "vibink-mark.svg"]);
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml" };
const shell = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Vibink popup preview</title><style>
*{box-sizing:border-box}body{margin:0;background:#0d0a13;color:#f7f4ff;font:16px/1.5 system-ui}header{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:16px;border-bottom:1px solid #47394f}h1{font-size:18px;margin:0}label{margin-left:auto}select{font:inherit;background:#21172d;color:inherit;padding:10px;border:1px solid #746080}main{padding:24px;display:flex;justify-content:center}iframe{border:1px solid #47394f;border-radius:12px;width:402px;max-width:100%;height:560px;background:#0d0a13}p{margin:0;color:#b8b1c9;font-size:14px}button{font:inherit;padding:12px 20px;background:#7135c8;border:0;color:#fff;cursor:pointer}select:focus-visible{outline:2px solid #b79aff}@media(max-width:480px){main{padding:12px}label{margin-left:0}}
</style><header><div><h1>Vibink popup preview</h1><p>Live files. Simulated connections.</p></div><label>View <select id="state"><option value="ready">Disconnected</option><option value="paired">Connected</option><option value="active">Toolbar open</option><option value="offline">Bridge offline</option><option value="expired">PIN expired</option><option value="denied">Permission denied</option><option value="restricted">Restricted page</option></select></label></header><main><button id="reopen" hidden>Reopen popup</button><iframe title="Vibink extension popup" src="/popup.html?preview_state=ready"></iframe></main><script src="/preview-shell.js"></script></html>`;
const shellJs = `const frame=document.querySelector('iframe'),select=document.querySelector('select'),reopen=document.querySelector('#reopen');let revision='';
const show=()=>{frame.hidden=false;reopen.hidden=true;frame.src='/popup.html?preview_state='+select.value;};reopen.addEventListener('click',show);
select.addEventListener('change',show);
addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==frame.contentWindow)return;if(e.data?.kind==='popup-height')frame.style.height=Math.max(180,e.data.height)+'px';if(e.data?.kind==='popup-close'){frame.hidden=true;frame.src='about:blank';reopen.hidden=false;}});
setInterval(async()=>{try{const next=await(await fetch('/revision',{cache:'no-store'})).text();if(revision&&next!==revision&&!frame.hidden)frame.src='/popup.html?preview_state='+select.value;revision=next;}catch{}},1000);`;
const mockJs = `let view=new URLSearchParams(location.search).get('preview_state')||'ready';let paired=['paired','active','offline'].includes(view),active=view==='active';
const endpoint='http://127.0.0.1:59645';
globalThis.chrome={runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getManifest:()=>({version:'__PREVIEW_VERSION__'}),sendMessage:(message,callback)=>setTimeout(()=>{
let result={ok:true};if(message.type==='VIBINK_GET_STATUS')result={ok:true,config:{baseUrl:endpoint},health:{ok:view!=='offline'},paired:paired&&view!=='offline',hasStoredSession:paired,active};
else if(message.type==='VIBINK_PAIR'){if(view==='expired')result={ok:false,error:'The PIN has expired. Ask your agent for a fresh connection string.'};else paired=true;}
else if(message.type==='VIBINK_TOGGLE_ACTIVE'){if(view==='restricted')result={ok:false,error:'Open an ordinary webpage to use the toolbar.'};else active=!active;}
else if(['VIBINK_DISCONNECT','VIBINK_FORGET_OFFLINE_SESSION'].includes(message.type)){paired=false;active=false;if(view==='offline')view='ready';}
else if(message.type==='VIBINK_FIND_TASKS')result={ok:true,tasks:[]};callback(result);},120)},permissions:{request:async()=>view!=='denied',contains:async()=>true}};
window.close=()=>parent.postMessage({kind:'popup-close'},location.origin);
new ResizeObserver(()=>parent.postMessage({kind:'popup-height',height:Math.ceil(document.querySelector('main').getBoundingClientRect().height)+2},location.origin)).observe(document.querySelector('main'));`;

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
