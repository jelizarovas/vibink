// This adapter is served only by the loopback dev server, never packaged.
const previewState = new URLSearchParams(location.search).get('preview_state') || 'ready';
let previewShadow;
const attachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (options) {
  const isPreviewOverlay = this.getAttribute('data-vibink') === 'overlay';
  // Expose this synthetic page's shadow tree to devtools and UI inspection.
  // The installed extension still creates its own closed shadow root.
  const shadow = attachShadow.call(this, isPreviewOverlay ? { ...options, mode: 'open' } : options);
  if (isPreviewOverlay) {
    previewShadow = shadow;
    Element.prototype.attachShadow = attachShadow;
  }
  return shadow;
};
globalThis.chrome = {
  runtime: {
    getURL: file => '/extension/' + file,
    onMessage: { addListener() {} },
    sendMessage(message, callback) {
      let result = { ok: false, error: 'This action needs the installed extension. No data was captured or sent.' };
      if (message.type === 'VIBINK_STATE_CHANGED') result = { ok: true, activationEpoch: 1 };
      if (message.type === 'VIBINK_BRIDGE_REQUEST') {
        result = previewState === 'offline' ? { ok: false, error: 'Simulated offline bridge.' } : { ok: true };
        if (result.ok && message.path === '/feedback') {
          result = { ok: true, revision: 1, unchanged: false, feedback: previewState === 'feedback' ? { messages: [{ text: 'Sample agent feedback: give the primary action more room.' }] } : {} };
        }
      }
      setTimeout(() => callback(result), message.path === '/feedback' ? 300 : 20);
    },
  },
  storage: { local: { get: async () => ({}), set: async () => {} } },
};
