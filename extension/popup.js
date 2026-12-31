import { parseConnectionString } from "./connection-string.js";

const settingsButton = document.querySelector("#toggle-settings");
const settingsPanel = document.querySelector("#settings-panel");
const recordingShortcut = document.querySelector("#recording-shortcut");
const settingsStatus = document.querySelector("#settings-status");
document.querySelector("#open-video")?.addEventListener("click", async event => {
  if (!event.isTrusted) return;
  const response = await chrome.runtime.sendMessage({ type: "VIBINK_VIDEO", action: "open" });
  if (!response?.ok) settingsStatus.textContent = "Could not open the recorder.";
});
const shortcutPreference = "vibink.recordingShortcut";
settingsButton.addEventListener("click", () => {
  settingsPanel.hidden = !settingsPanel.hidden;
  settingsButton.setAttribute("aria-expanded", String(!settingsPanel.hidden));
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !settingsPanel.hidden) {
    settingsPanel.hidden = true; settingsButton.setAttribute("aria-expanded", "false"); settingsButton.focus();
  }
});
chrome.storage.local.get(shortcutPreference).then(stored => {
  recordingShortcut.checked = stored[shortcutPreference] !== false;
  recordingShortcut.disabled = false;
}).catch(() => { settingsStatus.textContent = "Could not load settings. Reopen the popup."; });
recordingShortcut.addEventListener("change", async () => {
  const enabled = recordingShortcut.checked;
  recordingShortcut.disabled = true;
  try { await chrome.storage.local.set({ [shortcutPreference]: enabled }); settingsStatus.textContent = ""; }
  catch { recordingShortcut.checked = !enabled; settingsStatus.textContent = "Could not save. Try again."; }
  finally { recordingShortcut.disabled = false; }
});

const elements = {
  close: document.querySelector("#close-popup"),
  input: document.querySelector("#connection-string"),
  form: document.querySelector("#connection-form"),
  connectionCard: document.querySelector("#connection-card"),
  connectedActions: document.querySelector("#connected-actions"),
  connectedAddress: document.querySelector("#connected-address"),
  connectedSummary: document.querySelector("#connected-summary"),
  copyAgentPrompt: document.querySelector("#copy-agent-prompt"),
  promptActions: document.querySelector("#agent-prompt-actions"),
  toggleAgentPrompt: document.querySelector("#toggle-agent-prompt"),
  promptLabel: document.querySelector("#prompt-label"),
  promptFallback: document.querySelector("#agent-prompt-fallback"),
  promptPanel: document.querySelector("#agent-prompt-panel"),
  disconnect: document.querySelector("#disconnect"),
  message: document.querySelector("#message"),
  paste: document.querySelector("#paste-connection"),
  pair: document.querySelector("#pair"),
  stateTitle: document.querySelector("#state-title"),
  statusLabel: document.querySelector("#status-label"),
  toggle: document.querySelector("#toggle"),
  local: document.querySelector("#open-local"),
};
let revision = 0;
let busy = false;
let copiedTimer;
const defaultPromptLabel = elements.promptLabel.textContent;
let promptLabel = defaultPromptLabel;
let savedConnectionAvailable = false;
const connectionInstructions = "Call vibink_connection_info and give me one copyable connection string in the form http://IP:port?pin=PIN, with its expiry. Use the exact returned address, port and PIN; do not open the string as a URL. If the Vibink tools are unavailable or this extension ID is not authorized, help me set it up using https://github.com/jelizarovas/vibink/blob/main/docs/setup.md. Preserve other authorized extension IDs and running chat connections.";
let agentPrompt;

function showAgentPrompt(expanded) {
  elements.promptPanel.dataset.expanded = String(expanded);
  elements.promptPanel.inert = !expanded;
  elements.promptPanel.setAttribute("aria-hidden", String(!expanded));
  elements.toggleAgentPrompt.setAttribute("aria-expanded", String(expanded));
  const label = expanded ? "Hide agent prompt" : "Show agent prompt";
  elements.toggleAgentPrompt.setAttribute("aria-label", label);
  elements.toggleAgentPrompt.title = label;
}

