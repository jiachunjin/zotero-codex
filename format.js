// Tokenize locally. Neither model HTML nor remote images enter Zotero's privileged document.
// Consume multiline math BEFORE paragraph and Setext heading detection. A lone
// '=' between two lines is an equation operator, not a Markdown heading.
function displayMath(state,start,end,silent) {
  if (state.sCount[start]-state.blkIndent>=4) return false;
  const line=n=>state.src.slice(state.bMarks[n]+state.tShift[n],state.eMarks[n]).trim();
  const first=line(start);
  const match=first.match(/^(\\\[|\$\$|\[$|\\begin\{(equation\*?|align\*?|gather\*?|multline\*?)\})/);
  if(!match)return false;
  const open=match[1],env=match[2];
  const close=env?"\\end{"+env+"}":open==="$$"?"$$":open==="["?"]":"\\]";
  if(first.length>open.length && first.endsWith(close))return false;
  const lines=[first.slice(open.length)];
  let n=start+1;
  for(;n<end && n-start<=150;n++) {
    if(!state.isEmpty(n) && state.sCount[n]<state.blkIndent)return false;
    const current=line(n);
    if(/^(\x60{3,}|~{3,})/.test(current))return false;
    if(current.endsWith(close) && (open!=="["||current==="]")){
      lines.push(current.slice(0,-close.length));
      break;
    }
    if(current===open && open!=="$$")return false;
    lines.push(current);
  }
  // Do not let an unfinished streaming formula turn into a heading.
  if(n>=end && state.env.streaming && (open!=="[" || /[\\_^]/.test(lines.join("")))){
    if(silent)return true;
    const partial=state.push("tex_pending","",0);
    partial.block=true;
    state.line=end;
    return true;
  }
  if(n>=end || n-start>150)return false;
  let body=lines.join("\n").trim();
  if(!body || body.length>16384)return false;
  if(open==="[" && !(/\\[A-Za-z]+|[_^]\{/.test(body)))return false;
  if(silent)return true;
  if(env)body=open+"\n"+body+"\n"+close;
  const token=state.push("tex","",0);
  token.block=true;
  token.content=body;
  token.map=[start,n+1];
  state.line=n+1;
  return true;
}

let mdParser;
function markdownParser() {
  if (mdParser) return mdParser;
  const md=new MarkdownIt({html:false,linkify:true,breaks:false,maxNesting:32});
  md.linkify.set({fuzzyEmail:false,fuzzyLink:false});
  md.block.ruler.before("table","display_math",displayMath,{alt:["paragraph","reference","blockquote","list"]});
  md.inline.ruler.before("escape","tex",(state,silent)=>{
    const {src,pos}=state;
    const left=["\\(","\\[","$$","$"].find(x=>src.startsWith(x,pos));
    if (!left) return false;
    if (left==="$" && /\s/.test(src[pos+1]||"")) return false;
    const right=({"\\(":"\\)","\\[":"\\]"})[left] || left;
    const start=pos+left.length;
    let end=src.indexOf(right,start);
    while (end!==-1 && src[end-1]==="\\") end=src.indexOf(right,end+right.length);
    if(end<=start || end-start>4096) return false;
    if(left==="$" && (/\s/.test(src[end-1]) || /\d/.test(src[end+1]||""))) return false;
    if(!silent){
      const token=state.push("tex","",0);
      token.content=src.slice(start,end).trim();
      token.block=left==="$$" || left==="\\[";
    }
    state.pos=end+right.length;
    return true;
  });
  mdParser=md;
  return md;
}
function markdownTokens(source,streaming=false) {
  // Some responses put a blank line between each pair of pipe-delimited rows.
  const lines=source.replace(/\r\n?/g,"\n").split("\n");
  let fence="";
  for(let i=0;i<lines.length;i++){
    const mark=lines[i].match(/^ {0,3}(\x60{3,}|~{3,})/);
    if(mark) {
      if(!fence) fence=mark[1];
      else if(mark[1].startsWith(fence)) fence="";
    }
    if(!fence && /^\s*\|.*\|\s*$/.test(lines[i]) && /^\s*$/.test(lines[i+1]??"x") && /^\s*\|.*\|\s*$/.test(lines[i+2]||""))
      lines[++i]=null;
  }
  return markdownParser().parse(lines.filter(line=>line!==null).join("\n"),{streaming});
}
function webURL(raw) {
  try {
    const u=new URL(raw);
    if (["https:","http:"].includes(u.protocol) && !u.username && !u.password) return u.href;
  } catch {}
  return null;
}
// Zotero uses a XUL document. Give KaTeX a narrow, document-bound DOM facade
// that creates XHTML spans explicitly. Never parse user-provided HTML.
const texDocuments=new WeakMap();
function attachTypesetting(doc) {
  let record=texDocuments.get(doc);
  if(!record) {
    const faces=[];
    const engine=createTexEngine({
      compatMode:"CSS1Compat",
      createDocumentFragment:()=>doc.createDocumentFragment(),
      createTextNode:value=>doc.createTextNode(value),
      createElement(tag) {
        if(tag!=="span")throw Error("Unsupported TeX element");
        return el(doc,"span");
      },
      createElementNS(ns,tag) {
        if(ns==="http://www.w3.org/1998/Math/MathML" && tag!=="annotation-xml")
          return doc.createElementNS(ns,tag);
        if(ns==="http://www.w3.org/2000/svg" && ["svg","path","line"].includes(tag))
          return doc.createElementNS(ns,tag);
        throw Error("Unsupported TeX namespace");
      }
    });
    for(const [family,weight,style,encoded] of TEX_FONTS){
      try {
        const bytes=Uint8Array.from(atob(encoded),v=>v.charCodeAt(0));
        const face=new doc.defaultView.FontFace(family,bytes.buffer,{weight,style});
        doc.fonts.add(face);
        faces.push(face);
        face.loaded.catch(()=>Zotero.debug("Codex Reader: could not load "+family));
      } catch(e) { Zotero.debug("Codex Reader: font setup failed "+e); }
    }
    record={engine,faces,cache:new Map(),users:0};
    texDocuments.set(doc,record);
  }
  record.users++;
  return ()=>{
    if(--record.users!==0)return;
    texDocuments.delete(doc);
    record.cache.clear();
    for(const font of record.faces)try{doc.fonts.delete(font);}catch{}
  };
}
function formula(doc,token) {
  const {engine,cache}=texDocuments.get(doc);
  const key=(token.block?"D":"I")+token.content;
  const stored=cache.get(key);
  if(stored)return stored.cloneNode(true);
  const box=el(doc,"span",token.block?"formula display-formula":"formula");
  try {
    engine.render(token.content,box,{output:"htmlAndMathml",displayMode:!!token.block,
      trust:false,throwOnError:true,strict:"ignore",maxSize:8,maxExpand:500});
    box.title=token.content;
    if(cache.size>=64)cache.delete(cache.keys().next().value);
    cache.set(key,box.cloneNode(true));
  } catch {box.replaceChildren(el(doc,"code","",token.content));}
  return box;
}
function markdownView(panel,text,refs,streaming=false) {
  const d=panel.doc;
  const root=d.createDocumentFragment();
  const lookup=new Map([...panel.turns.flatMap(t=>t.refs),...refs].map(r=>[r.id,r]));
  const allowed=new Set("p h1 h2 h3 h4 h5 h6 ul ol li strong em s blockquote table thead tbody tr th td".split(" "));
  function walk(tokens,base){
    const stack=[base];
    for(const t of tokens) {
      const node=stack.at(-1);
      if(t.hidden) continue;
      if(t.nesting<0){if(stack.length>1)stack.pop();continue;}
      if(t.nesting>0) {
        const href=t.type==="link_open" && webURL(t.attrGet("href"));
        const target=el(d,href?"a":allowed.has(t.tag)?t.tag:"span");
        if(href){
          target.href=href;
          target.title=href;
          target.rel="noreferrer noopener";
          target.addEventListener("click",e=>{e.preventDefault();Zotero.launchURL(href);});
          target.addEventListener("auxclick",e=>e.preventDefault());
        }
        if(t.tag==="ol" && t.attrGet("start")) target.start=Number(t.attrGet("start"));
        if(t.tag==="th") target.scope="col";
        if(["th","td"].includes(t.tag)){
          const align=t.attrGet("style")?.match(/^text-align:(right|center|left)$/)?.[1];
          if(align)target.style.textAlign=align;
        }
        if(t.tag==="table"){
          const wrap=el(d,"div","table-box scroll-x");
          wrap.tabIndex=0;
          wrap.setAttribute("role","region");
          wrap.setAttribute("aria-label","表格，可横向滚动");
          node.append(wrap); wrap.append(target);
        } else node.append(target);
        stack.push(target);
        continue;
      }
      switch(t.type){
        case "inline": walk(t.children||[],node);break;
        case "text":
          if(node.closest?.("a")) {node.append(t.content);break;}
          for(const piece of t.content.split(/(\[(?:pp?\.?\s*)?\d{1,8}(?:\s*[-–—]\s*\d{1,8})?\]|<br\s*\/?>)/gi)){
            if(!piece) continue;
            if(/^<br\s*\/?>$/i.test(piece)){node.append(el(d,"br"));continue;}
            const range=/^\[pp?\.?\s*(\d+)\s*[-–—]\s*(\d+)\]$/i.exec(piece);
            if(range && +range[1]>0 && +range[2]>+range[1]) {
              const group=el(d,"span","page-range");
              for(const n of range.slice(1)){
                if(group.childNodes.length)group.append("–");
                group.append(panel.link({index:Number(n)-1,text:"PDF 第 "+n+" 页"},"[p."+n+"]"));
              }
              node.append(group);
              continue;
            }
            const page=/^\[p\.?\s*(\d+)\]$/i.exec(piece)?.[1];
            const r=page && Number(page)>0 ? {index:Number(page)-1,text:"PDF 第 "+page+" 页"} :
              piece.startsWith("[") && lookup.get(Number(piece.slice(1,-1)));
            node.append(r?panel.link(r,piece):piece);
          }
          break;
        case "softbreak": case "hardbreak":node.append(el(d,"br"));break;
        case "hr":node.append(el(d,"hr"));break;
        case "tex_pending":node.append(el(d,"span","formula-pending","正在排版公式…"));break;
        case "tex":node.append(formula(d,t));break;
        case "code_inline":node.append(el(d,"code","",t.content));break;
        case "code_block":case "fence":{
          const wrap=el(d,"div","snippet"), bar=el(d,"div","snippet-bar");
          const lang=t.info.trim().split(/\s/)[0].slice(0,30);
          const copy=button(d,"复制代码","复制代码",()=>{
            Zotero.Utilities.Internal.copyTextToClipboard(t.content);
            copy.textContent="已复制";
            setTimeout(()=>copy.textContent="复制代码",1200);
          },"copy-code");
          bar.append(el(d,"span","",lang||"代码"),copy);
          const pre=el(d,"pre","scroll-x");
          pre.append(el(d,"code","",t.content.replace(/\n$/,"")));
          wrap.append(bar,pre);node.append(wrap);
          break;
        }
        case "image": node.append(t.content||"图片");break;
        default: if(t.content)node.append(t.content);
      }
    }
  }
  walk(markdownTokens(text,streaming),root);
  return root;
}
function updateMarkdown(panel,container,text,refs) {
  try {
    const next=markdownView(panel,text,refs,container.classList.contains("streaming"));
    // Keep completed blocks and their focus, selection and horizontal scroll position.
    let old=container.firstChild;
    for(const part of Array.from(next.childNodes)){
      if(!old){container.append(part);continue;}
      const after=old.nextSibling;
      if(!old.isEqualNode(part)){
        const scroller=old.matches?.(".scroll-x")?old:old.querySelector?.(".scroll-x");
        const left=scroller?.scrollLeft;
        old.replaceWith(part);
        const dest=part.matches?.(".scroll-x")?part:part.querySelector?.(".scroll-x");
        if(left && dest) dest.scrollLeft=left;
      }
      old=after;
    }
    while(old){const after=old.nextSibling;old.remove();old=after;}
  } catch (e) {
    container.replaceChildren(el(panel.doc,"div","plaintext",text));
    Zotero.debug("Codex Reader: Markdown rendering failed ("+e.name+")");
  }
}
