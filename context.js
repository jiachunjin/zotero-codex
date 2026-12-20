// The app server reports both cumulative cost and the last model call.
// Only the last call describes context occupancy; cached tokens are included.
function contextReading(usage) {
  const last=usage?.last;
  if(!last)return null;
  const valid=n=>Number.isSafeInteger(n)&&n>=0;
  const used=valid(last.totalTokens)?last.totalTokens:
    valid(last.inputTokens)&&valid(last.outputTokens)?last.inputTokens+last.outputTokens:null;
  if(!valid(used))return null;
  const window=usage.modelContextWindow;
  return {used,limit:valid(window)&&window>0?window:null};
}
function textEstimate(text) {
  if(!text)return 0;
  let latin=0,other=0;
  for(const ch of text) {
    if(ch.charCodeAt(0)<128)latin++;else other++;
  }
  return Math.ceil(latin/3.7+other);
}
function usagePercent(used,limit) {
  if(!(limit>0))return "—";
  const n=100*used/limit;
  if(n>0 && n<1)return "<1%";
  if(n>99 && n<100)return ">99%";
  return Math.round(n)+"%";
}

class ContextMeter {
  constructor(panel) {
    this.panel=panel;
    const d=panel.doc;
    const b=this.button=button(d,"","上下文用量",()=>{
      if(this.pinned)this.hide();
      else {this.pinned=true;this.show();}
    },"ctx-meter");
    b.setAttribute("aria-expanded","false");
    const ns="http://www.w3.org/2000/svg";
    const svg=d.createElementNS(ns,"svg");
    svg.setAttribute("viewBox","0 0 24 24");
    svg.setAttribute("width","18");
    svg.setAttribute("height","18");
    svg.setAttribute("aria-hidden","true");
    for(const name of ["track","arc"]){
      const c=d.createElementNS(ns,"circle");
      for(const [k,v] of Object.entries({cx:12,cy:12,r:9,fill:"none","stroke-width":3,"class":name}))
        c.setAttribute(k,v);
      if(name==="arc"){
        this.arc=c;
        c.setAttribute("transform","rotate(-90 12 12)");
        c.setAttribute("stroke-linecap","butt");
      }
      svg.append(c);
    }
    this.percent=el(d,"span","ctx-percent","—");
    b.append(svg,this.percent);
    this.pop=el(d,"div","ctx-pop");
    this.pop.hidden=true;
    this.pop.setAttribute("role","tooltip");
    this.pop.id="codex-context-info";
    b.setAttribute("aria-describedby",this.pop.id);
    this.heading=el(d,"strong","","上下文窗口");
    this.source=el(d,"span","ctx-source");
    const top=el(d,"div","ctx-line");
    top.append(this.heading,this.source);
    this.values=el(d,"div","ctx-values");
    this.progress=el(d,"div","ctx-bar");
    this.fill=el(d,"div","ctx-fill");
    this.progress.append(this.fill);
    this.detail=el(d,"div","ctx-detail");
    this.note=el(d,"div","ctx-note");
    this.pop.append(top,this.values,this.progress,this.detail,this.note);
    b.addEventListener("mouseenter",()=>this.show());
    b.addEventListener("mouseleave",()=>{if(!this.pinned)this.hide();});
    b.addEventListener("focus",()=>this.show());
    b.addEventListener("blur",()=>this.hide());
    panel.pane.addEventListener("pointerdown",e=>{
      if(!b.contains(e.target)&&!this.pop.contains(e.target))this.hide();
    });
    panel.pane.addEventListener("keydown",e=>{
      if(!this.pop.hidden && e.key==="Escape"){
        e.preventDefault();e.stopPropagation();this.hide();
      }
    },true);
  }
  show(){
    if(!this.panel.menu.hidden||!this.panel.drawer.hidden)return;
    this.update();
    this.pop.style.bottom=(this.panel.pane.getBoundingClientRect().bottom-this.button.getBoundingClientRect().top+6)+"px";
    this.pop.hidden=false;
    this.button.setAttribute("aria-expanded","true");
  }
  hide(){
    this.pinned=false;
    this.pop.hidden=true;
    this.button.setAttribute("aria-expanded","false");
  }
  update(){
    const p=this.panel, job=p.job,model=p.model;
    if(!model)return;
    const last=p.turns.at(-1);
    const previous=last?.model===model.slug?last?.contextUsage:null;
    const reading=job?job.contextUsage:previous;
    const measured=Number.isSafeInteger(reading?.used)&&reading.used>=0;
    let limit=reading?.limit||previous?.limit||model.windowSize;
    if(!Number.isSafeInteger(limit)||limit<=0)limit=null;
    let used;
    if(measured)used=reading.used;
    else if(job?.estimatedInput!=null)used=job.estimatedInput+(job.estimatedAnswer||0);
    else {
      const question=job?.draftQuestion||p.input.value;
      const refs=job?.draftRefs||p.refs;
      used=p.turns.length||refs.length||question?
        textEstimate(promptFor(p.title,p.turns,refs,question)):0;
    }
    const ratio=limit?Math.min(1,used/limit):0;
    const pct=usagePercent(used,limit);
    const format=n=>n.toLocaleString("en-US");
    const source=measured?(job?"本轮实测":"上轮实测"):"文字估算";
    const warn=ratio>=.9;
    const circumference=2*Math.PI*9;
    this.arc.setAttribute("stroke-dasharray",(ratio*circumference)+" "+circumference);
    this.button.classList.toggle("near-limit",warn);
    this.pop.classList.toggle("near-limit",warn);
    this.percent.textContent=(!measured&&used&&limit?"≈":"")+pct;
    this.source.textContent=source;
    this.values.textContent=format(used)+" / "+(limit?format(limit):"未知")+" tokens";
    this.fill.style.width=ratio*100+"%";
    this.detail.textContent=limit?"已用 "+pct+" · 剩余 "+format(Math.max(0,limit-used))+" tokens":"等待 Codex 返回窗口容量";
    this.note.textContent=measured?
      (limit&&!reading.limit?"窗口容量为估计值。":"")+"按最近一次调用统计，含实际带入的历史和材料，不含未发送的草稿。":
      (job?.estimatedInput!=null?"按本轮文字估算，尚未计入图片、工具和系统开销。":
        "按可带入的近期问答、引用和草稿估算，未计入全文、图片与系统开销。");
    this.button.setAttribute("aria-label","上下文窗口，"+source+"，"+this.values.textContent+"，"+this.detail.textContent);
    this.button.removeAttribute("title");
  }
}
