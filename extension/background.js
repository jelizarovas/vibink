import { isPrivateHostname } from "./shared-network.js";
import "./compat.js";
import "./camera-layout.js";
import "./lifecycle.js";
import { DEFAULT_BRIDGE_URL, TASK_DIRECTORY_URL } from "./config.js";
import { createRecordingController } from "./recording-controller.js";
import { createViewportController } from "./viewport-controller.js";

const {
  createSerialQueue,
  sameCredential,
  sameOwner,
  pageOrigin,
  canRestorePage,
} = globalThis.__VIBINK_LIFECYCLE__;
const { createAbortTimeout } = globalThis.__VIBINK_COMPAT__;
const BRIDGE_CONFIG_KEY = "vibink.bridge";
const BRIDGE_SESSION_KEY = "vibink.session";
const ACTIVE_PAGE_KEY = "vibink.activePage";
const ACTIVATION_EPOCH_KEY = "vibink.activationEpoch";
const ACTION_ERROR_KEY = "vibink.actionError";
const SELECTED_TASK_KEY = "vibink.selectedTask";
const POPUP_PATH = "popup.html";
const ALLOWED_PATHS = new Set(["/health", "/pair", "/disconnect", "/feedback", "/browser/state", "/browser/request", "/browser/walkthrough"]);
const runActivationTransition = createSerialQueue();
const runSessionTransition = createSerialQueue();
const runSessionStorageTransition = createSerialQueue();
const runActionTransition = createSerialQueue();
const runNavigationTransition = createSerialQueue();
let disconnecting = false;
let tabActivationRevision = 0;
const viewport = createViewportController();
const recording = createRecordingController({ assertActivePage: assertMediaPage, getBridgeSession, viewport });

function normalizeBridgeUrl(input) {
  let url;
  try {
    url = new URL(String(input || DEFAULT_BRIDGE_URL));
  } catch {
    throw new Error("Enter a valid local bridge URL.");
  }
  if (url.protocol !== "http:" || !isPrivateHostname(url.hostname)) {
    throw new Error("Vibink accepts only HTTP URLs on localhost or a private network.");
  }
  url.pathname = "";
  url.search = "";
  url.hash = "";
  return url.origin;
}

async function getBridgeConfig() {
  const stored = await chrome.storage.local.get(BRIDGE_CONFIG_KEY);
  const baseUrl = normalizeBridgeUrl(stored[BRIDGE_CONFIG_KEY]?.baseUrl || DEFAULT_BRIDGE_URL);
  const selected = (await chrome.storage.session.get(SELECTED_TASK_KEY))[SELECTED_TASK_KEY];
  return { baseUrl, taskId: selected?.baseUrl === baseUrl ? selected.taskId : null };
}

async function taskJson(url) {
  const timeout = createAbortTimeout(1800);
  try {
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
      body: "{}", cache: "no-store", redirect: "error", signal: timeout.signal });
    if (!response.ok) throw new Error("Local task discovery is unavailable. You can use the connection address below.");
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 16384) throw new Error("Local task response is too large.");
        chunks.push(value);
      }
    } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(bytes));
  } finally { timeout.cleanup(); }
}

async function findLocalTasks() {
  const result = await taskJson(`${TASK_DIRECTORY_URL}/tasks`);
  if (!result.ok || !Array.isArray(result.tasks) || result.tasks.length > 32) throw new Error("Invalid local task list.");
  const tasks = result.tasks.filter((task) => /^[a-f0-9]{32}$/.test(task?.taskId)
    && /^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(task?.baseUrl)
    && Number.isFinite(task.expiresAt) && task.expiresAt > Date.now() && task.expiresAt <= Date.now() + 20000)
    .map((task) => ({ taskId: task.taskId, baseUrl: normalizeBridgeUrl(task.baseUrl),
      label: `Task ${task.taskId.slice(0, 6)}`, expiresAt: task.expiresAt }));
  return { ok: true, tasks };
}

async function verifySelectedTask(baseUrl, taskId) {
  if (!taskId) return;
  if (!/^[a-f0-9]{32}$/.test(taskId) || !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/.test(baseUrl)) {
    throw new Error("Select a local task again.");
  }
  const health = await taskJson(`${baseUrl}/health`);
  if (health?.ok !== true || health.name !== "vibink" || health.taskId !== taskId) {
    throw new Error("That task has stopped or changed. Find and select the task again.");
  }
}

function withSessionLock(task) {
  return runSessionTransition(task);
}

function withSessionStorageLock(task) {
  return runSessionStorageTransition(task);
}

function readStoredBridgeSession() {
  return withSessionStorageLock(async () => {
    const stored = await chrome.storage.session.get(BRIDGE_SESSION_KEY);
    return stored[BRIDGE_SESSION_KEY] || null;
  });
}

async function getBridgeSession({ syncAction = true } = {}) {
  const session = await readStoredBridgeSession();
  if (!session?.token || !session?.sessionId) return null;
  if (!Number.isFinite(Number(session.expiresAt)) || Number(session.expiresAt) <= Date.now()) {
    await clearLocalSessionBoundary(session.token, { syncAction });
    return null;
  }
  return session;
}

function storeBridgeSession(session) {
  return withSessionStorageLock(() => chrome.storage.session.set({ [BRIDGE_SESSION_KEY]: session }));
}

function clearBridgeSession(expectedToken) {
  if (!expectedToken) return Promise.resolve(false);
  return withSessionStorageLock(async () => {
    const stored = await chrome.storage.session.get(BRIDGE_SESSION_KEY);
    const current = stored[BRIDGE_SESSION_KEY];
    if (!sameCredential(current, expectedToken)) return false;
    await chrome.storage.session.remove(BRIDGE_SESSION_KEY);
    return true;
  });
}

