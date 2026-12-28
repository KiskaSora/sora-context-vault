export const KEY = 'sora_context_vault';
export const EB = 'ExtBlocks';
export const clone = x => JSON.parse(JSON.stringify(x));
export const uid = () => globalThis.crypto?.randomUUID?.() || `cv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
export const empty = () => ({version:1, entries:[], groups:[], undo:null});
export const categories = ['Персонажи','Формы','Стили','Инструкции','Другое'];
export const roles = ['user','system','assistant'];
export const isText = x => x?.type === 'text' && typeof x.text === 'string';
export const supported = b => b && typeof b.id === 'string' && Array.isArray(b.context) && (['generated','rewrite'].includes(b.block_type) || !b.block_type);
export function targets(c) {
  const out=[]; const s=c.extensionSettings?.[EB];
  for(const [si,set] of (Array.isArray(s?.sets)?s.sets:[]).entries()) {
    for(const b of (Array.isArray(set.global_blocks)?set.global_blocks:[])) if(supported(b)) out.push({key:JSON.stringify(['g',String(set.id??set.name??''),b.id]),label:`${b.name} · ${set.name||`Набор ${si+1}`}`,block:b,scoped:false});
  }
  const char=c.characters?.[c.characterId];
  const arr=char?.data?.extensions?.[EB];
  if(Array.isArray(arr)) for(const b of arr) if(supported(b)) out.push({key:JSON.stringify(['s',String(char.avatar??char.name??c.characterId),b.id]),label:`${b.name} · ${char.name||'бот'}`,block:b,scoped:true,charId:c.characterId,arr});
  // Ambiguous identifiers must never select the wrong block.
  const counts=new Map(); for(const t of out) counts.set(t.key,(counts.get(t.key)||0)+1);
  return out.filter(t=>counts.get(t.key)===1);
}
export function payload(x) {return {name:String(x.name??''),role:String(x.role??'user'),text:String(x.text??'')};}
export const signature = x => JSON.stringify(payload(x));
export const managed = x => isText(x) && typeof x.cv_entry === 'string';
export function newEntry(x, extra={}) {return {id:uid(),...payload(x),category:'Персонажи',folder:'',avatar:'',archived:false,...extra};}
export function makeItem(e, disabled=false) {return {id:uid(),...payload(e),type:'text',disabled:!!disabled,cv_entry:e.id};}
export function findLinked(t,e) {return t.block.context.filter(x=>managed(x)&&x.cv_entry===e.id);}
export function importRows(s, rows) {
  const result=[];
  for(const row of rows) {
    const x=row.item; if(!isText(x)) continue;
    let e=s.entries.find(a=>!a.archived&&signature(a)===signature(x));
    if(!e){e=newEntry(x);s.entries.push(e);}
    result.push({row,entry:e});
  } return result;
}
export function updateEntryCopies(ts,old,next) {
  let count=0;
  for(const t of ts) for(const x of findLinked(t,old)) {
    if(signature(x)!==signature(old)) throw Error(`Конфликт: ${t.label} / ${old.name}. Запись изменена вне Vault.`);
  }
  for(const t of ts) for(const x of findLinked(t,old)){Object.assign(x,payload(next));count++;}
  return count;
}
export function connect(t,e,enabled=true) {
  const links=findLinked(t,e);
  if(links.length>1) throw Error(`Дубли связей: ${t.label} / ${e.name}`);
  if(links.length) {if(signature(links[0])!==signature(e)) throw Error(`Конфликт в ${t.label}: ${e.name}`);links[0].disabled=!enabled;return;}
  const matches=t.block.context.filter(x=>isText(x)&&!managed(x)&&signature(x)===signature(e));
  if(matches.length>1) throw Error(`Несколько одинаковых записей в ${t.label}: ${e.name}`);
  if(matches.length===1){matches[0].cv_entry=e.id;matches[0].disabled=!enabled;return;}
  t.block.context.push(makeItem(e,!enabled));
}
export function disconnect(t,e) {for(const x of findLinked(t,e)){if(signature(x)!==signature(e))throw Error(`Конфликт в ${t.label}: ${e.name}`);}t.block.context=t.block.context.filter(x=>!(managed(x)&&x.cv_entry===e.id));}
export function applyGroup(s,ts,g){
  const entries=s.entries.filter(e=>!e.archived&&g.entries.includes(e.id));
  for(const t of ts){for(const x of t.block.context) if(managed(x)){const e=s.entries.find(a=>a.id===x.cv_entry);if(!e)continue;if(signature(x)!==signature(e))throw Error(`Конфликт в ${t.label}: ${e.name}`);x.disabled=!entries.some(a=>a.id===e.id);}for(const e of entries)connect(t,e,true);}
}
export function validate(data){
  if(!data||data.version!==1||!Array.isArray(data.entries)||!Array.isArray(data.groups))throw Error('Неизвестный формат библиотеки');
  const ids=new Set(); const entries=data.entries.map(e=>{if(!e||typeof e.id!=='string'||!e.id||ids.has(e.id)||typeof e.name!=='string'||typeof e.text!=='string'||typeof e.role!=='string')throw Error('Некорректная запись или повтор ID');ids.add(e.id);return {id:e.id,...payload(e),category:categories.includes(e.category)?e.category:'Другое',folder:String(e.folder??''),avatar:String(e.avatar??''),archived:!!e.archived};});
  const gids=new Set(); const groups=data.groups.map(g=>{if(!g||typeof g.id!=='string'||gids.has(g.id)||typeof g.name!=='string'||!Array.isArray(g.entries)||g.entries.some(id=>!ids.has(id)))throw Error('Некорректный набор');gids.add(g.id);return {id:g.id,name:g.name,entries:[...new Set(g.entries)]};});
  return {version:1,entries,groups,undo:null};
}

/** Names identify potential variants, never automatic merge candidates. */
export function variantName(x){return payload(x).name.normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();}
export function variantIndex(records){
 const out=new Map();
 for(const {item,source} of records){
  const key=variantName(item);if(!key)continue;
  if(!out.has(key))out.set(key,new Map());
  const group=out.get(key),sig=signature(item);
  if(!group.has(sig))group.set(sig,{item:payload(item),sources:new Set()});
  if(source)group.get(sig).sources.add(source);
 }
 return out;
}
export function differentVariants(index,item){
 const group=index.get(variantName(item));if(!group)return [];
 return [...group.entries()].filter(([sig])=>sig!==signature(item)).map(([,v])=>v);
}
export function differenceReasons(a,b){
 a=payload(a);b=payload(b);const out=[];
 if(a.name!==b.name)out.push('Название');
 if(a.role!==b.role)out.push('Роль');
 if(a.text!==b.text)out.push(a.text.replace(/\s/g,'')===b.text.replace(/\s/g,'')?'Пробелы / переносы':'Текст');
 return out;
}
/** Exact, bounded token diff. Fallback highlights the changed middle, never alters text. */
export function textDiff(a,b){
 a=String(a);b=String(b);
 if(a===b)return {before:[{text:a,changed:false}],after:[{text:b,changed:false}],coarse:false};
 const tok=s=>s.match(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu)||[];
 const A=tok(a),B=tok(b);let p=0,q=0;
 while(p<A.length&&p<B.length&&A[p]===B[p])p++;
 while(q<A.length-p&&q<B.length-p&&A[A.length-1-q]===B[B.length-1-q])q++;
 const x=A.slice(p,A.length-q),y=B.slice(p,B.length-q),before=[],after=[];
 const add=(arr,text,changed)=>{if(!text)return;const last=arr.at(-1);if(last&&last.changed===changed)last.text+=text;else arr.push({text,changed});};
 const both=t=>{add(before,t,false);add(after,t,false);};
 both(A.slice(0,p).join(''));
 const coarse=(x.length+1)*(y.length+1)>180000||x.length+y.length>12000;
 if(coarse){add(before,x.join(''),true);add(after,y.join(''),true);}
 else{
  const w=y.length+1,d=new Uint32Array((x.length+1)*w);
  for(let i=x.length-1;i>=0;i--)for(let j=y.length-1;j>=0;j--)d[i*w+j]=x[i]===y[j]?1+d[(i+1)*w+j+1]:Math.max(d[(i+1)*w+j],d[i*w+j+1]);
  let i=0,j=0;while(i<x.length||j<y.length){
   if(i<x.length&&j<y.length&&x[i]===y[j]){both(x[i]);i++;j++;}
   else if(j>=y.length||(i<x.length&&d[(i+1)*w+j]>=d[i*w+j+1]))add(before,x[i++],true);
   else add(after,y[j++],true);
  }
 }
 if(q)both(A.slice(A.length-q).join(''));
 return {before,after,coarse};
}

/** Group scan results by name, with exact payload variants and original rows intact. */
export function collectCatalog(rows,entries){
 const groups=new Map(), saved=new Map();
 for(const e of entries){if(e.archived)continue;const key=variantName(e);if(!saved.has(key))saved.set(key,new Set());saved.get(key).add(signature(e));}
 for(const row of rows){
  if(!isText(row.item))continue;
  const key=variantName(row.item)||'\u0000'+signature(row.item);
  if(!groups.has(key))groups.set(key,{key,name:payload(row.item).name,variants:new Map()});
  const g=groups.get(key),sig=signature(row.item);
  if(!g.variants.has(sig))g.variants.set(sig,{item:payload(row.item),rows:[],sources:new Set(),saved:!!saved.get(variantName(row.item))?.has(sig)});
  const v=g.variants.get(sig);v.rows.push(row);v.sources.add(row.key||row.label);
 }
 return [...groups.values()].map(g=>({...g,variants:[...g.variants.values()].sort((a,b)=>b.sources.size-a.sources.size),hasSaved:!!saved.get(g.key)?.size})).sort((a,b)=>a.name.localeCompare(b.name,'ru',{sensitivity:'base'}));
}

/** Build independent copies without changing either block. Exact duplicates are skipped. */
export function copyBlockRows(source,destination,picked) {
  if (!source || !destination || source.key===destination.key) throw Error('Выберите другой блок');
  const seen=new Set(destination.block.context.filter(isText).map(signature));
  const additions=[];let skipped=0;
  for(const [i,snapshot] of [...picked].sort((a,b)=>a[0]-b[0])){
    const row=source.block.context[i];
    if(!isText(row)||JSON.stringify(row)!==snapshot)throw Error('Исходный блок изменился. Выберите записи заново.');
    const sig=signature(row);
    if(seen.has(sig)){skipped++;continue;}
    const item=clone(row);
    item.id=uid();
    delete item.cv_entry;
    additions.push(item);
    seen.add(sig);
  }
  return {additions,skipped};
}
