const status = document.getElementById("copy-status");
const feedbackState = new WeakMap();
async function copyInstructions(target, feedback = status, success = "Copied.", subject = "Instructions") {
  const previous = feedbackState.get(feedback);
  clearTimeout(previous?.timer);
  let message;
  const text = target.innerText.trim();
  try {
    await navigator.clipboard.writeText(text);
    message = success;
  } catch {
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    message = `Copy blocked. ${subject} selected; press Ctrl+C or Command+C.`;
  }
  if (message === previous?.message) message += "\u00a0";
  feedback.textContent = message;
  const timer = setTimeout(() => { feedback.textContent = ""; }, 8000);
  feedbackState.set(feedback, { message, timer });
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

document.querySelector(".copy-address").addEventListener("click", () => {
  copyInstructions(document.getElementById("extensions-address"), document.getElementById("address-status"), "Copied. Paste in the address bar.", "Address");
});
