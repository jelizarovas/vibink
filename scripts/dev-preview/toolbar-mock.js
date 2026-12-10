// This adapter is served only by the loopback dev server, never packaged.
const previewState = new URLSearchParams(location.search).get('preview_state') || 'ready';
let previewShadow;
let copyPage = null, copyRequest = null;
const copyId = '11111111-1111-4111-8111-111111111111';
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
      if (message.type === 'VIBINK_GET_VIEWPORT') result = { ok:true, mode:'full' };
      if (message.type === 'VIBINK_BRIDGE_REQUEST') {
        result = previewState === 'offline' ? { ok: false, error: 'Simulated offline bridge.' } : { ok: true };
        if (result.ok && message.path === '/feedback') {
          result = { ok: true, revision: 1, unchanged: false, feedback: previewState === 'feedback' ? { messages: [{ text: 'Sample agent feedback: give the primary action more room.' }] } : {} };
          if (copyRequest) result = {ok:true,revision:2,unchanged:false,feedback:{requestId:copyRequest.requestId,request:copyRequest,
            copyOptions: previewState !== 'copy-wait' && copyPage?.copySelection ? {id:copyId,selectionId:copyPage.copySelection.id,options:['Make a great first impression','A warmer welcome starts here','Help people take the next step'],expiresAt:new Date(Date.now()+120000).toISOString()}:null}};
        }
        if (result.ok && message.path === '/browser/state') copyPage = message.options.body;
        if (result.ok && message.path === '/browser/request') {
          copyRequest={requestId:'22222222-2222-4222-8222-222222222222',status:'received',...message.options.body};
          result={ok:true,request:copyRequest,feedbackRevision:1};
        }
      }
      setTimeout(() => callback(result), message.path === '/feedback' ? 300 : 20);
    },
  },
  storage: globalThis.previewStorage,
};
