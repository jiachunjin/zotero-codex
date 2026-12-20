// Images are read only on paste into the composer or an explicit paste-button click.
const MAX_CLIPS=6;
const ACCEPT_IMAGE=/^image\/(?:png|x-png|jpeg|jpg|webp|gif|bmp|avif)$/i;
function pastedFiles(data) {
  if(!data)return [];
  const files=Array.from(data.files||[]).filter(f=>f.type?.startsWith("image/"));
  if(files.length)return files;
  return Array.from(data.items||[]).filter(i=>i.kind==="file"&&i.type?.startsWith("image/"))
    .map(i=>i.getAsFile()).filter(Boolean);
}
async function clipboardFiles(win) {
  const items=await win.navigator.clipboard.read();
  const files=[];
  for(const item of items) {
    const type=item.types.find(t=>ACCEPT_IMAGE.test(t));
    if(type)files.push(await item.getType(type));
  }
  return files;
}
async function clipData(win,file) {
  if(!ACCEPT_IMAGE.test(file.type))throw Error("不支持此图片格式，请复制 PNG 或 JPEG 图片。");
  if(file.size>32*1024*1024)throw Error("单张图片超过 32 MB，请先缩小图片。");
  const bitmap=await win.createImageBitmap(file).catch(()=>null);
  if(!bitmap)throw Error("无法解码这张图片，请尝试重新截图。");
  const canvas=el(win.document,"canvas");
  try {
    const {width,height}=bitmap;
    if(!width||!height)throw Error("图片尺寸无效。");
    const draw=edge=>{
      const scale=Math.min(1,edge/Math.max(width,height));
      canvas.width=Math.max(1,Math.round(width*scale));
      canvas.height=Math.max(1,Math.round(height*scale));
      const ctx=canvas.getContext("2d");
      ctx.fillStyle="#fff";
      ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.imageSmoothingQuality="high";
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    };
    draw(2400);
    let url=canvas.toDataURL("image/png");
    if(url.length>2200000)url=canvas.toDataURL("image/jpeg",.92);
    if(url.length>3200000){draw(1800);url=canvas.toDataURL("image/jpeg",.9);}
    if(!url.startsWith("data:image/"))throw Error("转换图片失败，请重新粘贴。");
    const label=canvas.width+" × "+canvas.height;
    draw(200);
    return {url,label,thumb:canvas.toDataURL("image/jpeg",.90)};
  } finally {
    bitmap.close();
    canvas.width=canvas.height=0;
  }
}
function zoomCommand(e) {
  if(e.key==="+" || e.key==="=" || ["Equal","NumpadAdd","NumpadEqual"].includes(e.code))return 10;
  if(e.key==="-" || e.key==="−" || ["Minus","NumpadSubtract"].includes(e.code))return -10;
  if(!e.shiftKey && (e.key==="0" || ["Digit0","Numpad0"].includes(e.code)))return 0;
  return null;
}
function zoomValue(value) {return Math.max(70,Math.min(180,Math.round(value/10)*10));}
