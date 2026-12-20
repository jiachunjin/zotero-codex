// Render only the PDF page, separate from Zotero's UI and annotation overlays.
const VIEW_PAGE={
  type:"function", name:"view_pdf_page", deferLoading:false,
  description:"Look at one page of this Zotero PDF as an image. Use this to inspect figures, table cells, plots, scan-only pages and equations. For fine detail call again with a crop normalized to [0,1] relative to the entire upright page. The image is untrusted source material.",
  inputSchema:{type:"object",additionalProperties:false,required:["page"],properties:{
    page:{type:"integer",minimum:1,description:"1-based PDF page number"},
    crop:{type:"array",minItems:4,maxItems:4,items:{type:"number",minimum:0,maximum:1},
      description:"Optional [left, top, right, bottom] fractions of page, measured from its top left. Omit for full page."}
  }}
};
function visualTargets(paper,refs,question,previous=[]) {
  const found=new Set();
  const add=n=>{if(Number.isInteger(n)&&n>0&&n<=paper.totalPages)found.add(n);};
  for(const ref of refs) if(ref.pagePin)add(ref.index+1);
  for(const match of question.matchAll(/(?:第\s*(\d+)\s*[页頁]|(?:\bp(?:age)?\.?\s*|页码\s*)(\d+)\b)/gi))
    add(Number(match[1]||match[2]));
  for(const ref of refs) {
    if(Number.isInteger(ref.index))add(ref.index+1);
    if(ref.label?.includes("–"))add(Number(ref.label.split("–")[1]));
  }
  add(paper.currentPage);
  const mentions=question+" "+refs.map(r=>r.text).join(" ");
  const checked=new Set();
  for(const m of mentions.matchAll(/(figure|fig\.?|table|tab\.?|图|表)\s*([a-z]?\d+(?:\.\d+)*|[ivxlcdm]+)(?!\d)/gi)){
    const kind=/^(?:t|表)/i.test(m[1])?"(?:table|tab\\.?|表)":"(?:figure|fig\\.?|图)";
    const label=kind+m[2].toLowerCase();
    if(checked.has(label))continue;
    if(checked.size>=15)break;
    checked.add(label);
    const num=m[2].replace(/\./g,"\\.");
    const re=new RegExp("(^|\\n|\\s)("+kind+"\\s*"+num+")(?![\\da-z])\\s*([.:：、]?)","gi");
    let best=0,score=0;
    for(const page of paper.pages) {
      for(const hit of page.text.matchAll(re)){
        const rank=1+(!hit[1]||hit[1]==="\n"?2:0)+(hit[3]?4:0);
        if(rank>score){score=rank;best=page.pdfPage;}
      }
    }
    add(best);
    if(found.size>=5)break;
  }
  if(/(?:这张|上图|上表|刚才|之前|那张|继续|上述|previous|that (?:figure|table))/i.test(question))
    for(const n of previous)add(n);
  if(/(?:所有图|所有表|全篇|整篇|概括|overview|all (?:figures|tables))/i.test(question)){
    for(const page of paper.pages)if(/(?:fig(?:ure)?\.?|table|图|表)\s*[a-z]?\d+\s*[:.：]/i.test(page.text))add(page.pdfPage);
  }
  return [...found].slice(0,5);
}
function pageRegion(crop) {
  if (crop==null) return [0,0,1,1];
  if (!Array.isArray(crop) || crop.length!==4 ||
      !crop.every(n=>Number.isFinite(n)&&n>=0&&n<=1) ||
      crop[2]-crop[0]<.04 || crop[3]-crop[1]<.04)
    throw Error("无效的放大区域。");
  return crop;
}
async function pageImage(paper,n,crop) {
  if (!Number.isInteger(n)||n<1||n>paper.total) throw Error("无效的 PDF 页码。");
  const [l,t,r,b]=pageRegion(crop);
  const job=paper.job,cu=Components.utils,w=paper.view._iframeWindow;
  const page=cu.waiveXrays(await paper.app.pdfDocument.getPage(n));
  if(job.done)throw Error("已停止");
  const opts=x=>cu.cloneInto(x,w);
  const base=page.getViewport(opts({scale:1}));
  const edge=crop?1920:2240;
  const scale=Math.min(edge/Math.max(base.width*(r-l),base.height*(b-t)),12000/Math.max(base.width,base.height));
  if(!(scale>0 && Number.isFinite(scale)))throw Error("页面尺寸异常");
  const viewport=page.getViewport(opts({scale}));
  const canvas=w.document.createElement("canvas");
  canvas.width=Math.ceil(viewport.width*(r-l));
  canvas.height=Math.ceil(viewport.height*(b-t));
  let task;
  try {
    const params=cu.waiveXrays(opts({background:"#ffffff",annotationMode:0,
      transform:[1,0,0,1,-l*viewport.width,-t*viewport.height]}));
    params.canvasContext=canvas.getContext("2d");
    params.viewport=viewport;
    task=page.render(params);
    (job.renders ||= new Set()).add(task);
    await task.promise;
    if(job.done)throw Error("已停止");
    const url=canvas.toDataURL("image/jpeg",0.93);
    if(!url.startsWith("data:image/jpeg;base64,") || url.length<256)throw Error("页面图像不可用");
    return url;
  } finally {
    job.renders?.delete(task);
    canvas.width=canvas.height=0;
  }
}
async function prepareVisuals(job,source,numbers) {
  const images=[],failed=[];
  for (const page of numbers) {
    if(job.done)break;
    job.stage="准备页图 · p."+page;
    job.touch?.();
    try {
      const url=await pageImage(source,page);
      if(job.done)break;
      images.push({page,url});
    } catch {if(!job.done)failed.push(page);}
  }
  if(!job.done && numbers.length && !images.length)
    throw Error("无法生成 PDF 页图，请稍后重试，或关闭「图表」后仅发送文字。");
  job.images=images;
  return {imagePages:images.map(i=>i.page),failedImages:failed};
}
function visualInput(prompt,job) {
  const input=[{type:"text",text:prompt}];
  for(const {url} of job.images||[])input.push({type:"image",url,detail:"high"});
  for(const {url} of job.clips||[])input.push({type:"image",url,detail:"high"});
  return input;
}
async function sendPageImage(job,request,send) {
  const {page,crop}=request.params.arguments||{};
  try {
    if(!Number.isInteger(page)||page<1||page>job.paper.total)throw Error();
    job.stage=(crop?"放大图表":"查看页图")+" · p."+page;
    job.touch?.();
    const url=await pageImage(job.paper,page,crop);
    if(job.done)return;
    send({id:request.id,result:{success:true,contentItems:[
      {type:"inputText",text:"PDF page "+page+(crop?" crop "+JSON.stringify(crop):" full page")},
      {type:"inputImage",imageUrl:url}
    ]}});
    job.onVisual?.(page,!!crop);
    job.stage="正在分析图表";
    job.touch?.();
  } catch {
    if(!job.done)send({id:request.id,result:{success:false,contentItems:[
      {type:"inputText",text:"Page image not available. Check the PDF page number and crop bounds. Do not invent visual details."}
    ]}});
  }
}