function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
      else resolve(response || { ok: false, error: "No response from the extension." });
    });
  });
}

function setMessage(text = "", error = false) {
  elements.message.textContent = text;
  elements.message.classList.toggle("error", error);
}

function setPromptLabel(text = defaultPromptLabel, context = "Connect Vibink to this chat.", instructions = connectionInstructions) {
  clearTimeout(copiedTimer);
  promptLabel = text;
  elements.promptLabel.textContent = text;
  agentPrompt = `${context} My Chrome extension ID is ${chrome.runtime.id}. ${instructions}`;
  elements.promptFallback.value = agentPrompt;
}

function pairingError(text = "") {
  if (/pin.*expired|expired.*pin/i.test(text)) {
    setPromptLabel("PIN expired. Get a new connection.", "Vibink could not connect because the pairing PIN expired. Help me get a fresh connection string.");
    setMessage();
  } else if (/pin|pairing code/i.test(text)) {
    setPromptLabel("PIN not accepted. Get a new connection.", "Vibink rejected the pairing PIN. Help me get the current connection string for this chat.");
    setMessage();
  } else setMessage(text || "Could not connect. Try again.", true);
}

function showToolbarError(text = "") {
  if (/ordinary webpage|cannot access|chrome:\/\/|restricted|extensions gallery/i.test(text)) {
    elements.promptActions.hidden = false;
    setPromptLabel("Page restricted. Get help.", "Vibink is connected, but Chrome blocked its toolbar on this page.", "Keep the current pairing. Help me open a normal HTTP(S) application page and click Vibink there. Do not bypass Chrome's restricted-page protections or stop other chats' bridges.");
    setMessage();
  } else setMessage(text || "Could not open the toolbar.", true);
}

function fieldError(text = "") {
  elements.input.setCustomValidity(text);
  elements.input.setAttribute("aria-invalid", String(Boolean(text)));
  elements.input.setAttribute("aria-describedby", text ? "connection-hint message" : "connection-hint");
  setMessage(text, Boolean(text));
  if (text) elements.input.focus();
}

function validConnection() {
  try { return parseConnectionString(elements.input.value); }
  catch { return null; }
}

function syncConnectButton() {
  elements.pair.disabled = busy || (!validConnection() && !(savedConnectionAvailable && !elements.input.value.trim()));
}

function setBusy(value) {
  busy = value;
  elements.connectionCard.setAttribute("aria-busy", String(value));
  for (const element of [elements.input, elements.paste, elements.pair, elements.disconnect, elements.toggle, elements.local]) element.disabled = value;
  syncConnectButton();
}

function displayAddress(value) {
  try { return new URL(value).origin; } catch { return ""; }
}

