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