async function clearLocalSessionBoundary(expectedToken, { syncAction = true } = {}) {
  if (!expectedToken) return false;
  const active = await withSessionStorageLock(async () => {
    const stored = await chrome.storage.session.get(BRIDGE_SESSION_KEY);
    const current = stored[BRIDGE_SESSION_KEY];
    if (!sameCredential(current, expectedToken)) return false;
    await chrome.storage.session.remove(BRIDGE_SESSION_KEY);
    return takeActivePage();
  });
  if (active === false) return false;
  if (active) { await recording.stop(active); await viewport.stop(active.tabId); }
  if (active) {
    void chrome.tabs.sendMessage(active.tabId, {
      type: "VIBINK_DISABLE",
      clearPageState: true,
      pageInstanceId: active.pageInstanceId,
      activationEpoch: active.activationEpoch,
    }).catch(() => undefined);
  }
  if (syncAction) await syncActionMode();
  return true;
}

async function getActivePage() {
  const stored = await chrome.storage.session.get(ACTIVE_PAGE_KEY);
  const active = stored[ACTIVE_PAGE_KEY];
  if (
    !Number.isInteger(active?.tabId)
    || !active?.pageInstanceId
    || !Number.isSafeInteger(active?.activationEpoch)
  ) return null;
  return active;
}

async function setActivePage(active) {
  if (!active) {
    await chrome.storage.session.remove(ACTIVE_PAGE_KEY);
    return;
  }
  await chrome.storage.session.set({ [ACTIVE_PAGE_KEY]: active });
}

function safeActionError(error) {
  const message = String(error?.message || error || "");
  if (message.includes("not reachable")) {
    return "The Vibink bridge is offline. Check the task endpoint, then reconnect.";
  }
  if (message.includes("Pair Vibink") || message.includes("session")) {
    return "Connect Vibink to this Codex task before opening the toolbar.";
  }
  if (message.includes("regular HTTP") || message.includes("Cannot access")) {
    return "Vibink can open only on a regular HTTP or HTTPS webpage.";
  }
  return "Vibink could not open on this page. Check the connection and try again.";
}

async function readActionError() {
  const stored = await chrome.storage.session.get(ACTION_ERROR_KEY);
  return stored[ACTION_ERROR_KEY]?.message || "";
}

function withActionLock(task) {
  return runActionTransition(task);
}

function clearActionError() {
  return withActionLock(clearActionErrorLocked);
}

async function clearActionErrorLocked() {
  await chrome.storage.session.remove(ACTION_ERROR_KEY);
}

const actionIconPaths = { 16:"vibink-icon-16.png", 32:"vibink-icon-32.png", 48:"vibink-icon-48.png", 128:"vibink-icon-128.png" };
const statusIconCache = new Map();
async function actionStatusIcon(status) {
  if (!statusIconCache.has(status)) {
    const pending = Promise.all(Object.entries(actionIconPaths).map(async ([key, file]) => {
      const size = Number(key);
      const bitmap = await createImageBitmap(await (await fetch(chrome.runtime.getURL(file))).blob());
      try {
        const canvas = new OffscreenCanvas(size, size), context = canvas.getContext("2d");
        // Tuck the dot against the tile's top-right corner, clear of the white mark.
        context.drawImage(bitmap, 0, size * .125, size * .875, size * .875);
        context.fillStyle = status === "active" ? "#22c55e" : "#f59e0b";
        context.beginPath(); context.arc(size * .855, size * .145, size * .105, 0, Math.PI * 2); context.fill();
        return [key, context.getImageData(0, 0, size, size)];
      } finally { bitmap.close(); }
    })).then(Object.fromEntries).catch(error => { statusIconCache.delete(status); throw error; });
    statusIconCache.set(status, pending);
  }
  return statusIconCache.get(status);
}

async function setActionStatus(tabId, status = null) {
  await chrome.action.setBadgeText({ tabId, text:"" });
  if (!status) await chrome.action.setIcon({ tabId, path:actionIconPaths });
  else await chrome.action.setIcon({ tabId, imageData:await actionStatusIcon(status) });
}

async function setActionForOpenTabs({ popup, title, clearBadge = false }) {
  const tabs = await chrome.tabs.query({}).catch(() => []);
  const tabIds = new Set(tabs.map(tab => tab.id).filter(Number.isInteger));
  await Promise.all([...tabIds].map(async (tabId) => {
    await chrome.action.setPopup({ tabId, popup }).catch(() => undefined);
    await chrome.action.setTitle({ tabId, title }).catch(() => undefined);
    if (clearBadge) {
      await setActionStatus(tabId).catch(() => undefined);
    }
  }));
  return tabIds;
}

function setUnpairedActionMode() {
  return withActionLock(() => setUnpairedActionModeLocked());
}

async function setUnpairedActionModeLocked() {
  await chrome.action.setPopup({ popup: POPUP_PATH });
  await chrome.action.setTitle({ title: "Connect Vibink" });
  await setActionForOpenTabs({
    popup: POPUP_PATH,
    title: "Connect Vibink",
    clearBadge: true,
  });
}

function syncActionMode() {
  return withActionLock(() => syncActionModeLocked());
}

