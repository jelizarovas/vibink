import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { once } from "node:events";

test("dev routes serve real allowlisted sources without exposing workspace files", async () => {
  const child = spawn(process.execPath, ["scripts/popup-preview.mjs"], {
    cwd: new URL("../", import.meta.url),
    env: { ...process.env, VIBINK_POPUP_PREVIEW_PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  try {
    const address = await new Promise((resolve, reject) => {
      let output = "";
      const timer = setTimeout(() => reject(new Error("Preview did not start")), 5000);
      child.on("error", error => { clearTimeout(timer); reject(error); });
      child.on("exit", code => { clearTimeout(timer); reject(new Error(`Preview exited: ${code}`)); });
      child.stdout.on("data", chunk => {
        output += chunk;
        const match = output.match(/http:\/\/127\.0\.0\.1:\d+/);
        if (match) { clearTimeout(timer); resolve(match[0]); }
      });
    });
    for (const route of ["/", "/popup", "/toolbar", "/website"]) {
      const response = await fetch(address + route);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const html = await response.text();
      assert.match(html, /aria-label="Preview surfaces"/);
      assert.match(html, /aria-current="page"/);
    }
    for (const [route, file] of [["/site/index.html", "docs/index.html"], ["/site/assets/vibink-demo.png", "docs/assets/vibink-demo.png"], ["/extension/content.js", "extension/content.js"]]) {
      const response = await fetch(address + route);
      assert.equal(response.status, 200);
      const original=await readFile(new URL("../" + file, import.meta.url));
      const actual=Buffer.from(await response.arrayBuffer());
      if(route==="/extension/content.js"){
        assert.equal(original.includes("__VIBINK_PREVIEW__"),false,"fixture setup hooks never enter packaged source");
        const stripped=actual.toString().replace("globalThis.__VIBINK_PREVIEW__ = { requestCopy: element => copyPreview.request(element), selectAt: chooseTarget, enableErrors: () => toggleDiagnostics(true) }; ","");
        assert.equal(stripped,original.toString());
      }else assert.deepEqual(actual,original);
    }
    for (const path of ["/.git/config", "/package.json", "/site/../README.md", "/site/%2e%2e/AGENTS.md", "/extension/background.js", "/dev/../../bridge/vibink-bridge.mjs"]) {
      assert.equal((await fetch(address + path)).status, 404, path);
    }
    assert.equal((await fetch(address + "/popup", { method: "POST" })).status, 405);
    const popup = await (await fetch(address + "/popup.html")).text();
    assert.ok(popup.indexOf('/preview-mock.js') < popup.indexOf('src="popup.js"'));
  } finally {
    if (child.exitCode === null) { child.kill(); await once(child, "exit"); }
  }
});
