(() => {
  if (globalThis.__VIBINK_COPY__) return;
  const MAX_TEXT = 500;
  const forbidden = 'input,textarea,select,option,script,style,noscript,template,svg,canvas,[contenteditable]:not([contenteditable="false"]),[data-vibink]';

  function create({ shadow, redact, uuid, onChange, onRequest, onSelectElement, showToast }) {
    let target = null, bundle = null, index = 0, expiry = null, observer = null, choice = null;
    let waiting = false, wheelTotal = 0, lastWheel = 0, pointerStart = null, suppressClick = false, requestId = null;
    const panel = document.createElement('section');
    panel.className = 'vb-copy-picker'; panel.hidden = true; panel.setAttribute('aria-label','Copy suggestions');
    const style = document.createElement('style');
    style.textContent = `
      .vb-copy-picker{position:fixed;z-index:8;border:0;background:none;overflow:visible;pointer-events:none;color:inherit}
      .vb-copy-picker::before,.vb-copy-picker::after{content:'';position:absolute;z-index:-1;left:-48px;right:-48px;height:var(--copy-fade-height,120px);pointer-events:none;mask-image:linear-gradient(to right,transparent,#000 48px,#000 calc(100% - 48px),transparent)}
      .vb-copy-picker::before{bottom:100%;background:linear-gradient(to bottom,transparent,#0000000a 20%,#00000066 55%,#000000c4 85%,#000000e6)}
      .vb-copy-picker::after{top:100%;background:linear-gradient(to top,transparent,#0000000a 20%,#00000066 55%,#000000c4 85%,#000000e6)}
      .vb-copy-picker:has(.vb-copy-wheel[hidden])::before,.vb-copy-picker:has(.vb-copy-wheel[hidden])::after{display:none}
      .vb-copy-wheel{position:relative;outline:none;touch-action:none;user-select:none;pointer-events:none}
      .vb-copy-option{position:absolute;left:0;display:flex;align-items:center;padding:0;text-align:start;opacity:.42;overflow:hidden;cursor:pointer;pointer-events:auto}
      .vb-copy-option[data-distance='2']{opacity:.15}
      .vb-copy-option[hidden]{display:none}
      .vb-copy-option[aria-selected='true']{z-index:1;opacity:1;background:none}
      .vb-copy-option>span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      /* The selected words are the real page text underneath this hit surface. */
      .vb-copy-option[aria-selected='true']>span{opacity:0}
      .vb-copy-wheel:focus-visible .vb-copy-option[aria-selected='true']{background:#a78bfa20}
      .vb-copy-wait{position:absolute;left:0;top:calc(100% + 6px);font:13px/1.3 system-ui;opacity:.6;white-space:nowrap}
      .vb-copy-status{position:absolute;top:0;left:0;width:1px;height:1px;clip-path:inset(50%);overflow:hidden}
    `;
    const wheel = document.createElement('div'); wheel.className='vb-copy-wheel'; wheel.tabIndex=0; wheel.setAttribute('role','listbox'); wheel.setAttribute('aria-label','Copy alternatives. Scroll or use Up and Down to preview; click the centered text or press Enter to choose. Escape cancels.');
    const pending = document.createElement('div'); pending.className='vb-copy-wait'; pending.textContent='Waiting for your agent…';
    const status = document.createElement('span'); status.className='vb-copy-status'; status.setAttribute('role','status');
    panel.append(pending,wheel,status); shadow.append(style,panel);
    for (const type of ['pointerdown','pointerup','click','keydown','keyup']) panel.addEventListener(type,event=>event.stopPropagation());

    function intact() { return target && target.parts.every(part => part.node.isConnected && part.node.parentNode === part.parent && part.node.data === part.expected); }
    function restore() {
      if (!target) return;
      for (const part of target.parts) if (part.node.isConnected && part.node.parentNode === part.parent && part.node.data === part.expected) { part.node.data=part.original; part.expected=part.original; }
    }
    function reset({ notify = false, status: result = 'cancelled' } = {}) {
      clearTimeout(expiry); expiry=null; observer?.disconnect(); observer=null;
      if (notify && target) choice={selectionId:target.id,optionsId:bundle?.id || null,status:result,index:index-1};
      else if (!notify) choice=null;
      restore(); target=null; bundle=null; waiting=false; requestId=null; panel.hidden=true;
      if (notify) onChange();
    }
    function capture(element) {
      const selection = document.getSelection();
      let range;
      if (selection?.rangeCount && !selection.isCollapsed) range=selection.getRangeAt(0).cloneRange();
      else if (element?.isConnected) { range=document.createRange(); range.selectNodeContents(element); }
      if (!range || range.collapsed) return null;
      const ancestor = range.commonAncestorContainer.nodeType===3 ? range.commonAncestorContainer.parentElement : range.commonAncestorContainer;
      if (!(ancestor instanceof Element) || ancestor.closest(forbidden) || ancestor.getRootNode() !== document || ['HTML','BODY'].includes(ancestor.tagName)) return null;
      const nodes=[]; const walker=document.createTreeWalker(ancestor,NodeFilter.SHOW_TEXT);
      let node;
      while((node=walker.nextNode())) {
        if (!range.intersectsNode(node)) continue;
        const start=node===range.startContainer?range.startOffset:0, end=node===range.endContainer?range.endOffset:node.length;
        if(end<=start)continue;
        if(node.parentElement.closest(forbidden)||node.parentElement.closest('[hidden],[aria-hidden="true"]')||!node.parentElement.getClientRects().length)return null;
        nodes.push({node,parent:node.parentNode,start,end,original:node.data,expected:node.data});
        if(nodes.length>32)return null;
      }
      const text=nodes.map(part=>part.original.slice(part.start,part.end)).join('');
      if(!text.trim()||text.length>MAX_TEXT||redact(text,MAX_TEXT)!==text.trim())return null;
      const rect=range.getBoundingClientRect();
      return {id:uuid(),parts:nodes,text,element:ancestor,rect:{left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom}};
    }
    function position() {
      if(!target)return;
      const first=target.parts[0],last=target.parts.at(-1),range=document.createRange();
      range.setStart(first.node,first.start);
      if(bundle&&index>0)range.setEnd(first.node,first.start+bundle.options[index-1].length);
      else range.setEnd(last.node,last.end);
      const r=range.getBoundingClientRect(),css=getComputedStyle(first.parent);
      const rowHeight=Math.max(28,parseFloat(css.lineHeight)||parseFloat(css.fontSize)*1.35);
      const width=Math.min(Math.max(r.width,target.element.getBoundingClientRect().width),innerWidth-r.left-8);
      panel.style.left=`${r.left}px`;panel.style.top=`${r.top}px`;
      panel.style.width=`${Math.max(1,width)}px`;panel.style.height=`${r.height}px`;
      panel.style.setProperty('--copy-fade-height',`${rowHeight*3.5+20}px`);
      panel.style.font=css.font;panel.style.color=css.color;panel.style.letterSpacing=css.letterSpacing;
      wheel.style.height=`${r.height}px`;
      for(const row of wheel.children){
        const offset=Number(row.dataset.offset),selected=offset===0;
        const top=selected?0:offset<0?offset*rowHeight-6:r.height+6+(offset-1)*rowHeight;
        row.style.top=`${top}px`;row.style.height=`${selected?r.height:rowHeight}px`;
        row.style.width=`${selected?r.width:Math.max(1,width)}px`;
        row.hidden=!selected&&(r.top+top<0||r.top+top+rowHeight>innerHeight);
      }
    }
    function render(previousRows = null, direction = 0) {
      pending.hidden=!waiting; wheel.hidden=waiting;
      wheel.replaceChildren();
      if(bundle) {
        const values=[target.text,...bundle.options];
        for(let n=index-2;n<=index+2;n++) {
          const row=document.createElement('div'), text=document.createElement('span');
          if(n<0||n>=values.length)continue;
          row.className='vb-copy-option';row.id=`vb-copy-${target.id}-${n}`;row.setAttribute('role','option');row.setAttribute('aria-selected',String(n===index));row.setAttribute('aria-posinset',String(n+1));row.setAttribute('aria-setsize',String(values.length));row.dataset.distance=String(Math.abs(n-index));
          row.dataset.offset=String(n-index);
          text.textContent=values[n];row.append(text);row.title=n===0?'Original':values[n];row.addEventListener('click',()=>n===index?choose():preview(n));wheel.append(row);
        }
        wheel.setAttribute('aria-activedescendant',`vb-copy-${target.id}-${index}`);
        status.textContent=index===0?'Original text':`Option ${index} of ${bundle.options.length}: ${values[index]}`;
      }
      position();
      if(previousRows?.size && direction && !matchMedia('(prefers-reduced-motion: reduce)').matches){
        for(const row of wheel.children){
          if(row.hidden || row.getAttribute('aria-selected')==='true')continue;
          const prior=previousRows.get(row.id),r=row.getBoundingClientRect();
          const opacity=getComputedStyle(row).opacity;
          const shift=prior?prior.top-r.top:direction*Math.max(28,r.height);
          row.animate([
            {transform:`translateY(${shift}px)`,opacity:prior?.opacity??0},
            {transform:'translateY(0)',opacity},
          ],{duration:220,easing:'cubic-bezier(.2,.75,.25,1)'});
        }
      }
    }
    function preview(next) {
      if(!bundle||!target)return;
      if(!intact()){reset({notify:true,status:'conflict'});showToast('The page changed. Select the text again.');return;}
      const nextIndex=Math.max(0,Math.min(bundle.options.length,next));
      const direction=Math.sign(nextIndex-index);
      const previousRows=new Map([...wheel.children].map(row=>[row.id,{top:row.getBoundingClientRect().top,opacity:getComputedStyle(row).opacity}]));
      index=nextIndex;
      const replacement=index===0?null:bundle.options[index-1];
      target.parts.forEach((part,n)=>{
        const value=replacement===null?part.original:part.original.slice(0,part.start)+(n===0?replacement:'')+part.original.slice(part.end);
        part.node.data=value;part.expected=value;
      });
      render(previousRows,direction);
    }
    async function request(element) {
      if(target){wheel.focus();return true;}
      const next=capture(element);
      if(!next){showToast('Select up to 500 characters of page copy. Form fields and editable content are excluded.');return false;}
      reset();choice=null;target=next;waiting=true;panel.hidden=false;
      onSelectElement(next.element);document.getSelection()?.removeAllRanges();render();onChange();
      observer=new MutationObserver(()=>{if(target&&!intact()){reset({notify:true,status:'conflict'});showToast('The page changed. Copy preview closed.');}});
      observer.observe(document,{subtree:true,characterData:true,childList:true});
      const id=next.id;
      const receivedId=await onRequest();
      if(!receivedId){if(target?.id===id){reset({notify:true});showToast('Could not request copy. Reconnect and try again.');}return false;}
      if(target?.id===id)requestId=receivedId;
      return true;
    }
    function receive(value, incomingRequestId) {
      if(target && requestId && incomingRequestId && incomingRequestId!==requestId){reset({notify:true});return;}
      if (!value && bundle) { reset({notify:true,status:'cancelled'}); return; }
      if(!target||!value||value.selectionId!==target.id||value.id===bundle?.id)return;
      const remaining=Date.parse(value.expiresAt)-Date.now();
      if(!Number.isFinite(remaining)||remaining<=0||remaining>125000||!Array.isArray(value.options)||value.options.length<1||value.options.length>8||value.options.some(text=>typeof text!=='string'||!text.trim()||text.length>MAX_TEXT))return;
      bundle={...value};waiting=false;clearTimeout(expiry);expiry=setTimeout(()=>{reset({notify:true,status:'expired'});showToast('Copy preview expired. Original restored.');},remaining);preview(1);
    }
    function move(delta){if(bundle)preview(index+delta);}
    wheel.addEventListener('wheel',event=>{if(!bundle)return;event.preventDefault();event.stopPropagation();const now=performance.now();if(now-lastWheel>220)wheelTotal=0;wheelTotal+=event.deltaY*(event.deltaMode===1?16:1);if(Math.abs(wheelTotal)>=40&&now-lastWheel>110){move(Math.sign(wheelTotal));wheelTotal=0;lastWheel=now;}},{passive:false});
    wheel.addEventListener('keydown',event=>{const keys=['ArrowUp','ArrowDown','Home','End','Enter'];if(!keys.includes(event.key))return;event.preventDefault();if(event.key==='Enter')choose();else preview(event.key==='Home'?0:event.key==='End'?bundle?.options.length:index+(event.key==='ArrowDown'?1:-1));});
    wheel.addEventListener('pointerdown',event=>{pointerStart=event.clientY;});
    wheel.addEventListener('pointerup',event=>{if(pointerStart!==null&&Math.abs(event.clientY-pointerStart)>25){move(event.clientY<pointerStart?1:-1);event.preventDefault();suppressClick=true;setTimeout(()=>{suppressClick=false;},0);}pointerStart=null;});
    wheel.addEventListener('pointercancel',()=>{pointerStart=null;});
    wheel.addEventListener('click',event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();}},true);
    document.addEventListener('selectionchange',()=>{if(target&&document.getSelection()?.toString().trim())reset({notify:true});});
    function choose(){
      if(!bundle)return;
      if(!index){reset({notify:true});return;}
      if(!intact()){reset({notify:true,status:'conflict'});return;}
      reset({notify:true,status:'chosen'});showToast('Choice sent to your agent. Original restored until the source is updated.');
    }
    // Panel pointer events stop before reaching window, including inside the closed shadow root.
    window.addEventListener('pointerdown',()=>{if(target)reset({notify:true});});
    panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();reset({notify:true});}});
    return {request,receive,reset,hasTextSelection:()=>Boolean(document.getSelection()?.toString().trim()),canUse:element=>Boolean(capture(element)),summary:()=>target?{id:target.id,text:target.text}:null,choice:()=>choice,isOpen:()=>!panel.hidden,element:()=>target?.element};
  }
  globalThis.__VIBINK_COPY__=Object.freeze({create});
})();