async function syncActionModeLocked() {
  const [session, actionError] = await Promise.all([
    getBridgeSession({ syncAction: false }),
    readActionError(),
  ]);
  const active = session ? await getActivePage() : null;
  if (!session) {
    await setUnpairedActionModeLocked();
    return;
  }

  if (actionError) {
    await chrome.action.setPopup({ popup: POPUP_PATH });
    await chrome.action.setTitle({ title: "Vibink needs attention" });
    await setActionForOpenTabs({
      popup: POPUP_PATH,
      title: "Vibink needs attention",
      clearBadge: true,
    });
    return;
  }

  await chrome.action.setPopup({ popup: "" });
  await chrome.action.setTitle({ title: "Open Vibink toolbar" });
  const openTabs = await setActionForOpenTabs({
    popup: "",
    title: "Open Vibink toolbar",
    clearBadge: true,
  });
  if (active && openTabs.has(active.tabId)) {
    await chrome.action.setPopup({ tabId: active.tabId, popup: POPUP_PATH }).catch(() => undefined);
    await chrome.action.setTitle({
      tabId: active.tabId,
      title: "Manage Vibink — toolbar is open",
    }).catch(() => undefined);
    await setActionStatus(active.tabId, "active").catch(() => undefined);
  }
}

function showActionRecovery(tab, error) {
  return withActionLock(() => showActionRecoveryLocked(tab, error));
}

async function showActionRecoveryLocked(tab, error) {
  const message = safeActionError(error);
  await chrome.storage.session.set({
    [ACTION_ERROR_KEY]: {
      message,
      at: Date.now(),
      tabId: Number.isInteger(tab?.id) ? tab.id : null,
    },
  });
  await chrome.action.setPopup({ popup: POPUP_PATH });
  await chrome.action.setTitle({ title: "Vibink needs attention" });
  const openTabs = await setActionForOpenTabs({
    popup: POPUP_PATH,
    title: "Vibink needs attention",
    clearBadge: true,
  });
  if (openTabs.has(tab?.id)) {
    await chrome.action.setPopup({ tabId: tab.id, popup: POPUP_PATH }).catch(() => undefined);
    await chrome.action.setTitle({ tabId: tab.id, title: "Vibink needs attention" }).catch(() => undefined);
    await setActionStatus(tab.id, "attention").catch(() => undefined);
  }
  if (typeof chrome.action.openPopup === "function") {
    await chrome.action.openPopup(
      Number.isInteger(tab?.windowId) ? { windowId: tab.windowId } : undefined,
    ).catch(() => undefined);
  }
}

async function nextActivationEpoch(currentEpoch = 0) {
  const stored = await chrome.storage.session.get(ACTIVATION_EPOCH_KEY);
  const previous = Number(stored[ACTIVATION_EPOCH_KEY] || 0);
  const next = Math.max(Date.now(), previous + 1, Number(currentEpoch || 0) + 1);
  await chrome.storage.session.set({ [ACTIVATION_EPOCH_KEY]: next });
  return next;
}

function assertAllowedBridgePath(pathname) {
  const path = String(pathname || "");
  if (ALLOWED_PATHS.has(path)) return path;
  throw new Error("Unsupported Vibink bridge request.");
}

function withActivationLock(task) {
  return runActivationTransition(task);
}

function takeActivePage() {
  return withActivationLock(async () => {
    const active = await getActivePage();
    if (active) await setActivePage(null);
    return active;
  });
}

function takeActivePageIfMatches(expected) {
  return withActivationLock(async () => {
    const current = await getActivePage();
    if (!sameOwner(current, expected)) return null;
    await setActivePage(null);
    return current;
  });
}

