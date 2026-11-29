import { parseConnectionString } from "./connection-string.js";

const elements = {
  close: document.querySelector("#close-popup"),
  input: document.querySelector("#connection-string"),
  form: document.querySelector("#connection-form"),
  connectionCard: document.querySelector("#connection-card"),
  connectedActions: document.querySelector("#connected-actions"),
  connectedAddress: document.querySelector("#connected-address"),
  connectedSummary: document.querySelector("#connected-summary"),
  offlineActions: document.querySelector("#offline-actions"),
  copyAgentPrompt: document.querySelector("#copy-agent-prompt"),
  promptActions: document.querySelector("#agent-prompt-actions"),
  toggleAgentPrompt: document.querySelector("#toggle-agent-prompt"),
  promptLabel: document.querySelector("#prompt-label"),
  promptFallback: document.querySelector("#agent-prompt-fallback"),
  promptPanel: document.querySelector("#agent-prompt-panel"),
  disconnect: document.querySelector("#disconnect"),
  forgetOffline: document.querySelector("#forget-offline"),
  message: document.querySelector("#message"),
  paste: document.querySelector("#paste-connection"),
  pair: document.querySelector("#pair"),
  retry: document.querySelector("#retry"),
  stateDescription: document.querySelector("#state-description"),
  stateTitle: document.querySelector("#state-title"),
  statusLabel: document.querySelector("#status-label"),
  toggle: document.querySelector("#toggle"),
};
let revision = 0;
let busy = false;
let copiedTimer;
const promptLabel = elements.promptLabel.textContent;
const agentPrompt = `Connect Vibink to this chat. My Chrome extension ID is ${chrome.runtime.id}. Call vibink_connection_info and give me one copyable connection string in the form http://IP:port?pin=PIN, with its expiry. Use the exact returned address, port and PIN; do not open the string as a URL. If the Vibink tools are unavailable or this extension ID is not authorized, help me set it up using https://github.com/jelizarovas/vibink/blob/main/docs/setup.md. Preserve other authorized extension IDs and running chat connections.`;
elements.promptFallback.value = agentPrompt;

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
  elements.pair.disabled = busy || !validConnection();
}

function setBusy(value) {
  busy = value;
  elements.connectionCard.setAttribute("aria-busy", String(value));
  for (const element of [elements.input, elements.paste, elements.pair, elements.disconnect, elements.toggle, elements.retry, elements.forgetOffline]) element.disabled = value;
  syncConnectButton();
}

function displayAddress(value) {
  try { return new URL(value).origin; } catch { return ""; }
}

function renderStatus(result) {
  const reachable = Boolean(result?.ok && result.health?.ok);
  const state = !reachable ? "offline" : result.paired ? "paired" : "ready";
  document.body.dataset.connectionState = state;
  elements.connectionCard.setAttribute("aria-busy", String(busy));
  const status = state === "paired" ? "Connected" : state === "offline" && result.hasStoredSession ? "Offline" : "Disconnected";
  elements.statusLabel.setAttribute("aria-label", status);
  elements.statusLabel.title = status;
  elements.stateTitle.classList.toggle("visually-hidden", state !== "paired");
  elements.stateTitle.textContent = state === "paired" ? "Your agent is connected" : "Connect your agent";
  elements.stateDescription.textContent = "";
  elements.stateDescription.hidden = true;
  elements.connectedSummary.hidden = state !== "paired";
  elements.promptActions.hidden = state === "paired";
  if (state === "paired") showAgentPrompt(false);
  elements.connectedAddress.textContent = displayAddress(result.config?.baseUrl);
  elements.connectedAddress.hidden = state !== "paired";
  elements.form.hidden = state === "paired";
  elements.connectedActions.hidden = state !== "paired";
  elements.toggle.textContent = result.active ? "Hide toolbar" : "Open toolbar";
  elements.offlineActions.hidden = state !== "offline" || !result.hasStoredSession;
  elements.forgetOffline.hidden = state !== "offline" || !result.hasStoredSession;
  if (state === "offline" && result.hasStoredSession) {
    elements.stateDescription.hidden = false;
    elements.stateDescription.textContent = "The connected bridge is offline. Check again or reset this browser's connection.";
  }
  return state;
}

async function refreshStatus() {
  const ticket = ++revision;
  const result = await send({ type: "VIBINK_GET_STATUS" });
  if (ticket !== revision) return;
  renderStatus(result);
  if (result.actionError) setMessage(`The toolbar could not open here. ${result.actionError}`, true);
}

async function connect() {
  if (busy) return;
  const connection = validConnection();
  if (!connection) return;
  fieldError();
  revision++;
  setBusy(true);
  try {
    // Request from the submit gesture, before any asynchronous message or network call.
    const granted = await chrome.permissions.request({ origins: [connection.originPattern] });
    if (!granted) { setMessage("Connection access was not allowed. Press Connect to try again.", true); return; }
    setMessage("Connecting…");
    const configured = await send({ type: "VIBINK_CONFIGURE_BRIDGE", baseUrl: connection.baseUrl });
    if (!configured.ok) { setMessage(configured.error || "Could not change the connection.", true); return; }
    const paired = await send({ type: "VIBINK_PAIR", pin: connection.pin });
    if (!paired.ok) { setMessage(paired.error || "Ask your agent for a fresh connection string.", true); return; }
    elements.input.value = "";
    renderStatus({ ok: true, health: { ok: true }, paired: true, config: { baseUrl: connection.baseUrl } });
    const opened = await send({ type: "VIBINK_TOGGLE_ACTIVE" });
    if (opened.ok) { window.close(); return; }
    setMessage(`Connected. ${opened.error || "Open the toolbar on an ordinary webpage."}`, true);
  } catch {
    setMessage("Could not connect. Reopen Vibink and try the current connection string again.", true);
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
window.addEventListener("pagehide", () => { elements.input.value = ""; });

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

elements.toggle.addEventListener("click", async () => {
  if (busy) return;
  setBusy(true);
  try {
    const result = await send({ type: "VIBINK_TOGGLE_ACTIVE" });
    if (result.ok) window.close(); else setMessage(result.error || "Could not open the toolbar.", true);
  } finally { setBusy(false); }
});

elements.disconnect.addEventListener("click", async () => {
  if (busy) return;
  revision++; setBusy(true);
  try {
    const result = await send({ type: "VIBINK_DISCONNECT" });
    await refreshStatus();
    setMessage(result.ok ? "Disconnected." : result.error || "Could not disconnect. Try again.", !result.ok);
  } finally { setBusy(false); }
});

elements.retry.addEventListener("click", async () => {
  if (busy) return;
  setBusy(true); setMessage();
  try { await refreshStatus(); } finally { setBusy(false); }
});

elements.forgetOffline.addEventListener("click", async () => {
  if (busy || !window.confirm("The bridge is offline, so its session cannot be revoked. Reset this browser's connection? The old session remains until the bridge stops or the session expires.")) return;
  revision++; setBusy(true);
  try {
    const result = await send({ type: "VIBINK_FORGET_OFFLINE_SESSION" });
    if (result.ok) elements.input.value = "";
    await refreshStatus();
    setMessage(result.ok ? "Offline connection reset." : result.error || "Could not reset the connection.", !result.ok);
  } finally { setBusy(false); }
});
elements.close.addEventListener("click", () => window.close());
syncConnectButton();
void refreshStatus();
