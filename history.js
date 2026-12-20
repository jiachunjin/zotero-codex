// Local-only history. A book is shared by readers of the same PDF in this profile.
const books=new Map();
const pendingHistory=new Set();
function bookKey(item) {
  if(!Number.isSafeInteger(item?.libraryID) || !/^[A-Z0-9]{8}$/.test(item?.key||""))
    throw Error("Cannot identify the PDF attachment");
  return item.libraryID+"-"+item.key;
}
function cleanChatTitle(value) {
  return typeof value==="string"?value.replace(/\s+/g," ").trim():"";
}
function chatTitle(chat) {
  return cleanChatTitle(chat.title)||cleanChatTitle(chat.autoTitle)||cleanChatTitle(chat.messages[0]?.question)||"新对话";
}
function newChatID(){return Services.uuid.generateUUID().toString().slice(1,-1);}
function storedTurn({question,answer,contextUsage,refs=[],imagePages=[],clipCount=0,coverage="",partial=false,model="",time=Date.now()}) {
  // Keep only cited passages and navigation coordinates, never page bitmaps or clipboard data.
  return {time,question,answer,partial,model,coverage,clipCount,contextUsage,imagePages:[...imagePages],
    refs:refs.map(({id,text,index,label,position})=>({id,text,index,label,position}))};
}
function decodeBook(text,key) {
  const db=JSON.parse(text);
  if(db?.version!==1 || db.key!==key || !Array.isArray(db.chats))throw Error("Invalid history");
  const ids=new Set();
  for(const chat of db.chats){
    if(typeof chat.id!=="string" || ids.has(chat.id) || !Array.isArray(chat.messages))throw Error("Invalid session");
    ids.add(chat.id);
    for(const t of chat.messages){
      if(typeof t?.question!=="string" || typeof t.answer!=="string" || !Array.isArray(t.refs) ||
         !Array.isArray(t.imagePages) || !t.imagePages.every(x=>Number.isSafeInteger(x)&&x>0) ||
         !t.refs.every(r=>Number.isSafeInteger(r.id)&&typeof r.text==="string"&&
           (r.index==null||Number.isSafeInteger(r.index))))throw Error("Invalid message");
    }
  }
  if(db.active!==null && !ids.has(db.active))throw Error("Invalid active session");
  return db;
}
class ChatBook {
  constructor(key){
    this.key=key;
    this.dir=PathUtils.join(PathUtils.profileDir,"codex-reader","history");
    this.file=PathUtils.join(this.dir,key+".json");
    this.data={version:1,key,active:null,chats:[]};
    this.clients=new Set();
    this.tail=Promise.resolve();
    this.loaded=false;
    this.serial=0;
    this.ready=this.load();
  }
  static connect(file,panel) {
    const key=bookKey(file);
    if(!books.has(key))books.set(key,new ChatBook(key));
    const book=books.get(key);
    book.clients.add(panel);
    return book;
  }
  async load() {
    try {
      if(await IOUtils.exists(this.file)){
        this.data=decodeBook(await IOUtils.readUTF8(this.file),this.key);
        for(const c of this.data.chats)for(const t of c.messages)
          for(const r of t.refs)this.serial=Math.max(this.serial,r.id);
      }
    }catch{
      this.readError=true; // Never replace an unreadable file with an empty one.
    }
    this.loaded=true;
  }
  chat(id){return this.data.chats.find(c=>c.id===id);}
  persist(){
    if(this.readError)return Promise.resolve(false);
    const content=JSON.stringify(this.data);
    const write=this.tail.then(async()=>{
      try{
        await IOUtils.makeDirectory(this.dir,{permissions:0o700,ignoreExisting:true});
        await IOUtils.writeUTF8(this.file,content,{tmpPath:this.file+".tmp",flush:true});
        this.writeError=false;
        return true;
      }catch{
        this.writeError=true;
        return false;
      }
    });
    this.tail=write;
    pendingHistory.add(write);
    write.then(()=>{
      pendingHistory.delete(write);
      if(write!==this.tail)return;
      for(const p of this.clients)p.historyStatus();
      this.release();
    });
    return write;
  }
  release(){
    if(this.data.chats.some(c=>titleJobs.has(c)))return;
    if(!this.clients.size && !pendingHistory.has(this.tail) && !this.writeError && books.get(this.key)===this)
      books.delete(this.key);
  }
  disconnect(panel){
    this.clients.delete(panel);
    this.release();
  }
  activate(id){
    if(id===this.data.active)return this.tail;
    this.data.active=id;
    return this.persist();
  }
  append(id,message){
    let chat=this.chat(id);
    if(!chat) {
      chat={id,messages:[]};
      this.data.chats.push(chat);
    }
    chat.messages.push(storedTurn(message));
    if(!message.partial)requestTitle(this,chat);
    chat.updated=message.time||Date.now();
    this.data.active=id;
    this.data.chats.sort((a,b)=>b.updated-a.updated);
    for(const p of this.clients){
      if(!p.job && p.chatId===id)p.showChat(id);
      p.historyStatus();
    }
    return this.persist();
  }
  rename(id,value){
    const chat=this.chat(id);
    if(!chat || this.readError)return false;
    cancelTitle(chat);
    const name=cleanChatTitle(value);
    // A title belongs to this chat, never to the PDF or the first user message.
    if(name)chat.title=name;
    else delete chat.title;
    this.persist();
    return true;
  }
  remove(id){
    if([...this.clients].some(p=>p.job&&p.chatId===id))return false;
    cancelTitle(this.chat(id));
    this.data.chats=this.data.chats.filter(c=>c.id!==id);
    if(this.data.active===id)this.data.active=this.data.chats[0]?.id||null;
    for(const p of this.clients){
      if(p.chatId===id)p.showChat(this.data.active);
      p.historyStatus();
    }
    this.persist();
    return true;
  }
}
