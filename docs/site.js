const status = document.getElementById("copy-status");
let timer;
let lastMessage = "";
async function copyInstructions(target) {
  clearTimeout(timer);
  let message;
  const text = target.innerText.trim();
  try {
    await navigator.clipboard.writeText(text);
    message = "Copied. Paste into your Codex chat.";
  } catch {
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    message = "Copy blocked. Instructions selected; press Ctrl+C or Command+C.";
  }
  if (message === lastMessage) message += "\u00a0";
  lastMessage = message;
  status.textContent = message;
  timer = setTimeout(() => { status.textContent = ""; }, 8000);
}
if ("CommandEvent" in window) {
  document.addEventListener("command", (event) => {
    if (event.command === "--copy" && event.target.id === "agent-instructions") copyInstructions(event.target);
  }, true);
} else {
  document.querySelector('button[command="--copy"]').addEventListener("click", () => {
    copyInstructions(document.getElementById("agent-instructions"));
  });
}
