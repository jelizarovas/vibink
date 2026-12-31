#!/usr/bin/env node
// Local UI preview only. No bridge requests, browser permissions, or pairing credentials.
import { createServer } from "node:http";
import { readFile, stat, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { previewShell } from "./dev-preview/shell.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = new Set(["popup.html", "popup.css", "popup.js", "about.js", "build-info.js", "config.js", "shared-network.js", "connection-string.js", "vibink-mark.svg"]);
const types = { html: "text/html", css: "text/css", js: "text/javascript", svg: "image/svg+xml", png: "image/png" };
const mockJs = `let view=new URLSearchParams(location.search).get('preview_state')||'ready';let paired=['paired','active','offline'].includes(view),active=view==='active';
const endpoint='http://127.0.0.1:59645';
let previewPrimed=false;
function primeErrorPreview(){if(previewPrimed||!['expired','denied','restricted'].includes(view))return;previewPrimed=true;const input=document.querySelector('#connection-string');input.value=endpoint+'?pin=123456';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('#connection-form').requestSubmit();}
globalThis.chrome={storage:globalThis.previewStorage,runtime:{id:'abcdefghijklmnopabcdefghijklmnop',getManifest:()=>({version:'__PREVIEW_VERSION__'}),sendMessage:(message,callback)=>setTimeout(()=>{
let result={ok:true};if(message.type==='VIBINK_GET_STATUS')result={ok:true,config:{baseUrl:endpoint},health:{ok:view!=='offline'},paired:paired&&view!=='offline',hasStoredSession:paired,active};
else if(message.type==='VIBINK_PAIR'){if(view==='expired')result={ok:false,error:'The PIN has expired. Ask your agent for a fresh connection string.'};else paired=true;}
else if(message.type==='VIBINK_TOGGLE_ACTIVE'){if(view==='restricted')result={ok:false,error:'Open an ordinary webpage to use the toolbar.'};else active=!active;}
else if(['VIBINK_DISCONNECT','VIBINK_FORGET_OFFLINE_SESSION'].includes(message.type)){paired=false;active=false;if(view==='offline')view='ready';}
else if(message.type==='VIBINK_FIND_TASKS')result={ok:true,tasks:[]};callback(result);if(message.type==='VIBINK_GET_STATUS')queueMicrotask(primeErrorPreview);},120)},permissions:{request:async()=>view!=='denied',contains:async()=>true}};
window.close=()=>parent.postMessage({kind:'popup-close'},location.origin);
window.addEventListener('load',()=>{if(view==='settings')document.querySelector('#toggle-settings').click();});
// Same-origin preview: fit the frame before paint. Posting the height to the
// parent deferred the resize and briefly introduced scrollbars during expansion.
new ResizeObserver(()=>{const frame=window.frameElement;if(frame)frame.style.height=(Math.ceil(document.querySelector('main').getBoundingClientRect().height)+2)+'px';}).observe(document.querySelector('main'));`;

const extensionAssets = new Set([...files, "compat.js", "lifecycle.js", "selection.js", "performance.js", "review.js", "walkthrough.js", "copy-preview.js", "capture-controls.js", "viewport-controls.js", "ink-anchors.js", "camera-layout.js", "video-controls.js", "content.js"]);
const siteAssets = new Set(["index.html", "site.css", "site.js", "vibink-mark.svg", "assets/vibink-demo.png"]);
const devAssets = new Set(["shell.css", "shell.js", "toolbar-mock.js", "toolbar-start.js", "settings-mock.js"]);
async function revision() {
  const watched = [...extensionAssets].map(file => join(root, "extension", file));
  watched.push(...[...siteAssets].map(file => join(root, "docs", file)));
  watched.push(...(await readdir(join(root, "scripts", "dev-preview"))).map(file => join(root, "scripts", "dev-preview", file)));
  return (await Promise.all(watched.map(file => stat(file).then(s => s.mtimeMs).catch(() => 0)))).join(",");
}
const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const path = new URL(req.url, "http://127.0.0.1").pathname.slice(1);
    if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
    if (["", "popup", "toolbar", "website"].includes(path)) { res.setHeader("Content-Type", "text/html; charset=utf-8"); res.end(previewShell(path || "popup")); return; }
    if (["popup/", "toolbar/", "website/"].includes(path)) { res.writeHead(302, { Location: "/" + path.slice(0, -1) }); res.end(); return; }
    if (path === "preview-mock.js") { res.setHeader("Content-Type", "text/javascript; charset=utf-8"); res.end(mockJs.replace("__PREVIEW_VERSION__", JSON.parse(await readFile(join(root, "extension", "manifest.json"), "utf8")).version)); return; }
    if (path === "revision") {
      res.setHeader("Content-Type", "text/plain"); res.end(await revision()); return;
    }
    let asset;
    if (path === "toolbar-frame") asset = join(root, "scripts", "dev-preview", "toolbar.html");
    else if (path.startsWith("dev/") && devAssets.has(path.slice(4))) asset = join(root, "scripts", "dev-preview", path.slice(4));
    else if (path.startsWith("site/") && siteAssets.has(path.slice(5))) asset = join(root, "docs", path.slice(5));
    else if (path.startsWith("extension/") && extensionAssets.has(path.slice(10))) asset = join(root, "extension", path.slice(10));
    if (asset) {
      res.setHeader("Content-Type", types[asset.split('.').pop()] || "application/octet-stream");
      if(path === "extension/content.js") {
        // Fixture-only setup hooks; never written to extension/ or packaged output.
        const source=await readFile(asset,"utf8");
        res.end(source.replace("globalThis.__VIBINK__ = {", "globalThis.__VIBINK_PREVIEW__ = { requestCopy: element => copyPreview.request(element), selectAt: chooseTarget, enableErrors: () => toggleDiagnostics(true) }; globalThis.__VIBINK__ = {")); return;
      }
      res.end(await readFile(asset)); return;
    }
    if (!files.has(path)) { res.writeHead(404); res.end(); return; }
    let content = await readFile(join(root, "extension", path), "utf8");
    if (path === "popup.html") content = content.replace('<script type="module" src="popup.js">', '<script src="/dev/settings-mock.js"></script><script src="/preview-mock.js"></script><script type="module" src="popup.js">');
    res.setHeader("Content-Type", `${types[path.split('.').pop()] || 'text/plain'}; charset=utf-8`);
    res.end(content);
  } catch { res.writeHead(404); res.end(); }
});
server.listen(Number(process.env.VIBINK_POPUP_PREVIEW_PORT || 4174), "127.0.0.1", () => {
  console.log(`Vibink dev preview: http://127.0.0.1:${server.address().port}/`);
});
