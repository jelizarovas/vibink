import { spawn } from "node:child_process";
import { join } from "node:path";

function rpcClient(child) {
  let buffer = "";
  let sequence = 0;
  const pending = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    buffer += chunk;
    for (let index; (index = buffer.indexOf("\n")) !== -1;) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (!line) continue;
      let message;
      try { message = JSON.parse(line); } catch { continue; }
      const waiter = pending.get(message.id);
      if (!waiter) continue;
      pending.delete(message.id);
      clearTimeout(waiter.timer);
      if (message.error) waiter.reject(new Error(message.error.message));
      else waiter.resolve(message.result);
    }
  });
  child.once("exit", () => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error("Isolated bridge exited."));
    }
    pending.clear();
  });
  const rpc = async (method, params = {}) => {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { pending.delete(id); reject(new Error(`Bridge request timed out: ${method}`)); }, 10000);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  };
  const raw = async (name, args = {}) => {
    const result = await rpc("tools/call", { name, arguments: args });
    if (result.isError) throw new Error(`Bridge rejected ${name}: ${result.content?.[0]?.text}`);
    return result;
  };
  return Object.assign(async (name, args = {}) => JSON.parse((await raw(name, args)).content[0].text), { rpc, raw });
}

export async function startBridge(extensionId, project, artifacts, onSpawn) {
  const child = spawn(process.execPath, [join(project, "bridge", "vibink-bridge.mjs")], {
    cwd: project,
    env: { ...process.env, LOCALAPPDATA: join(artifacts, "appdata"), VIBINK_EXTENSION_ID: extensionId, VIBINK_EXTENSION_IDS: "", VIBINK_HOST: "127.0.0.1" },
    stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  onSpawn(child);
  const tool = rpcClient(child);
  child.stderr.setEncoding("utf8");
  const baseUrl = await new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error(`Isolated bridge did not start in 10 seconds. ${output.slice(-500)}`)), 10000);
    child.stderr.on("data", (chunk) => {
      output = (output + chunk).slice(-8000);
      const match = output.match(/Bridge listening on (http:\/\/[^\s]+)/);
      if (match) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once("error", (error) => { clearTimeout(timer); reject(error); });
    child.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Isolated bridge exited at startup: ${code}`)); });
  });
  return { baseUrl, tool };
}