async function bridgeFetch(pathname, options = {}) {
  const path = assertAllowedBridgePath(pathname);
  const { baseUrl } = await getBridgeConfig();
  const session = await getBridgeSession();
  let body = options.body;
  if (["/browser/state", "/browser/request"].includes(path) && (options.method || "GET") === "POST") {
    if (!session) throw new Error("Pair Vibink with the local bridge first.");
    body = {
      ...(body && typeof body === "object" ? body : {}),
      sessionId: session.sessionId,
    };
  }
  const headers = new Headers({ Accept: "application/json" });
  if (body !== undefined) headers.set("Content-Type", "application/json");
  if (session?.token && path !== "/pair") headers.set("Authorization", `Bearer ${session.token}`);

  let response;
  let timeout;
  try {
    timeout = createAbortTimeout(options.timeoutMs || 4000);
    response = await fetch(`${baseUrl}${path}`, {
      method: options.method || "GET",
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: timeout.signal,
    });
  } catch {
    timeout?.cleanup();
    throw new Error("The local Vibink bridge is not reachable.");
  }

  try {
    if (response.status === 401 && path !== "/pair" && session?.token) {
      await clearLocalSessionBoundary(session.token);
    }
    if (options.responseType === "dataUrl") {
      if (!response.ok) throw new Error(`Bridge request failed (${response.status}).`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      let binary = "";
      for (let index = 0; index < bytes.length; index += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
      }
      return { ok: true, dataUrl: `data:${response.headers.get("content-type") || "application/octet-stream"};base64,${btoa(binary)}` };
    }

    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = { error: "The bridge returned an unreadable response." };
      }
    }
    if (!response.ok) {
      if ([404, 405].includes(response.status) && ["/health", "/feedback"].includes(path)) {
        const error = new Error("This Codex task is running an older Vibink bridge. Start a fresh Codex task, then check its address again.");
        error.status = response.status;
        throw error;
      }
      const error = new Error(data.error || `Bridge request failed (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  } finally {
    timeout.cleanup();
  }
}

function configureBridge(baseUrl, taskId = null) {
  return withSessionLock(() => configureBridgeLocked(baseUrl, taskId));
}

async function configureBridgeLocked(baseUrl, taskId = null) {
  const normalized = normalizeBridgeUrl(baseUrl);
  const originPattern = `${normalized}/*`;
  const permitted = await chrome.permissions.contains({ origins: [originPattern] });
  if (!permitted) throw new Error("Allow access to this private bridge address first.");
  await verifySelectedTask(normalized, taskId);
  const current = await getBridgeConfig();
  if (current.baseUrl === normalized && current.taskId === taskId) return { ok: true, baseUrl: normalized, unchanged: true };
  disconnecting = true;
  try {
    await disableActiveOverlay(true);
    const session = await getBridgeSession();
    if (session) {
      try {
        await bridgeFetch("/disconnect", { method: "POST", body: {}, timeoutMs: 3000 });
      } catch (error) {
        if (error.status !== 401) {
          throw new Error(
            `The existing bridge session could not be revoked, so the address was not changed. Retry Disconnect: ${error.message}`,
          );
        }
      }
      await clearBridgeSession(session.token);
    }
    await chrome.storage.local.set({ [BRIDGE_CONFIG_KEY]: { baseUrl: normalized } });
    if (taskId) await chrome.storage.session.set({ [SELECTED_TASK_KEY]: { baseUrl: normalized, taskId } });
    else await chrome.storage.session.remove(SELECTED_TASK_KEY);
    await clearActionError();
  } finally {
    await takeActivePage();
    disconnecting = false;
    await syncActionMode();
  }
  return { ok: true, baseUrl: normalized };
}

function pairBridge(pin) {
  return withSessionLock(() => pairBridgeLocked(pin));
}

async function pairBridgeLocked(pin) {
  const pairingPin = String(pin ?? "").trim();
  if (!/^[0-9]{6}$/.test(pairingPin)) {
    throw new Error("Enter the six-digit PIN from Codex.");
  }
  const config = await getBridgeConfig();
  await verifySelectedTask(config.baseUrl, config.taskId);
  disconnecting = true;
  try {
    await disableActiveOverlay(true, { requireBridgeClear: true });
    await takeActivePage();
    const result = await bridgeFetch("/pair", {
      method: "POST",
      body: { pin: pairingPin, ...(config.taskId ? { taskId: config.taskId } : {}) },
    });
    const expiresInMs = Number(result.expiresInMs);
    if (!Number.isFinite(expiresInMs) || expiresInMs <= 0) {
      throw new Error("The bridge returned an invalid session lifetime.");
    }
    await storeBridgeSession({
      token: result.token,
      sessionId: result.sessionId,
      pairedAt: Date.now(),
      expiresAt: Date.now() + expiresInMs,
    });
    await clearActionError();
    return { ok: true, sessionId: result.sessionId };
  } finally {
    disconnecting = false;
    await syncActionMode();
  }
}

async function registerActivePage(sender, pageInstanceId, enabled, activationEpoch, restoreOwner = null) {
  const tabId = sender.tab?.id;
  const instanceId = String(pageInstanceId || "");
  if (!Number.isInteger(tabId) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(instanceId)) {
    throw new Error("Vibink could not identify this page instance.");
  }
  if (disconnecting && enabled) throw new Error("Vibink is disconnecting. Try again in a moment.");
  if (!enabled) {
    const active = await getActivePage();
    if (active?.tabId === tabId && active.pageInstanceId === instanceId && active.activationEpoch === Number(activationEpoch)) { await recording.stop(); await viewport.stop(tabId); }
  }
  const transitionActivePage = () => withActivationLock(async () => {
    if (disconnecting && enabled) throw new Error("Vibink is disconnecting. Try again in a moment.");
    const current = await getActivePage();
    if (enabled && restoreOwner && !canRestorePage(current, { ...restoreOwner, tabId }, sender.url || sender.tab?.url)) {
      return { result: { ok: true, active: false, ignored: true }, previous: null };
    }
    if (!enabled) {
      if (sameOwner(current, {
        tabId,
        pageInstanceId: instanceId,
        activationEpoch: Number(activationEpoch),
      })) {
        await setActivePage(null);
      }
      return { result: { ok: true, active: false }, previous: null };
    }
    if (current?.tabId === tabId && current.pageInstanceId === instanceId && !current.navigationPending) {
      return {
        result: { ok: true, active: true, activationEpoch: current.activationEpoch },
        previous: null,
      };
    }
    const nextEpoch = await nextActivationEpoch(current?.activationEpoch);
    await setActivePage({
      tabId,
      pageInstanceId: instanceId,
      activationEpoch: nextEpoch,
      activatedAt: Date.now(),
      origin: pageOrigin(sender.url || sender.tab?.url),
    });
    return {
      result: { ok: true, active: true, activationEpoch: nextEpoch },
      previous: current,
    };
  });
  const transition = enabled
    ? await withSessionStorageLock(async () => {
      const stored = await chrome.storage.session.get(BRIDGE_SESSION_KEY);
      const session = stored[BRIDGE_SESSION_KEY];
      const expiresAt = Number(session?.expiresAt);
      if (
        !session?.token
        || !session?.sessionId
        || !Number.isFinite(expiresAt)
        || expiresAt <= Date.now()
      ) {
        return { sessionUnavailable: true, expiredToken: session?.token || null };
      }
      return transitionActivePage();
    })
    : await transitionActivePage();
  if (transition.sessionUnavailable) {
    if (transition.expiredToken) await clearLocalSessionBoundary(transition.expiredToken);
    throw new Error("Pair Vibink with the local bridge first.");
  }
  if (transition.previous && await getBridgeSession()) {
    await recording.stop();
    await clearBridgeStateForOwner(transition.previous);
  }
  if (transition.previous && transition.previous.tabId !== tabId) {
    await viewport.stop(transition.previous.tabId);
    try {
      await chrome.tabs.sendMessage(transition.previous.tabId, {
        type: "VIBINK_DISABLE",
        clearPageState: true,
        pageInstanceId: transition.previous.pageInstanceId,
        activationEpoch: transition.previous.activationEpoch,
      });
    } catch {
      // A closed or navigating tab has no live overlay to disable.
    }
  }
  await clearActionError();
  await syncActionMode();
  return transition.result;
}

async function assertActivePage(sender, pageInstanceId, activationEpoch) {
  const active = await getActivePage();
  if (!sameOwner(active, {
    tabId: sender.tab?.id,
    pageInstanceId: String(pageInstanceId || ""),
    activationEpoch: Number(activationEpoch),
  })) {
    throw new Error("This is not the active Vibink page. Reopen Vibink on this tab.");
  }
  return active;
}

async function bridgeRequest(message, sender) {
  if (message.path === "/browser/state" || message.path === "/browser/request" || message.path === "/browser/walkthrough" || message.path === "/feedback") {
    await assertActivePage(sender, message.pageInstanceId, message.activationEpoch);
  }
  return bridgeFetch(message.path, message.options);
}

async function clearBridgeStateForOwner(active) {
  if (!(await getBridgeSession())) return null;
  try {
    const cleared = await bridgeFetch("/browser/state", {
      method: "POST",
      body: {
        enabled: false,
        pageInstanceId: active.pageInstanceId,
        activationEpoch: active.activationEpoch,
        sequence: Number.MAX_SAFE_INTEGER,
        contextRevision: Number.MAX_SAFE_INTEGER,
      },
      timeoutMs: 1800,
    });
    return cleared.ignoredAsStale
      ? new Error("The bridge has a newer active page context.")
      : null;
  } catch (error) {
    return error.status === 401 ? null : error;
  }
}

async function disableActiveOverlay(clearPageState = false, { requireBridgeClear = false } = {}) {
  await recording.stop();
  const active = await takeActivePage();
  if (!active) return null;
  await viewport.stop(active.tabId).catch(() => console.warn("Vibink could not release the preview. Close Chrome’s debugging notice."));
  const bridgeClearError = await clearBridgeStateForOwner(active);
  try {
    await chrome.tabs.sendMessage(active.tabId, {
      type: "VIBINK_DISABLE",
      clearPageState,
      pageInstanceId: active.pageInstanceId,
      activationEpoch: active.activationEpoch,
    });
  } catch {
    // The paired tab may already be closed or navigating.
  }
  if (requireBridgeClear && bridgeClearError) {
    throw new Error(
      `The previous Vibink page could not be cleared, so pairing was cancelled: ${bridgeClearError.message}`,
    );
  }
  await syncActionMode();
  return active;
}

function disconnectBridge(expectedOwner = null) {
  return withSessionLock(() => disconnectBridgeLocked(expectedOwner));
}

function forgetOfflineBridgeSession() {
  return withSessionLock(() => forgetOfflineBridgeSessionLocked());
}

async function forgetOfflineBridgeSessionLocked() {
  disconnecting = true;
  try {
    const session = await getBridgeSession();
    if (!session) return { ok: true, forgotten: false, revocationConfirmed: false };

    try {
      await bridgeFetch("/health", { method: "POST", body: {}, timeoutMs: 1800 });
      throw new Error("The Vibink bridge is reachable. Use Disconnect so its session is revoked first.");
    } catch (error) {
      if (error.status || error.message !== "The local Vibink bridge is not reachable.") throw error;
    }

    await disableActiveOverlay(true);
    const forgotten = await clearBridgeSession(session.token);
    await takeActivePage();
    await clearActionError();
    return { ok: true, forgotten, revocationConfirmed: false };
  } finally {
    disconnecting = false;
    await syncActionMode();
  }
}

async function disconnectBridgeLocked(expectedOwner = null) {
  disconnecting = true;
  try {
    if (expectedOwner) {
      const active = await takeActivePageIfMatches(expectedOwner);
      if (!active) return { ok: true, ignored: true };
      await clearBridgeStateForOwner(active);
      try {
        await chrome.tabs.sendMessage(active.tabId, {
          type: "VIBINK_DISABLE",
          clearPageState: true,
          pageInstanceId: active.pageInstanceId,
          activationEpoch: active.activationEpoch,
        });
      } catch {
        // A removed tab has no live overlay to clear.
      }
    } else {
      await disableActiveOverlay(true);
    }
    const session = await getBridgeSession();
    if (session) {
      try {
        await bridgeFetch("/disconnect", { method: "POST", body: {}, timeoutMs: 3000 });
      } catch (error) {
        if (error.status !== 401) {
          throw new Error(
            `The local page was cleared, but bridge revocation was not confirmed. The session credential was kept so Disconnect can be retried: ${error.message}`,
          );
        }
      }
      await clearBridgeSession(session.token);
    }
    await clearActionError();
    return { ok: true };
  } finally {
    if (!expectedOwner) await takeActivePage();
    disconnecting = false;
    await syncActionMode();
  }
}

async function clearActivePageIfMatches(expected) {
  if (!await takeActivePageIfMatches(expected)) return false;
  await viewport.stop(expected.tabId);
  return true;
}

async function clearActivePageForNavigation(tabId) {
  const active = await withActivationLock(async () => {
    const current = await getActivePage();
    if (current?.tabId !== tabId) return null;
    await setActivePage({ ...current, navigationPending: true });
    return current;
  });
  if (!active) return;
  await recording.stop();
  try {
    await clearBridgeStateForOwner(active);
  } finally {
    await syncActionMode();
  }
}

async function restoreActivePageAfterNavigation(tabId) {
  const active = await getActivePage();
  if (active?.tabId !== tabId || !active.navigationPending) return;
  try {
    const target = await chrome.tabs.get(tabId);
    await viewport.navigation(tabId,target.url);
    if (target.status === "loading") return;
    if (!canRestorePage(active, active, target.url) || !(await getBridgeSession())) {
      await clearActivePageIfMatches(active);
      return;
    }
    // Idempotent enable, re-authorized against this exact pending activation by
    // registerActivePage. A close, disconnect or newer tab activation wins.
    await toggleTab(target, active);
  } catch {
    // Revoked activeTab access or a closed/replaced document needs a new click.
    await clearActivePageIfMatches(active);
  } finally {
    await syncActionMode();
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!Number.isInteger(tab?.id)) throw new Error("No active webpage is available.");
  if (!/^https?:/i.test(tab.url || "")) throw new Error("Vibink works on regular HTTP and HTTPS webpages.");
  return tab;
}

async function toggleTab(tab = null, restoreOwner = null, localOnly = false) {
  const target = tab || await activeTab();
  const message = restoreOwner ? { type: "VIBINK_RESTORE", owner: restoreOwner } : { type: "VIBINK_TOGGLE" };
  if (localOnly) message.localOnly = true;
  let response;
  try {
    response = await chrome.tabs.sendMessage(target.id, message);
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId: target.id },
      files: ["compat.js", "lifecycle.js", "selection.js", "performance.js", "review.js", "walkthrough.js", "copy-preview.js", "capture-controls.js", "viewport-controls.js", "ink-anchors.js", "camera-layout.js", "video-controls.js", "content.js"],
    });
    response = await chrome.tabs.sendMessage(target.id, message);
  }
  if (!response?.ok) throw new Error(response?.error || "Vibink could not activate this page.");
  return response;
}

async function toggleFromUserGesture(tab = null) {
  const target = tab || await activeTab();
  if (!Number.isInteger(target?.id)) throw new Error("No active webpage is available.");
  if (!/^https?:/i.test(target.url || "")) {
    throw new Error("Vibink works on regular HTTP and HTTPS webpages.");
  }
  return withSessionLock(async () => {
    const active = await getActivePage();
    const isActiveOwner = active?.tabId === target.id;
    if (!isActiveOwner) {
      if (!(await getBridgeSession())) {
        throw new Error("Pair Vibink with the local bridge first.");
      }
      await bridgeFetch("/feedback", { method: "POST", body: {}, timeoutMs: 1800 });
    }
    const result = await toggleTab(target);
    await clearActionError();
    await syncActionMode();
    return result;
  });
}

async function handleActionGesture(tab = null) {
  try {
    await toggleFromUserGesture(tab);
  } catch (error) {
    await showActionRecovery(tab, error);
  }
}

// A local toolbar never takes the paired page's slot. Confirm the exact live
// document before each media operation, including after a worker restart.
async function assertMediaPage(sender, pageInstanceId, activationEpoch, localOnly = false) {
  if (!localOnly) return assertActivePage(sender, pageInstanceId, activationEpoch);
  const tabId = sender.tab?.id;
  if (sender.frameId !== 0 || !Number.isInteger(tabId) || !sender.documentId) {
    throw new Error("Open the local toolbar on a regular webpage.");
  }
  const reply = await chrome.tabs.sendMessage(tabId, {
    type: "VIBINK_CHECK_LOCAL", pageInstanceId, activationEpoch,
  }, { documentId: sender.documentId });
  if (!reply?.active) throw new Error("Reopen the local toolbar on this tab.");
  return { tabId, pageInstanceId, activationEpoch, localOnly: true };
}

async function captureTab(sender, pageInstanceId, activationEpoch, localOnly) {
  await assertMediaPage(sender, pageInstanceId, activationEpoch, localOnly);
  if (!Number.isInteger(sender.tab?.windowId)) throw new Error("Capture must be requested from an active Vibink tab.");
  const activationRevision = tabActivationRevision;
  const [visibleTab] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
  if (visibleTab?.id !== sender.tab.id) {
    throw new Error("Return to the Vibink tab before capturing its visible frame.");
  }
  const dataUrl = await viewport.capture(sender.tab.id) || await chrome.tabs.captureVisibleTab(sender.tab.windowId, {
    format: "jpeg",
    quality: 82,
  });
  const [stillVisibleTab] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
  if (tabActivationRevision !== activationRevision || stillVisibleTab?.id !== sender.tab.id) {
    throw new Error("The active tab changed during capture, so Vibink discarded the frame.");
  }
  await assertMediaPage(sender, pageInstanceId, activationEpoch, localOnly);
  return { ok: true, dataUrl };
}

function respondAsync(sendResponse, task) {
  Promise.resolve(task)
    .then((result) => sendResponse(result))
    .catch((error) => sendResponse({ ok: false, error: String(error?.message || error) }));
  return true;
}

chrome.runtime.onInstalled.addListener(() => {
  void chrome.storage.local.get(BRIDGE_CONFIG_KEY).then((stored) => {
    if (!stored[BRIDGE_CONFIG_KEY]) {
      return chrome.storage.local.set({ [BRIDGE_CONFIG_KEY]: { baseUrl: DEFAULT_BRIDGE_URL } })
        .then(() => setUnpairedActionMode());
    }
    return syncActionMode();
  });
});

chrome.action.onClicked.addListener((tab) => {
  void handleActionGesture(tab);
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === "toggle-vibink") void handleActionGesture(tab || null);
});

chrome.tabs.onActivated.addListener(() => {
  tabActivationRevision += 1;
  void recording.stop();
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void videoControl({ action: "stop", tabId }).catch(() => {});
  void viewport.stop(tabId).catch(()=>{});
  void getActivePage().then((active) => {
    if (active?.tabId === tabId) return disconnectBridge(active);
    return undefined;
  }).catch(() => {
    // Browser shutdown or an offline bridge can interrupt best-effort revocation.
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if(changeInfo.url) void viewport.navigation(tabId,changeInfo.url).catch(()=>{});
  if (changeInfo.status === "loading") void runNavigationTransition(() => clearActivePageForNavigation(tabId)).catch(() => undefined);
  if (changeInfo.status === "complete") void runNavigationTransition(() => restoreActivePageAfterNavigation(tabId)).catch(() => undefined);
});

// The recorder owns its media independently of worker suspension and pairing.
const videoQueue = createSerialQueue();
const CAMERA_LAYOUT_KEY = "vibink.cameraLayout";
const videoControl = options => chrome.runtime.sendMessage({ type: "VIBINK_VIDEO_CONTROL", ...options });
const engineUrl = () => chrome.runtime.getURL("video-engine.html");
async function finishVideo(message, sender) {
  if (sender.tab || sender.url !== engineUrl()) return;
  const result = await videoControl({ action: "idle" });
  if (!result?.idle) return;
  await chrome.tabs.sendMessage(message.tabId, { type: "VIBINK_VIDEO_DONE", notice: message.notice },
    { frameId: 0 }).catch(() => {});
  const contexts = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
  if (contexts.some(c => c.documentId === sender.documentId && c.documentUrl === engineUrl())) {
    await chrome.offscreen.closeDocument();
  }
}

async function videoCommand(message, sender) {
  const { action } = message;
  const url = chrome.runtime.getURL("video.html");
  const gallery = sender.url === url;
  const fromPopup = sender.url === chrome.runtime.getURL("popup.html") && action === "open";
  if (gallery && !["status","pause","stop"].includes(action)) throw new Error("Use the recording toolbar.");
  if (!["open","start","status","pause","stop","mic","cam","layout"].includes(action)) throw new Error("Unknown video action.");
  if (!gallery && !fromPopup) {
    if (sender.frameId !== 0) throw new Error("Use the active Vibink toolbar.");
    await assertMediaPage(sender, message.pageInstanceId, message.activationEpoch, message.localOnly);
  }
  const tabId = sender.tab?.id;
  if (action === "layout") {
    const { x, y, size } = message.layout || {};
    if (![x, y, size].every(Number.isFinite)) throw new Error("Invalid camera position.");
    const layout = globalThis.__VIBINK_CAMERA__.layout({ x, y, size });
    const result = await videoControl({ action, tabId, layout });
    if (result?.moved && message.save === true) {
      await chrome.storage.local.set({ [CAMERA_LAYOUT_KEY]: layout });
    }
    return result;
  }
  if (action === "open") {
    const [existing] = await chrome.runtime.getContexts({ contextTypes: ["TAB"], documentUrls: [url] });
    if (existing) {
      await chrome.windows.update(existing.windowId, { focused: true });
      await chrome.tabs.update(existing.tabId, { active: true });
    } else await chrome.tabs.create({ url });
    return { ok: true };
  }
  const options = {};
  if (action === "start") {
    const saved = (await chrome.storage.local.get(CAMERA_LAYOUT_KEY))[CAMERA_LAYOUT_KEY];
    if (saved && [saved.x, saved.y, saved.size].every(Number.isFinite)) {
      options.layout = globalThis.__VIBINK_CAMERA__.layout(saved);
    }
    const [visible] = await chrome.tabs.query({ active: true, windowId: sender.tab.windowId });
    if (visible?.id !== tabId) throw new Error("Return to the recording tab.");
    const [existing] = await chrome.runtime.getContexts({ contextTypes: ["OFFSCREEN_DOCUMENT"] });
    if (existing && existing.documentUrl !== engineUrl()) throw new Error("Finish the area recording first.");
    if (message.chooseScreen === true) options.chooseScreen = true;
    else {
      // Avoid requesting a resolution larger than the tab. Chrome can
      // increase the page's rendering scale to satisfy oversized constraints.
      const width = Number.isInteger(message.width) && message.width > 0 ? message.width : 1920;
      const height = Number.isInteger(message.height) && message.height > 0 ? message.height : 1080;
      const scale = Math.min(1, 1920 / width, 1080 / height);
      options.maxWidth = Math.max(2, Math.floor(width * scale / 2) * 2);
      options.maxHeight = Math.max(2, Math.floor(height * scale / 2) * 2);
      try { options.streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }); }
      catch { throw new Error("Click Vibink on this tab to grant access, then try again."); }
      if (!options.streamId) throw new Error("Could not capture this tab.");
    }
    if (!existing) await chrome.offscreen.createDocument({ url: "video-engine.html",
      reasons: ["DISPLAY_MEDIA", "USER_MEDIA", "WORKERS", "BLOBS"],
      justification: "Keep an explicitly started local screen review recording while you annotate." });
  }
  const result = await videoControl({ action, tabId, gallery, documentId: sender.documentId, ...options,
    mic: message.mic === true, cam: message.cam === true }).catch(() => null);
  // A remaining extension page can receive the broadcast but send no response
  // after the recorder closes. Gallery must still enumerate local recordings.
  return result ?? (action === "status" ? { ok: true, phase: "Closed" } : { ok: false, error: "Recorder unavailable." });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  switch (message?.type) {
    case "VIBINK_VIDEO":
      return respondAsync(sendResponse, ["open", "start"].includes(message.action)
        ? videoQueue(() => videoCommand(message, sender)) : videoCommand(message, sender));
    case "VIBINK_VIDEO_DONE":
      return respondAsync(sendResponse, videoQueue(() => finishVideo(message, sender)));
    case "VIBINK_GET_VIEWPORT":
    case "VIBINK_SET_VIEWPORT":
      return respondAsync(sendResponse,(async()=>{
        if(sender.frameId!==0) throw new Error("Use responsive preview from the active page toolbar.");
        const expectedSession=await getBridgeSession();
        if(!expectedSession)throw new Error("Connect Vibink before changing viewport.");
        const validate=async()=>{
          // Do not run expiry cleanup from inside the viewport queue: cleanup
          // itself releases viewport ownership. Reject and let normal polling clear it.
          const session=await readStoredBridgeSession();
          if(!sameCredential(session,expectedSession.token) || Number(session.expiresAt)<=Date.now())throw new Error("The paired session changed. Reopen Vibink before changing viewport.");
          const owner=await assertActivePage(sender,message.pageInstanceId,message.activationEpoch);
          if(owner.navigationPending)throw new Error("Wait for the page to finish loading.");
          return owner;
        };
        await validate();
        return message.type==="VIBINK_GET_VIEWPORT" ? viewport.status(sender.tab.id) : viewport.set(sender.tab.id,message.mode,message.natural,validate);
      })());
    case "VIBINK_RECORDING":
      return respondAsync(sendResponse,recording.handle(message,sender));
    case "VIBINK_RECORDING_FRAME":
      if(sender.tab || sender.id!==chrome.runtime.id || sender.url!==chrome.runtime.getURL("recorder.html")) {
        sendResponse({ok:false,error:"Recording frames are private to the extension recorder."});return false;
      }
      return respondAsync(sendResponse,recording.frame());
    case "VIBINK_FIND_TASKS":
      if (sender.tab || sender.url !== chrome.runtime.getURL(POPUP_PATH)) {
        sendResponse({ ok: false, error: "Find tasks from the Vibink popup." });
        return false;
      }
      return respondAsync(sendResponse, findLocalTasks());
    case "VIBINK_GET_STATUS":
      return respondAsync(sendResponse, Promise.all([
        getBridgeConfig(),
        getBridgeSession(),
        getActivePage(),
        readActionError(),
        activeTab().catch(() => null),
      ])
        .then(async ([config, session, active, actionError, currentTab]) => {
          let health = null;
          let healthError = null;
          let authenticated = false;
          try {
            health = await bridgeFetch("/health", { method: "POST", body: {}, timeoutMs: 1800 });
          } catch (error) {
            health = null;
            healthError = String(error?.message || "The connection check failed.")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 200);
          }
          if (session) {
            try {
              authenticated = Boolean((await bridgeFetch("/feedback", { method: "POST", body: {}, timeoutMs: 1800 })).ok);
            } catch {
              authenticated = false;
            }
          }
          const liveSession = authenticated ? await getBridgeSession() : null;
          return {
            ok: true,
            config,
            paired: Boolean(liveSession),
            hasStoredSession: Boolean(await getBridgeSession()),
            sessionId: liveSession?.sessionId || null,
            active: Boolean(liveSession && active && active.tabId === currentTab?.id),
            anyActive: Boolean(liveSession && active),
            actionError,
            health,
            healthError,
          };
        }));
    case "VIBINK_CONFIGURE_BRIDGE":
      return respondAsync(sendResponse, configureBridge(message.baseUrl, message.taskId || null));
    case "VIBINK_PAIR":
      return respondAsync(sendResponse, pairBridge(message.pin));
    case "VIBINK_DISCONNECT":
      return respondAsync(sendResponse, disconnectBridge());
    case "VIBINK_FORGET_OFFLINE_SESSION":
      return respondAsync(sendResponse, forgetOfflineBridgeSession());
    case "VIBINK_BRIDGE_REQUEST":
      return respondAsync(sendResponse, bridgeRequest(message, sender));
    case "VIBINK_OPEN_LOCAL":
      if (sender.url !== chrome.runtime.getURL(POPUP_PATH)) {
        sendResponse({ ok: false, error: "Open the local toolbar from the extension popup." });
        return false;
      }
      return respondAsync(sendResponse, toggleTab(null, null, true));
    case "VIBINK_TOGGLE_ACTIVE":
      return respondAsync(sendResponse, toggleFromUserGesture());
    case "VIBINK_CAPTURE":
      return respondAsync(sendResponse, captureTab(sender, message.pageInstanceId, message.activationEpoch, message.localOnly));
    case "VIBINK_STATE_CHANGED":
      return respondAsync(sendResponse, registerActivePage(
        sender,
        message.pageInstanceId,
        message.enabled,
        message.activationEpoch,
        message.restoreOwner,
      ));
    default:
      return false;
  }
});

void syncActionMode();
