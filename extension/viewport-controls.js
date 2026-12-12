(() => {
  if(globalThis.__VIBINK_VIEWPORT__)return;
  function create({toolbar,state,send,invalidate,showToast}) {
    const row=document.createElement("div");row.className="vb-viewport-controls";row.setAttribute("role","group");row.setAttribute("aria-label","Responsive viewport");
    const modes = Object.entries(globalThis.__VIBINK_LIFECYCLE__.presets)
      .map(([name, size]) => [name, name[0].toUpperCase() + name.slice(1), size.width + " × " + size.height]);
    modes.push(["full", "Full", "Restore browser viewport"]);
    const paths={mobile:'<rect x="7" y="2" width="10" height="20" rx="2"/><path d="M11 18h2"/>',laptop:'<rect x="4" y="3" width="16" height="12" rx="1"/><path d="M4 15 1 20h22l-3-5"/>',full:'<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/>'};
    row.innerHTML=modes.map(([mode,label,size])=>`<button type="button" class="vb-action" data-viewport="${mode}" aria-label="${label} viewport" aria-pressed="${mode==='full'}" title="${label} · ${size}${mode==='full'?'':'. Uses Chrome debugging; DevTools may end preview.'}"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">${paths[mode]}</svg><span class="vb-control-label">${label}</span></button>`).join('');
    toolbar.querySelector('.vb-toolbar-head').after(row);
    let mode="full",busy=false;
    const request = type => ({type,pageInstanceId:state.pageInstanceId,activationEpoch:state.activationEpoch});
    function apply(next) { mode=next;for(const button of row.querySelectorAll('button'))button.setAttribute('aria-pressed',String(button.dataset.viewport===mode)); }
    for(const button of row.querySelectorAll('button'))button.addEventListener('click',async event=>{
      if(!event.isTrusted || !state.enabled || busy || button.dataset.viewport===mode)return;
      busy=true;row.setAttribute('aria-busy','true');for(const control of row.querySelectorAll('button'))control.disabled=true;
      const revision = state.contextRevision;
      try {
        const result=await send({...request('VIBINK_SET_VIEWPORT'),mode:button.dataset.viewport,natural:{width:innerWidth,height:innerHeight}});
        if(result.ok) {
          apply(result.mode);
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          if(state.enabled)invalidate(revision);
        }
        if(!result.ok && state.enabled)showToast(result.error || 'Could not change viewport.');
      } finally {busy=false;row.removeAttribute('aria-busy');for(const control of row.querySelectorAll('button'))control.disabled=false;}
    });
    return {
      async refresh(){const result=await send(request('VIBINK_GET_VIEWPORT'));if(result.ok)apply(result.mode);},
      changed(message){apply(message.mode);if(state.enabled){if(!busy)invalidate();if(message.reason)showToast(message.reason);}return {ok:true};},
    };
  }
  globalThis.__VIBINK_VIEWPORT__={create};
})();
