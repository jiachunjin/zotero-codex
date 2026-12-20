// Scoped to the reader document while this panel is visible.
const COMPACT_TOOLBAR = `
@media (max-width: 850px) {
  .toolbar .start, .toolbar .center, .toolbar .end {gap:1px}
  .toolbar .divider {margin:0 1px}
  .toolbar .toolbar-button {width:24px}
  .toolbar .custom-sections {padding:0}
}
@media (max-width: 700px) {
  .toolbar .start, .toolbar .center, .toolbar .end {gap:0}
  .toolbar .divider {display:none}
  .toolbar .toolbar-button {width:22px}
  .toolbar #pageNumber {width:40px}
  .toolbar .cr-open {padding:0 4px !important}
}
@media (max-width: 620px) {
  .toolbar {overflow-x:auto;scrollbar-width:thin}
}
`;
const panels = new Map();
let timer;
const mac = () => Zotero.isMac;
const key = () => mac() ? "⌘L" : "Ctrl+L";
const toggleKey = key;

function el(doc, tag, cls, text) {
  const n = doc.createElementNS("http://www.w3.org/1999/xhtml",tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function button(doc, label, title, action, cls) {
  const b = el(doc,"button",cls,label);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", action);
  return b;
}

function widthRange(available) {
  const max=Math.floor(Math.min(available*.68,Math.max(available*.47,available-480)));
  return {min:Math.min(max,280),max,normal:Math.min(430,Math.max(320,available*.265))};
}

class Panel {
  constructor(reader) {
    this.reader = reader;
    this.frame = reader._iframe;
    this.doc = this.frame.ownerDocument;
    this.refs = [];
    this.turns = [];
    this.serial = 0;
    this.clips=[];
    this.clipQueue=Promise.resolve();
    this.clipToken=0;
    this.pendingClips=0;
    this.pageCache=new Map();
    this.listeners = new Set();
    this.hotkey = this.hotkey.bind(this);
    this.close = () => this.destroy();
    reader._iframeWindow.addEventListener("unload",this.close,{once:true});
  }
  bind() {
    const r = this.reader;
    const views = r._internalReader;
    const targets = new Set([r._iframeWindow, this.frame.ownerGlobal,
      ...[views?._primaryView,views?._secondaryView,views?._primarySDTView,views?._secondarySDTView]
        .map(v=>v?._iframeWindow).filter(Boolean)]);
    for (const w of this.listeners.keys()) {
      if (!targets.has(w)) {
        try { w.removeEventListener("keydown", this.hotkey, true); } catch {}
        this.listeners.delete(w);
      }
    }
    for (const w of targets) {
      if (this.listeners.has(w)) continue;
      w.addEventListener("keydown", this.hotkey, true, true);
      this.listeners.add(w);
    }
  }
  hotkey(e) {
    if (e.defaultPrevented || e.isComposing || e.altKey ||
        !(mac()?e.metaKey && !e.ctrlKey:e.ctrlKey && !e.metaKey))return;
    if (!this.frame.isConnected || !this.frame.getClientRects().length) return;
    const r=this.reader;
    if(r.tabID && this.frame.ownerGlobal.Zotero_Tabs?.selectedID!==r.tabID)return;
    const inside=this.host?.isConnected && (this.doc.activeElement===this.host || e.target===this.host);
    // On macOS the editor can suppress paste for an image-only clipboard.
    // Only use this fallback for a real shortcut in our own focused input.
    if (inside && e.isTrusted && !e.shiftKey && !e.repeat && !this.job &&
        (e.code==="KeyV" || e.key?.toLowerCase()==="v") &&
        this.host.shadowRoot.activeElement===this.input) {
      clearTimeout(this.pasteFallback);
      this.pasteFallback=setTimeout(()=>{
        if(this.disposed || this.job || !this.host.isConnected ||
           this.host.shadowRoot.activeElement!==this.input || !this.doc.hasFocus())return;
        this.pasteImages(()=>clipboardFiles(this.frame.ownerGlobal));
      },120);
      return;
    }
    const delta=zoomCommand(e);
    if(delta!==null) {
      if(!inside || e.currentTarget!==this.frame.ownerGlobal)return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.setZoom(delta===0?100:this.zoom+delta,true);
      return;
    }
    if(e.repeat || (e.code!=="KeyL" && e.key?.toLowerCase()!=="l"))return;
    if (!inside && !e.shiftKey && e.target?.matches?.("input,textarea,[contenteditable=true]")) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.shiftKey || inside || this.job) return this.toggle();
    const inner=r._internalReader;
    const ref=selection(inner?._lastView || inner?._primaryView);
    // A new PDF selection wins; the same shortcut then closes the sidebar.
    if (!ref || this.refs.some(x=>x.index===ref.index && x.text===ref.text)) return this.toggle();
    this.open();
    this.add(ref);
  }
  async page() {
    try {
      const source=new Paper(this,{});
      const page=source.here;
      const text=await source.read(page).catch(()=>"");
      if (this.disposed) return;
      if (text || this.vision) this.add({text:text||"（仅页图，无文字层）",index:page-1,label:String(page),pagePin:true,scan:!text});
      else this.notice("这页没有可提取的文字，扫描件需要先做 OCR。");
    } catch { this.notice("暂时无法读取当前页，请尝试直接选中文字。"); }
  }
  add(ref) {
    if (this.job) { this.notice("请等回答完成，或停止生成后再添加引用。"); return; }
    const same=this.refs.find(x=>x.index===ref.index && x.text===ref.text);
    if (same) {
      if(ref.pagePin && !same.pagePin && this.refs.filter(r=>r.pagePin).length<5){
        same.pagePin=true;
        this.drawRefs();
        this.notice("");
        return;
      }
      this.notice("这段原文已经在待发送的引用里了。");
      return;
    }
    if (this.refs.reduce((n,r)=>n+r.text.length,ref.text.length)>LIMIT) {
      this.notice("引用总长超过 48,000 字符，请分次提问。");
      return;
    }
    if(ref.pagePin && this.refs.filter(x=>x.pagePin).length>=5){
      this.notice("一次可固定最多 5 页，请先移除一页。");return;
    }
    this.refs.push({...ref,id:this.book?.loaded?++this.book.serial:++this.serial});
    this.notice("");
    this.drawRefs();
    this.input.focus({preventScroll:true});
  }
  notice(text) { this.status.textContent = text; }
  setZoom(value,notify=false) {
    const pane=this.pane;
    const percent=this.zoom=zoomValue(value);
    const width=this.host.clientWidth || 360;
    const height=this.host.clientHeight || 740;
    const ratio=percent/100;
    // Preserve the full draggable hit area and fit the toolbar in narrow readers.
    const controls=Math.min(ratio,width/276,height/455,1.5);
    const follow=this.log.scrollHeight-this.log.scrollTop-this.log.clientHeight<38;
    const previous=this.log.scrollTop/Math.max(1,this.log.scrollHeight-this.log.clientHeight);
    const room=height/controls;
    pane.classList.toggle("tight",room<750);
    pane.classList.toggle("slim-meter",width/controls<345);
    pane.style.setProperty("--textH",Math.round(Math.max(56,Math.min(144,56+(room-450)*.25)))+"px");
    pane.style.setProperty("--cardH",Math.round(Math.max(47,Math.min(130,44+(room-450)*.18)))+"px");
    pane.style.setProperty("--contentZoom",ratio);
    pane.style.setProperty("--controlZoom",Math.max(.7,controls));
    this.closeModels();
    this.size();
    if(follow)this.scroll();
    else this.log.scrollTop=previous*(this.log.scrollHeight-this.log.clientHeight);
    if(notify) {
      Services.prefs.setIntPref(PREF+"zoom",percent);
      this.zoomLabel.textContent=percent+"%";
      this.zoomLabel.hidden=false;
      clearTimeout(this.zoomTimer);
      this.zoomTimer=setTimeout(()=>{this.zoomLabel.hidden=true;},1050);
    }
  }
  pasteImages(getFiles) {
    if(this.job){this.notice("请先停止本轮生成，再粘贴图片。");return;}
    const token=this.clipToken;
    const valid=()=>!this.disposed && token===this.clipToken;
    const ready=Promise.resolve().then(getFiles).then(files=>({files}),()=>({files:[],error:true}));
    this.pendingClips++;
    this.size();
    this.notice("正在准备图片…");
    this.clipQueue=this.clipQueue.then(async()=>{
      const {files,error}=await ready;
      if(!valid())return;
      if(!files.length){this.notice(error?"读取失败，请在提问框里按 ⌘V。":"剪贴板中没有可用图片。");return;}
      let message="";
      for(const file of files) {
        if(this.clips.length>=MAX_CLIPS){message="每次最多附 6 张截图。";break;}
        try {
          const clip=await clipData(this.frame.ownerGlobal,file);
          if(!valid())return;
          this.clips.push(clip);
        } catch(e) {message=e.message||"图片读取失败，请重新粘贴。";}
        if(!valid())return;
      }
      this.drawClips();
      this.notice(message);
    }).catch(()=>{if(valid())this.notice("图片处理失败，请重新粘贴。");}).finally(()=>{
      if(!valid())return;
      this.pendingClips--;
      this.size();
    });
    return this.clipQueue;
  }
  drawClips() {
    this.tray.replaceChildren();
    this.clips.forEach((clip,i)=>{
      const tile=el(this.doc,"div","clip-tile");
      const img=el(this.doc,"img");
      img.src=clip.thumb;
      img.alt="粘贴图片 "+(i+1);
      img.title=img.alt+" · "+clip.label;
      const remove=button(this.doc,"×","移除图片 "+(i+1),()=>{
        this.clips=this.clips.filter(c=>c!==clip);
        this.drawClips();
        this.input.focus({preventScroll:true});
      },"clip-remove");
      tile.append(img,el(this.doc,"span","clip-number",String(i+1)),remove);
      this.tray.append(tile);
    });
    this.tray.scrollLeft=this.tray.scrollWidth;
    this.size();
  }
  initSplitter(pane) {
    const h=this.splitter=el(this.doc,"div","splitter");
    h.tabIndex=0;
    h.setAttribute("role","separator");
    h.setAttribute("aria-orientation","vertical");
    h.setAttribute("aria-label","调整 Codex 侧栏宽度");
    h.title="左右拖动调整宽度，双击恢复默认";
    pane.append(h);
    const reset=()=>{
      if (Services.prefs.prefHasUserValue(PREF+"width")) Services.prefs.clearUserPref(PREF+"width");
      this.setWidth(0);
    };
    h.addEventListener("dblclick",reset);
    h.addEventListener("keydown",e=>{
      if(!["ArrowLeft","ArrowRight","Enter","Home","End"].includes(e.key)) return;
      e.preventDefault();e.stopPropagation();
      if (e.key==="Enter") return reset();
      const {min,max}=widthRange(this.dock.parent.clientWidth);
      const step=e.shiftKey?48:16;
      this.setWidth(e.key==="Home"?min:e.key==="End"?max:
        this.host.getBoundingClientRect().width+(e.key==="ArrowLeft"?step:-step),true);
    });
    h.addEventListener("pointerdown",e=>{
      if (this.drag || e.button!==0 || !this.dock) return;
      e.preventDefault();e.stopPropagation();
      this.closeModels();
      const win=this.frame.ownerGlobal;
      const start=e.clientX, width=this.host.getBoundingClientRect().width;
      const prev=this.frame.style.pointerEvents;
      let requested=width, frameId=0;
      const move=ev=>{
        if(ev.pointerId!==e.pointerId)return;
        requested=width+start-ev.clientX;
        if(!frameId)frameId=win.requestAnimationFrame(()=>{
          frameId=0;
          this.setWidth(Math.max(1,requested));
        });
      };
      const finish=ev=>{
        if(!this.drag || (ev?.pointerId!=null && ev.pointerId!==e.pointerId))return;
        this.drag=null;
        if(frameId)win.cancelAnimationFrame(frameId);
        win.removeEventListener("pointermove",move,true);
        win.removeEventListener("pointerup",finish,true);
        win.removeEventListener("pointercancel",finish,true);
        win.removeEventListener("blur",finish);
        h.removeEventListener("lostpointercapture",finish);
        h.classList.remove("drag");
        this.frame.style.pointerEvents=prev;
        try{h.releasePointerCapture(e.pointerId);}catch{}
        if(ev?.type==="pointerup") requested=width+start-ev.clientX;
        if(Math.abs(requested-width)>=1) this.setWidth(Math.max(1,requested),true);
      };
      this.drag=finish;
      h.classList.add("drag");
      this.frame.style.pointerEvents="none";
      win.addEventListener("pointermove",move,true,true);
      win.addEventListener("pointerup",finish,true,true);
      win.addEventListener("pointercancel",finish,true,true);
      win.addEventListener("blur",finish);
      h.addEventListener("lostpointercapture",finish);
      try{h.setPointerCapture(e.pointerId);}catch{}
    });
  }
  setWidth(value,save=false) {
    const available=this.dock?.parent.clientWidth;
    if(!available)return;
    const {min,max,normal}=widthRange(available);
    const px=Math.round(Math.min(max,Math.max(min,value||normal)));
    this.splitter.setAttribute("aria-valuemin",min);
    this.splitter.setAttribute("aria-valuemax",max);
    this.splitter.setAttribute("aria-valuenow",px);
    this.splitter.setAttribute("aria-valuetext",px+" 像素");
    if (this.host.style.width!==px+"px") {
      this.host.style.width=px+"px";
      this.setZoom(this.zoom||100);
    }
    if(save)Services.prefs.setIntPref(PREF+"width",px);
  }
  watchWidth() {
    const adjust=()=>{
      if(!this.drag) {
        this.setWidth(Services.prefs.getIntPref(PREF+"width",0));
        this.setZoom(Services.prefs.getIntPref(PREF+"zoom",100));
      }
    };
    adjust();
    const observer=new this.frame.ownerGlobal.ResizeObserver(adjust);
    observer.observe(this.dock.parent);
    this.dock.observer=observer;
  }
  detach() {
    if (!this.dock) return;
    const {parent, direction, minWidth, frameMin, compact} = this.dock;
    clearTimeout(this.pasteFallback);
    this.closeHistory();
    this.drag?.();
    this.dock.observer?.disconnect();
    this.closeModels();
    this.host.remove();
    compact.remove();
    parent.style.flexDirection = direction;
    parent.style.minWidth = minWidth;
    this.frame.style.minWidth = frameMin;
    this.dock = null;
  }
  toggle() {
    if (this.host?.isConnected) {
      this.detach();
      this.reader.focus();
    } else this.open();
  }
  open() {
    if (!this.host) this.build();
    if (!this.host.isConnected) {
      const parent = this.frame.parentElement;
      const doc = this.reader._iframeWindow.document;
      const compact = el(doc,"style","cr-compact",COMPACT_TOOLBAR);
      this.dock = {parent, compact, direction:parent.style.flexDirection,
        minWidth:parent.style.minWidth, frameMin:this.frame.style.minWidth};
      // Zotero's deck is a grid. Its tab must shrink below the intrinsic
      // width of the title and quoted PDF text, even on the first layout.
      parent.style.minWidth = "0px";
      this.frame.style.minWidth = "0px";
      if (parent.localName !== "tab-content") parent.style.flexDirection = "row";
      doc.head.append(compact);
      this.frame.after(this.host);
      this.watchWidth();
      this.scroll();
      this.size();
    }
    this.input.focus({preventScroll:true});
  }
  build() {
    const d = this.doc;
    const node = (tag,cls,text)=>el(d,tag,cls,text);
    const btn = (label,title,action,cls)=>button(d,label,title,action,cls);
    this.host = node("div","codex-reader-host");
    const root = this.host.attachShadow({mode:"open"});
    this.releaseTypesetting=attachTypesetting(d);
    root.append(node("style","",CSS));
    const pane = this.pane=node("section");
    pane.tabIndex=-1;
    this.zoomLabel=node("div","zoom-label");
    this.zoomLabel.hidden=true;
    this.zoomLabel.setAttribute("role","status");
    pane.append(this.zoomLabel);
    root.append(pane);
    this.initSplitter(pane);
    const header = node("header");
    this.vision=Services.prefs.getBoolPref(PREF+"vision",true);
    this.visionButton=btn("图表","切换是否附加 PDF 页图",()=>{
      this.vision=!this.vision;
      Services.prefs.setBoolPref(PREF+"vision",this.vision);
      this.paintScope();
      this.drawRefs();
      this.notice(this.vision?(this.autoPaper?"已开启图表。默认附上当前页和相关页，需要时可放大。":"点击「＋ 当前页」可附上这页的图像。"):"不再附加 PDF 页图，手动粘贴的图片仍会发送。");
    },"vision");
    this.visionButton.append(node("span","switch"));
    this.newButton=btn("＋","新建对话，原对话保留在历史中",()=>this.reset(),"new");
    this.newButton.disabled=true;
    header.append(node("b","brand","Codex"),node("span","spacer"),this.visionButton,
      this.newButton,
      btn("×","收起侧栏  "+toggleKey(),()=>this.toggle(),"close"));
    const file = Zotero.Items.get(this.reader.itemID);
    this.title = file?.parentItem?.getField("title") || file?.getField("title") || file?.attachmentFilename || "PDF";
    const title = node("div","title",this.title);
    title.title = this.title;
    const meta=node("div","paper-meta");
    this.historyButton=btn("","本篇对话历史",()=>this.toggleHistory(),"history-button");
    this.historyButton.append(node("span","hamburger"));
    header.prepend(this.historyButton);
    this.historyButton.disabled=true;
    this.historyButton.setAttribute("aria-expanded","false");
    meta.append(title);
    this.drawer=node("div","history-drawer");
    this.drawer.hidden=true;
    this.drawer.setAttribute("role","region");
    this.drawer.setAttribute("aria-label","本篇对话历史");
    pane.addEventListener("pointerdown",e=>{
      if(!this.drawer.hidden && !this.drawer.contains(e.target) && !this.historyButton.contains(e.target))this.closeHistory();
    });
    pane.addEventListener("keydown",e=>{
      if(this.titleEdit && e.key==="Escape"){
        if(!e.isComposing && e.keyCode!==229){
          e.preventDefault();e.stopPropagation();this.titleEdit.cancel(true);
        }
        return;
      }
      if(e.key==="Escape" && !this.drawer.hidden){
        e.preventDefault();e.stopPropagation();this.closeHistory();this.historyButton.focus();
      }
    },true);
    this.log = node("main");
    this.log.setAttribute("role","log");
    this.log.tabIndex=0;
    this.empty = node("div","empty");
    const guide=node("p");
    guide.append("按 ",node("kbd","",key())," 开关侧栏。选中 PDF 原文后，按同一快捷键加入引用。");
    this.empty.append(node("h2","","一起读这篇论文"),guide);
    this.log.append(this.empty);
    const bottom = node("footer");
    this.status = node("div","status");
    this.status.setAttribute("role","status");
    const box=node("div","box");
    this.cards = node("div","cards");
    this.tray=node("div","clip-tray");
    this.input=node("textarea");
    this.input.rows=2;
    this.input.placeholder="问 Codex… 可粘贴图片";
    this.input.maxLength=12000;
    this.input.setAttribute("aria-label","向 Codex 提问");
    this.input.addEventListener("input",()=>{clearTimeout(this.pasteFallback);this.size();});
    pane.addEventListener("paste",e=>{
      clearTimeout(this.pasteFallback);
      if(this.drawer.contains(e.target))return;
      const files=pastedFiles(e.clipboardData);
      if(!files.length)return;
      e.preventDefault();e.stopPropagation();
      this.pasteImages(()=>files);
    },true,true);
    this.pasteButton=btn("","粘贴剪贴板图片 · "+(mac()?"⌘V":"Ctrl+V"),()=>{
      this.input.focus({preventScroll:true});
      this.pasteImages(()=>clipboardFiles(this.frame.ownerGlobal));
    },"clip-add");
    const svg=d.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("width","17");svg.setAttribute("height","17");
    const path=d.createElementNS(svg.namespaceURI,"path");
    path.setAttribute("d","M9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M9 3h6v4H9zM7.5 17l3.5-4 2.5 2.5 1.5-1.5 2 3M15 11h.1");
    path.setAttribute("stroke","currentColor");path.setAttribute("fill","none");
    path.setAttribute("stroke-width","1.7");path.setAttribute("stroke-linejoin","round");
    svg.append(path);this.pasteButton.append(svg);
    this.input.addEventListener("keydown",e=>{
      e.stopPropagation();
      if (e.key==="Enter" && !e.shiftKey && !e.isComposing && e.keyCode!==229) {
        e.preventDefault();
        if (!this.job) this.send();
      }
    });
    const tools=node("div","tools");
    this.submit=btn("↑","发送  Enter",()=>this.job ? this.stop() : this.send(),"send");
    this.pageButton=btn("＋ 当前页","把当前 PDF 页的文字加入引用",()=>this.page(),"page");
    this.count=node("span","count");
    this.autoPaper=Services.prefs.getBoolPref(PREF+"wholePaper",true);
    this.auto=btn("","切换原文范围",()=>{
      this.autoPaper=!this.autoPaper;
      Services.prefs.setBoolPref(PREF+"wholePaper",this.autoPaper);
      this.paintScope();
      this.drawRefs();
      this.notice(this.autoPaper?"附上全文，选段标明提问重点。":"仅附手动引用和近期对话。图表开启时，只有「＋ 当前页」会附页图。");
    },"scope");
    this.paintScope();
    tools.append(this.pasteButton,this.pageButton,this.auto,this.count,node("span","spacer"),this.submit);
    const controls=node("div","controls");
    this.modelButton=btn("读取模型…","选择模型",()=>this.chooseModel(),"model");
    this.modelButton.disabled=true;
    this.modelButton.setAttribute("aria-haspopup","menu");
    this.modelButton.setAttribute("aria-expanded","false");
    this.effortButton=btn("High","推理强度",()=>this.showChoices(true),"effort");
    this.effortButton.disabled=true;
    this.effortButton.setAttribute("aria-haspopup","menu");
    this.effortButton.setAttribute("aria-expanded","false");
    this.fastButton=btn("Fast","Fast 优先处理，可能消耗更多额度",()=>{
      this.fast=!this.fast;
      Services.prefs.setBoolPref(PREF+"fast",this.fast);
      this.paintSettings();
      this.notice(this.fast?"Fast 已开启，可能消耗更多额度。":"");
    },"fast");
    this.fastButton.disabled=true;
    this.fastButton.setAttribute("role","switch");
    this.fastButton.setAttribute("aria-checked","false");
    this.fastButton.append(node("span","switch"));
    this.meter=new ContextMeter(this);
    controls.append(this.modelButton,this.effortButton,this.fastButton,this.meter.button);
    this.menu=node("div","models");
    this.menu.hidden=true;
    this.menu.setAttribute("role","menu");
    // On macOS a mouse press can blur the focused option before its click.
    this.menu.addEventListener("mousedown",e=>{if(e.target.closest("button")) e.preventDefault();});
    for(const anchor of [this.modelButton,this.effortButton])anchor.addEventListener("mousedown",e=>e.preventDefault());
    const isChoiceTarget=target=>target===this.modelButton||target===this.effortButton||this.menu.contains(target);
    pane.addEventListener("pointerdown",e=>{
      if (!isChoiceTarget(e.target)) this.closeModels();
    });
    pane.addEventListener("focusout",e=>{
      if (!isChoiceTarget(e.relatedTarget)) this.closeModels();
    });
    this.menu.addEventListener("keydown",e=>{
      if (!["ArrowDown","ArrowUp","Escape"].includes(e.key)) return;
      e.preventDefault();e.stopPropagation();
      if (e.key==="Escape") { const source=this.menuAnchor;this.closeModels();source?.focus();return; }
      const items=Array.from(this.menu.children);
      items[(items.indexOf(e.target)+(e.key==="ArrowDown"?1:-1)+items.length)%items.length].focus();
    });
    box.append(this.tray,this.cards,this.input,tools);
    this.settingsReady=this.loadSettings();
    bottom.append(this.status,box,controls);
    pane.append(header,meta,this.log,bottom,this.menu,this.drawer,this.meter.pop);
    this.historyReady=this.restoreHistory(file);
    this.size();
  }
  async restoreHistory(file) {
    try {
      this.book=ChatBook.connect(file,this);
      await this.book.ready;
      if(this.disposed)return;
      // A shortcut can attach a selection before the file read completes.
      for(const r of this.refs)r.id=++this.book.serial;
      if(this.refs.length)this.drawRefs();
      this.showChat(this.book.data.active);
    } catch {
      this.historyFailed=true;
      this.chatId=newChatID();
    } finally {
      if(!this.disposed) {
        this.historyLoaded=true;
        this.historyStatus();
      }
    }
  }
  historyStatus(){
    if(this.disposed)return;
    const book=this.book;
    const failed=this.historyFailed||book?.readError||book?.writeError;
    this.historyButton.disabled=!this.historyLoaded||!book;
    this.newButton.disabled=!this.historyLoaded||!!this.job;
    const count=book?.data.chats.length||0;
    this.historyButton.classList.toggle("warning",!!failed);
    this.historyButton.title=failed?"本机历史记录读写失败，当前记录可能只在内存中。":"本篇对话历史 · "+count;
    this.historyButton.setAttribute("aria-label",this.historyButton.title);
    if(this.titleEdit && !book?.chat(this.titleEdit.id))this.titleEdit=null;
    if(!this.drawer.hidden && !this.titleEdit)this.listHistory();
  }
  showChat(id) {
    const chat=this.book.chat(id);
    this.chatId=chat?.id||newChatID();
    const messages=chat?.messages||[];
    this.turns=messages.filter(m=>!m.partial);
    this.meter.update();
    this.log.replaceChildren(this.empty);
    this.empty.hidden=!!messages.length;
    let start=messages.length;
    const load=()=>{
      const before=this.log.scrollHeight;
      const end=start;
      start=Math.max(0,start-24);
      const frag=this.doc.createDocumentFragment();
      for(const m of messages.slice(start,end))frag.append(this.savedArticle(m));
      earlier.after(frag);
      if(!start)earlier.remove();
      if(end!==messages.length)this.log.scrollTop+=this.log.scrollHeight-before;
    };
    const earlier=button(this.doc,"查看更早消息","加载本次对话更早的 24 轮问答",load,"earlier");
    this.log.append(earlier);
    load();
    this.scroll();
  }
  answerActions(answer,partial) {
    const row=el(this.doc,"div","answer-actions");
    if(partial)row.append(el(this.doc,"span","interrupted","回答未完成"));
    const svg=this.doc.createElementNS("http://www.w3.org/2000/svg","svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("aria-hidden","true");
    const path=this.doc.createElementNS(svg.namespaceURI,"path");
    svg.append(path);
    const setCopied=done=>{
      path.setAttribute("d",done?"M4 12l5 5L20 6":
        "M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM15 6V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h1");
      copy.classList.toggle("copied",done);
      copy.title=done?"已复制":"复制回答";
      copy.setAttribute("aria-label",copy.title);
    };
    let reset;
    const copy=button(this.doc,"","复制回答",()=>{
      Zotero.Utilities.Internal.copyTextToClipboard(answer);
      clearTimeout(reset);
      setCopied(true);
      reset=setTimeout(()=>setCopied(false),1300);
    },"copy");
    setCopied(false);
    copy.append(svg);
    row.append(copy);
    return row;
  }
  savedArticle(m){
    const d=this.doc,block=el(d,"article"),links=el(d,"div","links");
    if(m.clipCount)links.append(el(d,"span","clip-note","曾附 "+m.clipCount+" 张截图 · 图片未保存"));
    for(const r of m.refs)links.append(this.link(r,"["+r.id+"]"+(r.label?" p."+r.label:"")));
    block.append(links,el(d,"div","question",m.question));
    if(m.coverage||m.imagePages.length){
      const sources=el(d,"div","sources");
      if(m.coverage)sources.append(el(d,"span","coverage",m.coverage));
      for(const n of m.imagePages)sources.append(this.link({text:"PDF 页图 "+n,index:n-1},"页图 p."+n));
      block.append(sources);
    }
    const body=el(d,"div","answer");
    this.renderAnswer(body,m.answer,m.refs);
    block.append(body,this.answerActions(m.answer,m.partial));
    return block;
  }
  closeHistory(){
    if(!this.drawer)return;
    this.titleEdit=null;
    this.drawer.hidden=true;
    this.historyButton.setAttribute("aria-expanded","false");
  }
  toggleHistory(){
    if(!this.drawer.hidden){this.closeHistory();return;}
    this.closeModels();
    // Only the selected legacy conversation, never the whole library.
    requestTitle(this.book,this.book.chat(this.chatId));
    this.listHistory();
    this.drawer.style.top=(this.historyButton.closest("header").getBoundingClientRect().height+4)+"px";
    this.drawer.hidden=false;
    this.historyButton.setAttribute("aria-expanded","true");
    this.drawer.querySelector("button")?.focus({preventScroll:true});
  }
  editHistoryTitle(chat,row){
    if(this.disposed || this.book.readError || !this.book.chat(chat.id))return;
    const d=this.doc;
    if(this.titleEdit)this.titleEdit.cancel(false);
    const input=el(d,"input","history-input");
    input.type="text";
    input.autocomplete="off";
    input.setAttribute("aria-label","对话标题");
    input.placeholder="留空恢复默认标题";
    const initialTitle=chatTitle(chat);
    input.value=initialTitle;
    const original=Array.from(row.children);
    const restore=focus=>{
      if(this.titleEdit?.input!==input)return;
      this.titleEdit=null;
      row.classList.remove("editing");
      row.replaceChildren(...original);
      const name=chatTitle(chat);
      if(!titleJobs.has(chat)){
        row.querySelector(".history-name").textContent=name.slice(0,100);
        row.querySelector(".history-open").title=name.slice(0,250);
      }
      if(focus)row.querySelector(".history-edit").focus({preventScroll:true});
    };
    const save=()=>{
      if(this.titleEdit?.input!==input)return;
      const value=input.value;
      restore(false);
      if(value!==initialTitle)this.book.rename(chat.id,value);
      this.listHistory();
      const current=Array.from(this.drawer.querySelectorAll(".history-row")).find(r=>r.dataset.chat===chat.id);
      current?.querySelector(".history-edit")?.focus({preventScroll:true});
    };
    this.titleEdit={input,id:chat.id,cancel:restore};
    input.addEventListener("keydown",e=>{
      e.stopPropagation();
      if(e.isComposing || e.keyCode===229)return;
      if(e.key==="Enter"){e.preventDefault();save();}
      else if(e.key==="Escape"){e.preventDefault();restore(true);}
    });
    const actions=el(d,"div","title-actions");
    const suggest=button(d,"AI 拟题","用 GPT-6.2-Sol 根据当前对话重新拟题，保存后生效",async()=>{
      const before=input.value;
      suggest.disabled=true;suggest.textContent="正在拟题…";
      const title=await requestTitle(this.book,chat,true);
      if(this.titleEdit?.input!==input || this.disposed)return;
      suggest.disabled=false;
      suggest.textContent=title?"重新拟题":"重试拟题";
      if(title && input.value===before){
        input.value=title;
        input.focus();input.select();
      }
    },"title-suggest");
    suggest.disabled=!chat.messages.some(m=>!m.partial);
    actions.append(suggest,button(d,"取消","取消修改",()=>restore(true),"title-cancel"),
      button(d,"保存","保存标题，留空恢复默认标题",save,"title-save"));
    row.classList.add("editing");
    row.replaceChildren(input,actions);
    input.focus();input.select();
  }
  listHistory(){
    const b=this.book,d=this.doc,list=this.drawer;
    list.replaceChildren();
    const top=el(d,"div","history-top");
    top.append(el(d,"b","","本篇对话 · "+b.data.chats.length),el(d,"span","spacer"),button(d,"×","关闭历史",()=>this.closeHistory()));
    list.append(top);
    if(b.readError)list.append(el(d,"p","warning","历史读取失败。为保护原文件，本次记录仅保留在内存中。"));
    if(b.writeError)list.append(button(d,"保存失败，点击重试","重新保存本篇对话",()=>b.persist(),"warning"));
    if(!b.data.chats.length)list.append(el(d,"p","history-empty","还没有对话，收到第一条回答后将自动保存。"));
    for(const c of b.data.chats) {
      const row=el(d,"div","history-row");
      row.dataset.chat=c.id;
      const name=chatTitle(c);
      const generating=titleJobs.has(c)&&!titleJobs.get(c).preview&&!c.title&&!c.autoTitle;
      const shown=generating?"正在生成标题…":name;
      const open=button(d,"",name.slice(0,250),()=>{
        if(this.chatId!==c.id){
          if(!this.changeAllowed())return;
          this.clearComposer();
          this.showChat(c.id);
          b.activate(c.id);
          requestTitle(b,c);
        }
        this.closeHistory();this.input.focus({preventScroll:true});
      },"history-open");
      open.setAttribute("aria-current",String(this.chatId===c.id));
      open.append(el(d,"span","history-name",shown.replace(/\s+/g," ").slice(0,100)),
        el(d,"span","history-detail",new Date(c.updated).toLocaleString("zh-CN",{month:"numeric",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"})+" · "+c.messages.length+" 轮"));
      const edit=button(d,"","修改对话标题",()=>this.editHistoryTitle(c,row),"history-edit");
      edit.disabled=!!b.readError;
      if(c.titleFailed&&!c.title)edit.title="自动标题生成失败，点击后可重试拟题";
      const svg=d.createElementNS("http://www.w3.org/2000/svg","svg");
      svg.setAttribute("viewBox","0 0 24 24");
      svg.setAttribute("width","16");svg.setAttribute("height","16");
      svg.setAttribute("aria-hidden","true");
      const pen=d.createElementNS(svg.namespaceURI,"path");
      pen.setAttribute("d","M4 15.5 15.5 4a2.8 2.8 0 0 1 4 4L8 19.5 3 21l1-5.5ZM13.5 6l4 4");
      pen.setAttribute("fill","none");pen.setAttribute("stroke","currentColor");
      pen.setAttribute("stroke-width","1.8");pen.setAttribute("stroke-linejoin","round");
      svg.append(pen);edit.append(svg);
      const del=button(d,"删除","删除这次对话",()=>{
        if(this.job || this.disposed)return;
        if(!this.frame.ownerGlobal.confirm("从本机删除这次对话的全部记录？此操作无法撤销。\n\n"+name.slice(0,110)))return;
        if(!b.remove(c.id))this.notice("另一个窗口还在生成回答，请先停止。");
      },"history-delete");
      open.disabled=del.disabled=!!this.job;
      row.append(open,edit,del);
      list.append(row);
    }
    const enabled=autoTitlesEnabled();
    const auto=button(d,"自动拟题","自动用 GPT-6.2-Sol 概括问答节选，每个新对话仅一次",()=>{
      Services.prefs.setBoolPref(PREF+"autoTitles",!enabled);
      if(enabled){
        for(const [chat,job] of titleJobs)if(!job.preview)cancelTitle(chat);
      } else requestTitle(b,b.chat(this.chatId));
      for(const entry of books.values()){
        for(const p of entry.clients)p.historyStatus();
        entry.release();
      }
    },"auto-titles");
    auto.setAttribute("role","switch");
    auto.setAttribute("aria-checked",String(enabled));
    auto.append(el(d,"span","title-model","GPT-6.2-Sol"),el(d,"span","spacer"),el(d,"span","switch"));
    list.append(auto);
    list.append(el(d,"p","history-foot",enabled?"用少量问答文字生成标题，每个对话自动拟题一次。":"对话保存在本机，可点击铅笔手动拟题。"));
  }
  changeAllowed(){
    if(this.job || !this.historyLoaded)return false;
    return !(this.refs.length || this.input.value || this.clips.length || this.pendingClips) ||
      this.frame.ownerGlobal.confirm("切换对话将清除尚未发送的草稿、截图和引用，继续吗？");
  }
  clearComposer(){
    clearTimeout(this.pasteFallback);
    this.clipToken++;this.pendingClips=0;this.clips=[];this.drawClips();
    this.refs=[];this.pageCache.clear();
    this.input.value="";this.notice("");this.drawRefs();
  }
  paintScope() {
    this.auto.textContent=this.autoPaper?"整篇论文":"仅手动引用";
    this.auto.setAttribute("aria-pressed",String(this.autoPaper));
    this.visionButton.setAttribute("role","switch");
    this.visionButton.setAttribute("aria-checked",String(this.vision));
    this.visionButton.title=this.vision?(this.autoPaper?"附当前页和相关页图，允许按需查看其他页或放大。点击关闭。":"仅发送使用「＋ 当前页」固定的页图，点击关闭。"):"不附 PDF 页图，点击开启图表";
    this.pageButton.title=this.vision?"固定当前 PDF 页的图像和文字，翻页后仍会附带":"附加当前页的文字";
    this.auto.title=this.autoPaper?"每次提问发送整篇 PDF 的可提取文字，按页标记。点击切换至仅手动引用。":"不自动附加页面，点击开启自动阅读";
  }
  async loadSettings() {
    this.models=await availableModels();
    if (this.disposed) return;
    const selected=Services.prefs.getStringPref(PREF+"model","");
    this.model=this.models.find(m=>m.slug===selected)||this.models[0];
    this.fast=this.model.fast && Services.prefs.getBoolPref(PREF+"fast",false);
    this.paintSettings();
  }
  paintSettings() {
    this.modelButton.textContent=this.model.name;
    this.modelButton.title=this.model.slug?"选择模型 · "+this.model.name:"未找到模型缓存，将使用 Codex 默认模型";
    this.modelButton.disabled=!!this.job || !this.model.slug;
    const preferred=Services.prefs.getStringPref(PREF+"reasoningEffort","high");
    this.effort=selectedEffort(this.model,preferred);
    const label=effortName(this.effort);
    this.effortButton.textContent=label;
    this.effortButton.title=this.effort?"推理强度 · "+label:"当前模型未提供推理选项";
    this.effortButton.setAttribute("aria-label",this.effortButton.title);
    this.effortButton.disabled=!!this.job || !this.model.efforts.length;
    this.meter.update();
    this.fastButton.disabled=!!this.job || !this.model.fast;
    this.fastButton.setAttribute("aria-checked",String(this.fast));
    this.fastButton.title=this.model.fast?"Fast 优先处理，可能消耗更多额度":"当前模型未提供 Fast";
  }
  closeModels() {
    this.meter?.hide();
    this.menu.hidden=true;
    this.modelButton.setAttribute("aria-expanded","false");
    this.effortButton.setAttribute("aria-expanded","false");
    this.menuAnchor=null;
  }
  chooseModel() {this.showChoices(false);}
  showChoices(reasoning) {
    const anchor=reasoning?this.effortButton:this.modelButton;
    if(anchor.disabled)return;
    if(this.menuAnchor===anchor) {this.closeModels();return;}
    this.closeHistory();
    this.closeModels();
    const pane=this.menu.parentElement;
    this.menuAnchor=anchor;
    const bottom=pane.getBoundingClientRect().bottom-anchor.getBoundingClientRect().top+6;
    this.menu.style.bottom=bottom+"px";
    const left=anchor.getBoundingClientRect().left-pane.getBoundingClientRect().left;
    this.menu.style.left=(reasoning?Math.max(12,Math.min(left-8,pane.clientWidth-297)):12)+"px";
    this.menu.style.maxHeight=Math.max(90,Math.min(385,pane.clientHeight-bottom-12))+"px";
    this.menu.setAttribute("aria-label",reasoning?"选择推理强度":"选择模型");
    this.menu.classList.toggle("reasoning-menu",reasoning);
    this.menu.replaceChildren();
    const choices=reasoning?this.model.efforts:this.models;
    for(const value of choices) {
      const name=reasoning?effortName(value):value.name;
      const option=button(this.doc,"",reasoning?"推理强度 · "+name:value.slug,()=>{
        if(this.job)return;
        if(reasoning){
          Services.prefs.setStringPref(PREF+"reasoningEffort",value);
          for(const panel of panels.values()){
            if(panel!==this && panel.model && !panel.job)panel.paintSettings();
          }
        }else{
          this.model=value;
          this.fast=value.fast && Services.prefs.getBoolPref(PREF+"fast",false);
          Services.prefs.setStringPref(PREF+"model",value.slug);
        }
        this.closeModels();
        this.paintSettings();
        this.input.focus({preventScroll:true});
      },"option");
      const line=el(this.doc,"span","choice-text");
      line.append(el(this.doc,"span","choice-name",name));
      if(reasoning && effortHints[value])line.append(el(this.doc,"span","choice-detail",effortHints[value]));
      option.append(line);
      option.setAttribute("role","menuitemradio");
      option.setAttribute("aria-checked",String(value===(reasoning?this.effort:this.model)));
      option.dataset.value=reasoning?value:value.slug;
      this.menu.append(option);
    }
    this.menu.hidden=false;
    anchor.setAttribute("aria-expanded","true");
    const active=this.menu.querySelector('[aria-checked="true"]')||this.menu.firstElementChild;
    active?.focus({preventScroll:true});
    if(active)this.menu.scrollTop=active.offsetTop-(this.menu.clientHeight-active.offsetHeight)/2;
  }
  size() {
    const last=this.turns.at(-1);
    if(!this.job && (!last?.contextUsage || last.model!==this.model?.slug)){
      clearTimeout(this.meterTimer);
      this.meterTimer=setTimeout(()=>{if(!this.disposed)this.meter.update();},120);
    }
    this.input.style.height="auto";
    this.input.style.height=Math.min(144,Math.max(56,this.input.scrollHeight))+"px";
    this.submit.disabled = !this.job && (this.pendingClips>0 || !(this.input.value.trim() || this.refs.length || this.clips.length));
  }
  scroll() {this.log.scrollTop = this.log.scrollHeight;}
  link(r, label) {
    const b=button(this.doc,label,"回到原文 · "+r.text.slice(0,220),()=>{
      if (r.position) this.reader.navigate({position:r.position});
      else if (Number.isInteger(r.index)) this.reader.navigate({pageIndex:r.index});
    },"ref");
    return b;
  }
  drawRefs() {
    this.cards.replaceChildren();
    for (const r of this.refs) {
      const card=el(this.doc,"div","card");
      const preview=el(this.doc,"span","quote",(r.pagePin&&this.vision?"页图 · ":"")+r.text.slice(0,240).replace(/\s+/g," "));
      preview.title=r.text.slice(0,600);
      card.append(this.link(r,"["+r.id+"]"+(r.label?" p."+r.label:"")),preview,
        button(this.doc,"×","移除这段引用",()=>{
          this.refs=this.refs.filter(x=>x!==r);
          this.drawRefs();
        },"remove"));
      this.cards.append(card);
    }
    this.input.placeholder=this.refs.length?"问 Codex，留空发送可解释选段…":"问 Codex… 可粘贴图片";
    this.count.textContent=this.refs.length ? this.refs.length+" 段引用" : "";
    this.cards.scrollTop=this.cards.scrollHeight;
    this.size();
  }
  renderAnswer(container,answer,currentRefs=[]) {
    updateMarkdown(this,container,answer,currentRefs);
  }
  busy(active) {
    this.submit.textContent=active?"■":"↑";
    this.submit.title=active?"停止生成":"发送  Enter";
    this.submit.setAttribute("aria-label",this.submit.title);
    this.input.readOnly=active;
    this.pageButton.disabled=active;
    this.closeHistory();this.historyStatus();
    this.pasteButton.disabled=active;
    this.auto.disabled=active;
    this.visionButton.disabled=active;
    this.closeModels();
    if (this.model) this.paintSettings();
    this.size();
  }
  async send() {
    if (this.job || this.pendingClips || !(this.input.value.trim() || this.refs.length || this.clips.length)) return;
    await Promise.all([this.settingsReady,this.historyReady]);
    if (this.job || this.disposed || this.pendingClips) return;
    const refs=this.refs,clips=this.clips;
    const question=this.input.value.trim() || (clips.length?"请解读我粘贴的图片，说明重要细节和结论。":this.vision&&refs.some(r=>r.pagePin)
      ?"结合页面图像解读图表，说明最重要的结论和支持证据，请标明页码。"
      :"请解释所选原文的核心意思和关键术语。");
    const auto=this.autoPaper;
    const pinned=refs.filter(r=>r.pagePin).map(r=>r.index+1);
    const vision=this.vision && (auto || pinned.length>0);
    if ((vision || clips.length) && this.model.vision===false) {this.notice("该模型不支持图像，请更换模型，或移除图片并关闭图表。");return;}
    if (!vision && refs.some(r=>r.scan)) {this.notice("扫描页没有可用文字，请打开图表或移除该引用。");return;}
    const session=this.chatId;
    const job=this.job={cancelled:false,vision,clips,model:this.model,effort:this.effort,fast:this.fast,stage:"启动 Codex",start:Date.now()};
    job.draftQuestion=question;
    job.draftRefs=refs;
    job.onUsage=()=>{if(!this.disposed&&this.job===job)this.meter.update();};
    this.empty.hidden=true;
    this.refs=[];
    this.clips=[];this.drawClips();
    this.input.value="";
    this.drawRefs();
    this.busy(true);
    this.notice("");
    const block=el(this.doc,"article");
    const user=el(this.doc,"div","question",question);
    const links=el(this.doc,"div","links");
    for (const [i,c] of clips.entries()) {
      const thumb=el(this.doc,"img","sent-clip");
      thumb.src=c.thumb;thumb.alt="截图 "+(i+1);
      thumb.title=thumb.alt+" · "+c.label;
      links.append(thumb);
    }
    for (const r of refs) links.append(this.link(r,"["+r.id+"]"+(r.label?" p."+r.label:"")));
    const sources=el(this.doc,"div","sources");
    sources.hidden=true;
    const sentPages=new Map();
    job.onVisual=(n,cropped)=>{
      if(this.disposed || job.done)return;
      sources.hidden=false;
      let chip=sentPages.get(n);
      if(!chip) {
        chip=this.link({text:"PDF 页图 "+n,index:n-1},"页图 p."+n);
        sources.append(chip);
        sentPages.set(n,chip);
      }
      if(cropped)chip.textContent="放大 p."+n;
    };
    const prompt=async()=>{
      let paper={mode:"manual"};
      let source;
      if(auto || vision) {
        try {source=new Paper(this,job);}
        catch {throw Error("PDF 尚未完成加载，问题未发送。请稍后重试。");}
      }
      if(auto) {
        job.stage="正在读取论文";
        job.paper=source;
        paper=await source.fullText();
        if(job.done)return "";
        const missing=paper.missingPages;
        const total=paper.totalPages;
        sources.hidden=false;
        sources.append(el(this.doc,"span","coverage","文字 · "+(total-missing.length)+" / "+total+" 页"));
        if(missing.length){
          const detail=el(this.doc,"span","unread","无文字层或未提取："+(missing.length===total?"全部页面":missing.slice(0,12).join("、")+(missing.length>12?" 等":"")));
          detail.title=missing.join("、");
          sources.append(detail);
        }
      }
      if(vision) {
        const targets=auto?visualTargets(paper,refs,question,this.turns.at(-1)?.imagePages):pinned;
        const info=await prepareVisuals(job,source,targets);
        if(job.done)return "";
        if(info.failedImages.some(n=>pinned.includes(n)))throw Error("指定页图生成失败，引用已保留，请重试。");
        Object.assign(paper,info);
        if(info.failedImages.length) this.notice("未能生成页图："+info.failedImages.join("、"));
      }
      job.stage="正在连接 Codex";
      if(clips.length)paper.clipboardImageCount=clips.length;
      const payload=promptFor(this.title,this.turns,refs,question,paper);
      job.estimatedInput=textEstimate(payload);
      job.onUsage();
      return payload;
    };
    const pending=el(this.doc,"div","pending");
    const activity=el(this.doc,"span","activity");
    const stop=button(this.doc,"停止","停止并保留问题和引用",()=>this.stop(),"stop");
    pending.append(activity,stop);
    const body=el(this.doc,"div","answer streaming");

    body.hidden=true;
    body.setAttribute("aria-busy","true");
    const update=()=>{
      const elapsed=Math.floor((Date.now()-job.start)/1000);
      activity.textContent=(job.awaiting?"等待你的确认":job.stage)+" · "+elapsed+" 秒"+(body.hidden && !job.awaiting && elapsed>=20?"，可停止后重试":"");
    };
    update();
    const tick=setInterval(update,1000);
    const approvals=el(this.doc,"div","approvals");
    job.approve=(label,detail,respond)=>{
      if (this.disposed || job.done) return;
      const card=el(this.doc,"div","approval");
      const actions=el(this.doc,"div","actions");
      job.awaiting=true;
      job.pause();
      const choose=ok=>{
        if(!card.parentNode || job.done)return;
        card.remove();
        job.awaiting=approvals.childElementCount>0;
        respond(ok);
        if(job.awaiting)job.stage="等待你的确认";
        update();
      };
      actions.append(button(this.doc,"拒绝","拒绝请求",()=>choose(false)),
        button(this.doc,"允许","仅允许上述请求",()=>choose(true),"allow"));
      card.append(el(this.doc,"b","",label),el(this.doc,"pre","",detail),actions);
      approvals.append(card);
      update();
      this.scroll();
    };
    block.append(links,user,sources,body,approvals,pending);
    this.log.append(block);
    this.scroll();
    let displayed="", latest="", scheduled=null;
    job.archive=(answer,partial=false)=>{
      if(job.archived || !answer?.trim())return;
      job.archived=true;
      const turn={question,answer,refs,partial,contextUsage:job.contextUsage,model:job.model?.slug||"",time:Date.now(),
        clipCount:clips.length,imagePages:[...sentPages.keys()],
        coverage:sources.querySelector(".coverage")?.textContent||""};
      if(this.book && !this.historyFailed) {
        this.book.append(session,turn);
        if(!this.disposed)this.turns=this.book.chat(session).messages.filter(t=>!t.partial);
      } else if(!partial)this.turns.push(turn);
    };
    job.interrupted=()=>job.archive(latest,true);
    const following=()=>this.log.scrollHeight-this.log.scrollTop-this.log.clientHeight<38;
    const paint=()=>{
      scheduled=null;
      if (this.disposed || displayed===latest) return;
      const follow=following();
      body.hidden=!latest;
      this.renderAnswer(body,latest,refs);
      displayed=latest;
      if(!job.contextUsage){
        job.estimatedAnswer=textEstimate(latest);
        job.onUsage();
      }
      update();
      if (follow) this.scroll();
    };
    job.onText=text=>{
      latest=text;
      if (!displayed) paint();
      else if (scheduled===null) scheduled=setTimeout(paint,latest.length>8000?140:65);
    };
    const finalize=(answer,partial)=>{
      const follow=following();
      body.hidden=false;
      body.classList.remove("streaming");
      body.removeAttribute("aria-busy");
      approvals.remove();
      this.renderAnswer(body,answer,refs);
      pending.replaceWith(this.answerActions(answer,partial));
      if (follow) this.scroll();
    };
    try {
      const answer=await askCodex(prompt,job);
      if (this.disposed) return;
      job.archive(answer);
      finalize(answer,false);
    } catch(e) {
      if (this.disposed) return;
      if (latest.trim()) {job.interrupted();finalize(latest,true);}
      else block.remove();
      this.empty.hidden=this.log.querySelector("article")!==null;
      this.input.value=question;
      this.refs=refs;
      this.clips=clips;this.drawClips();
      this.drawRefs();
      this.notice(job.cancelled?"已停止，问题和引用已保留。":e.message || "请求失败，请检查 Codex 登录。");
    } finally {
      if (scheduled!==null) clearTimeout(scheduled);
      clearInterval(tick);
      this.job=null;
      if (!this.disposed) {
        const atEnd=following();
        this.busy(false);
        if(atEnd)this.scroll();
      }
    }
  }
  stop() {
    if (!this.job) return;
    this.job.cancel?.();
  }
  reset() {
    if(!this.changeAllowed())return;
    this.closeHistory();
    this.clearComposer();
    if(this.book) {this.showChat(null);this.book.activate(null);}
    else {this.turns=[];this.log.replaceChildren(this.empty);this.empty.hidden=false;}
    this.input.focus({preventScroll:true});
  }
  destroy() {
    if (this.disposed) return;
    this.disposed=true;
    this.releaseTypesetting?.();
    this.releaseTypesetting=null;
    clearTimeout(this.meterTimer);
    this.job?.interrupted?.();
    this.book?.disconnect(this);
    clearTimeout(this.zoomTimer);clearTimeout(this.pasteFallback);this.clips=[];
    this.pageCache.clear();this.cacheDoc=null;
    this.stop();
    panels.delete(this.frame);
    for (const w of this.listeners.keys()) {
      try {w.removeEventListener("keydown",this.hotkey,true);} catch {}
    }
    try {
      this.detach();
      this.reader._iframeWindow.removeEventListener("unload",this.close);
      this.reader._iframeWindow.document.querySelectorAll(".cr-action").forEach(e=>e.remove());
    } catch {}
  }
}

function panelFor(reader) {
  if (reader._type !== "pdf" || !reader._iframeWindow || !reader._iframe?.isConnected ||
      (!reader.tabID && reader._iframe.id !== "reader")) return null;
  const frame=reader._iframe;
  if (!panels.has(frame)) panels.set(frame,new Panel(reader));
  const panel=panels.get(frame);
  panel.bind();
  return panel;
}
function toolbarButton(doc,panel) {
  const b=button(doc,"Codex","展开或收起 Codex  "+toggleKey(),()=>panel.toggle(),"cr-action cr-open");
  b.style.cssText="display:inline-flex;align-items:center;justify-content:center;cursor:pointer;padding:0 7px;height:24px;width:auto;font:600 12px system-ui;border:0;border-radius:6px;color:light-dark(#043A94,#CFDFEA);background:light-dark(#EFF0F2,#121823);color-scheme:light dark";
  return b;
}
function toolbar({reader,doc,append}) {
  const p=panelFor(reader);
  if (p) append(toolbarButton(doc,p));
}
function popup({reader,doc,params,append}) {
  const p=panelFor(reader);
  const a=params?.annotation;
  if (!p || !a?.text) return;
  const ref=selection(reader._internalReader?._lastView,a);
  if (!ref) return;
  const b=button(doc,"＋ 加入 Codex     "+key(),"将选中的原文加入引用",()=>{
    p.open();p.add(ref);
  },"cr-action toolbar-button wide-button");
  b.style.cssText="width:100%;cursor:pointer;white-space:pre;font-weight:500;min-height:24px;";
  b.addEventListener("mousedown",e=>e.preventDefault());
  append(b);
}
function refresh() {
  for (const p of panels.values()) if (!p.frame.isConnected) p.destroy();
  for (const reader of Zotero.Reader._readers) {
    try {
      const p=panelFor(reader);
      if (!p) continue;
      const doc=reader._iframeWindow.document;
      const end=doc.querySelector(".toolbar .end .custom-sections");
      if (end && !end.querySelector(".cr-open")) end.append(toolbarButton(doc,p));
    } catch (e) {Zotero.debug("Codex Reader: "+e);}
  }
}
function startup() {
  Zotero.Reader.registerEventListener("renderToolbar",toolbar,PLUGIN);
  Zotero.Reader.registerEventListener("renderTextSelectionPopup",popup,PLUGIN);
  timer=setInterval(refresh,1100);
  refresh();
}
async function shutdown() {
  clearInterval(timer);
  Zotero.Reader.unregisterEventListener("renderToolbar",toolbar);
  Zotero.Reader.unregisterEventListener("renderTextSelectionPopup",popup);
  for (const p of panels.values()) p.destroy();
  for(const chat of titleJobs.keys())cancelTitle(chat);
  await Promise.allSettled([...pendingHistory]);
}
function install(){}
function uninstall(){}
function onMainWindowLoad(){refresh();}
function onMainWindowUnload({window}) {
  for (const p of panels.values()) if (p.frame.ownerGlobal===window) p.destroy();
}