function renderStatus(result) {
  savedConnectionAvailable = Boolean(result.hasStoredSession);
  elements.input.required = !savedConnectionAvailable;
  elements.input.placeholder = savedConnectionAvailable ? "Leave empty to reuse your saved connection" : "http://127.0.0.1:59645?pin=123456";
  const reachable = Boolean(result?.ok && result.health?.ok);
  const state = result.paired ? "paired" : !reachable || result.hasStoredSession ? "offline" : "ready";
  document.body.dataset.connectionState = state;
  elements.connectionCard.setAttribute("aria-busy", String(busy));
  const status = state === "paired" ? "Connected" : state === "offline" && result.hasStoredSession ? "Offline" : "Disconnected";
  elements.statusLabel.setAttribute("aria-label", status);
  elements.statusLabel.title = status;
  elements.stateTitle.classList.toggle("visually-hidden", state !== "paired");
  elements.stateTitle.textContent = state === "paired" ? "Your agent is connected" : savedConnectionAvailable ? "Connection saved" : "Connect your agent";
  elements.connectedSummary.hidden = state !== "paired";
  elements.promptActions.hidden = state === "paired";
  if (state === "paired") showAgentPrompt(false);
  elements.connectedAddress.textContent = displayAddress(result.config?.baseUrl);
  elements.connectedAddress.hidden = state !== "paired" && !savedConnectionAvailable;
  elements.form.hidden = state === "paired";
  elements.connectedActions.hidden = state !== "paired";
  elements.local.hidden = state === "paired";
  elements.toggle.textContent = result.active ? "Hide toolbar" : "Open toolbar";
  if (state === "offline" && result.hasStoredSession) {
    setPromptLabel("Connection saved. Waiting for bridge…", "Vibink's local bridge is unreachable or temporarily not responding. The browser still has its session.", "Help restore the same bridge; do not ask for a new PIN unless the session expired, was revoked, or the bridge restarted. PIN expiry applies only to initial pairing. Preserve other running chat connections. The owner can leave the connection field empty and press Connect to retry the saved session.");
  } else setPromptLabel();
  syncConnectButton();
  return state;
}

async function refreshStatus() {
  const ticket = ++revision;
  const result = await send({ type: "VIBINK_GET_STATUS" });
  if (ticket !== revision) return;
  renderStatus(result);
  if (result.actionError) showToolbarError(result.actionError);
}

async function connect() {
  if (busy) return;
  const connection = validConnection();
  if (!connection && !(savedConnectionAvailable && !elements.input.value.trim())) return;
  fieldError();
  revision++;
  setBusy(true);
  try {
    if (!connection) {
      const current = await send({ type: "VIBINK_GET_STATUS" });
      renderStatus(current);
      if (!current.paired) {
        setMessage(current.hasStoredSession ? "Connection saved. Waiting for the same bridge; no new PIN needed." : "The saved session expired or was revoked. Get a fresh connection string from this chat.", !current.hasStoredSession);
        return;
      }
      if (current.active) { window.close(); return; }
      const opened = await send({ type: "VIBINK_TOGGLE_ACTIVE" });
      if (opened.ok) window.close(); else showToolbarError(opened.error);
      return;
    }
    // Request from the submit gesture, before any asynchronous message or network call.
    const granted = await chrome.permissions.request({ origins: [connection.originPattern] });
    if (!granted) {
      setPromptLabel("Permission denied. Get help.", "Chrome denied Vibink permission to access the private bridge address. Help me retry Connect and allow the required permission, without broadening website access.");
      setMessage(); return;
    }
    setMessage("Connecting…");
    const current = await send({ type: "VIBINK_GET_STATUS" });
    if (current.hasStoredSession && !current.health?.ok) {
      if (!window.confirm("The bridge is offline, so its session cannot be revoked. Replace this browser's connection? The old session remains until the bridge stops or the session expires.")) { setMessage(); return; }
      const reset = await send({ type: "VIBINK_FORGET_OFFLINE_SESSION" });
      if (!reset.ok) { setMessage(reset.error || "Could not replace the connection. Try Connect again.", true); return; }
    }
    const configured = await send({ type: "VIBINK_CONFIGURE_BRIDGE", baseUrl: connection.baseUrl });
    if (!configured.ok) { setMessage(configured.error || "Could not change the connection.", true); return; }
    const paired = await send({ type: "VIBINK_PAIR", pin: connection.pin });
    if (!paired.ok) { pairingError(paired.error); return; }
    elements.input.value = "";
    renderStatus({ ok: true, health: { ok: true }, paired: true, config: { baseUrl: connection.baseUrl } });
    const opened = await send({ type: "VIBINK_TOGGLE_ACTIVE" });
    if (opened.ok) { window.close(); return; }
    showToolbarError(opened.error);
  } catch {
    setMessage("Could not connect. Try Connect again.", true);
  } finally { setBusy(false); }
}

elements.paste.addEventListener("click", async () => {
  if (busy) return;
  const ticket = ++revision;
  try {
    const text = (await navigator.clipboard.readText()).trim();
    if (ticket !== revision || busy) return;
    if (text.length > 512) { fieldError("The clipboard is too long. Copy only the connection string from your agent."); return; }
    elements.input.value = text;
    fieldError(); syncConnectButton(); elements.input.focus();
  } catch {
    if (ticket !== revision || busy) return;
    setMessage("Clipboard access is blocked. Paste into the field with Ctrl+V or Command+V.", true);
    elements.input.focus();
  }
});

elements.form.addEventListener("submit", (event) => { event.preventDefault(); void connect(); });
elements.input.addEventListener("keydown", (event) => { if (event.isComposing && event.key === "Enter") event.preventDefault(); });
elements.input.addEventListener("paste", (event) => {
  if (busy || !event.clipboardData) return;
  event.preventDefault(); revision++;
  const text = event.clipboardData.getData("text/plain").trim();
  const start = elements.input.selectionStart ?? 0;
  const end = elements.input.selectionEnd ?? elements.input.value.length;
  const combined = elements.input.value.slice(0, start) + text + elements.input.value.slice(end);
  const value = combined.trim();
  if (value.length > 512) { fieldError("The clipboard is too long. Copy only the connection string from your agent."); return; }
  const caret = Math.max(0, Math.min(value.length, start + text.length - (combined.length - combined.trimStart().length)));
  elements.input.value = value;
  elements.input.setSelectionRange(caret, caret);
  fieldError(); syncConnectButton();
});
elements.input.addEventListener("input", () => { revision++; fieldError(); syncConnectButton(); });
window.addEventListener("pagehide", () => { elements.input.value = ""; clearInterval(recoveryTimer); });

elements.copyAgentPrompt.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(agentPrompt);
    clearTimeout(copiedTimer);
    elements.promptLabel.textContent = "Prompt copied";
    copiedTimer = setTimeout(() => { elements.promptLabel.textContent = promptLabel; }, 1800);
    if (!elements.input.validationMessage) setMessage();
  } catch {
    showAgentPrompt(true);
    elements.promptFallback.focus(); elements.promptFallback.select();
    setMessage("Copy blocked. Copy the selected prompt manually.", true);
  }
});
elements.toggleAgentPrompt.addEventListener("click", () => showAgentPrompt(elements.promptPanel.inert));

elements.local.addEventListener("click", async event => {
  if (!event.isTrusted || busy) return;
  ++revision;
  setBusy(true);
  try {
    const result = await send({ type: "VIBINK_OPEN_LOCAL" });
    if (result.ok) window.close();
    else setMessage(result.error || "Open a regular webpage to use the local toolbar.", true);
  } finally { setBusy(false); }
});

elements.toggle.addEventListener("click", async () => {
  if (busy) return;
  setBusy(true);
  try {
    const result = await send({ type: "VIBINK_TOGGLE_ACTIVE" });
    if (result.ok) window.close(); else showToolbarError(result.error);
  } finally { setBusy(false); }
});

elements.disconnect.addEventListener("click", async () => {
  if (busy) return;
  revision++; setBusy(true);
  try {
    const result = await send({ type: "VIBINK_DISCONNECT" });
    await refreshStatus();
    if (result.ok) setMessage("Disconnected.");
    else {
      elements.promptActions.hidden = false;
      setPromptLabel("Disconnect failed. Get help.", "Vibink could not confirm disconnection of its browser session. Help me recover safely before reconnecting; do not assume the old session was revoked.");
      setMessage();
    }
  } finally { setBusy(false); }
});

elements.close.addEventListener("click", () => window.close());
setPromptLabel();
syncConnectButton();
void refreshStatus();
const recoveryTimer = setInterval(() => {
  if (!busy && !elements.input.value && document.body.dataset.connectionState === "offline") void refreshStatus();
}, 4000);
