import {KEY,EB,clone,uid,empty,categories,roles,isText,targets,payload,signature,managed,newEntry,findLinked,importRows,updateEntryCopies,connect,applyGroup,validate,variantName,variantIndex,differentVariants,differenceReasons,textDiff,collectCatalog,copyBlockRows} from './src/core.js';
const ctx=()=>SillyTavern.getContext();
const store=()=>{const c=ctx();return c.extensionSettings[KEY]??=(empty());};
const save=()=>ctx().saveSettingsDebounced();
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

import {indexBlock, locate, summarize, plan, place} from './src/placement.js';

const getTargets = () => targets(ctx());
const getEntry = id => store().entries.find(e => e.id === id);
const currentTarget = () => getTargets().find(t => t.key === state.target);
const selectedEntries = () => store().entries.filter(e => state.selected.has(e.id) && !e.archived);
const nameOf = e => esc(e.name || 'Без имени');
const lower = s => s.trim().normalize('NFC').toLowerCase().replaceAll('ё','е');
const includes = (s,q) => lower(s).includes(lower(q));
const checked = b => b ? 'checked' : '';
const disabled = b => b ? 'disabled' : '';
const btn = (action,text,style='',attrs='') =>
    `<button type="button" class="cv-btn ${style}" data-a="${action}" ${attrs}>${esc(text)}</button>`;
const options = (pairs,selected) => pairs.map(([v,t]) =>
    `<option value="${esc(v)}" ${v===selected?'selected':''}>${esc(t)}</option>`).join('');
const search = (id,label,value='') =>
    `<input type="search" id="${id}" placeholder="${label}" aria-label="${label}" value="${esc(value)}" autocomplete="off">`;
const emptyView = msg => `<div class="cv-empty">${msg}</div>`;
const $ = selector => ov.querySelector(selector);
const tabs = {library:'Библиотека', scan:'Собрать', blocks:'Блоки', more:'Ещё'};
const state = {busy:false};
let ov, body, foot, previousFocus, timer;
let compareRegistry = new Map(), compareSeq = 0;

function notice(message,error=false) {
    if (!ov) return window.toastr?.[error?'error':'success'](message,'Context Vault');
    const el = $('.cv-notice');
    el.textContent = message;
    el.classList.toggle('error',error);
    el.hidden = false;
    clearTimeout(timer);
    timer = setTimeout(() => el.hidden = true, error ? 6000 : 3200);
}
function resetLibrary() {
    Object.assign(state,{q:'', cat:'', folder:'', archive:false, bulk:false, filters:false,
        selected:new Set(), quick:false, destination:null, recent:[]});
}
function go(tab) {
    resetLibrary();
    Object.assign(state,{catalog:[],scanIndex:null,scanRows:[],found:null,blocks:[],versions:null});
    Object.assign(state,{tab, detail:null, group:null, picker:null, preview:false,
        scanQuery:'', scanFilter:'new', source:'', file:null, link:false, expanded:new Set(), picked:new Set(),
        blockCopy:false, blockPicked:new Map(), blockDestination:'', blockRows:[]});
    if (tab==='scan') scan();
}
function open(quick=false) {
    if (state.busy) return;
    go('library');
    state.quick = state.bulk = quick;
    state.target = store().lastTarget || '';
    if (ov) return render();
    previousFocus = document.activeElement;
    ov = document.createElement('div');
    ov.id = 'cv-overlay';
    ov.innerHTML = `<section class="cv-panel" role="dialog" aria-modal="true" aria-label="Sora Context Vault">
        <header class="cv-header">
          <div class="cv-brand"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14M7 5v7l2-1 1 1V6"/></svg>Context Vault</div>
          <div class="cv-notice" role="status" hidden></div>
          <div id="cv-undo"></div>${btn('close','×','cv-close','aria-label="Закрыть"')}
        </header>
        <nav class="cv-tabs" aria-label="Разделы"></nav>
        <main class="cv-body"></main>
        <footer class="cv-foot"></footer>
    </section>`;
    document.body.append(ov);
    body = $('.cv-body');
    foot = $('.cv-foot');
    ov.addEventListener('click',click);
    ov.addEventListener('change',change);
    ov.addEventListener('input',input);
    ov.addEventListener('toggle',ev => {
        if (ev.target.matches?.('details[data-compare]') && ev.target.open) renderComparison(ev.target);
    },true);
    document.addEventListener('keydown',keyHandler,true);
    render();
    $('[data-a=close]').focus();
}
function close() {
    if (state.busy || !discardEdits()) return;
    clearTimeout(timer);
    comparisonReset();
    for (const key of Object.keys(state)) if (key!=='busy') delete state[key];
    ov?.remove();
    ov = body = foot = null;
    document.removeEventListener('keydown',keyHandler,true);
    previousFocus?.focus?.();
}
function keyHandler(ev) {
    if (!ov) return;
    if (ev.key==='Escape') {
        ev.stopImmediatePropagation();
        if (state.busy) return;
        if (state.picker || state.detail || state.preview || state.group || state.destination) back();
        else close();
    }
    if (ev.key!=='Tab') return;
    const nodes = [...ov.querySelectorAll('button:enabled,input:enabled,select,textarea,summary')]
        .filter(x => x.offsetParent!==null);
    if (nodes.length && document.activeElement===nodes.at(ev.shiftKey?0:-1)) {
        ev.preventDefault();
        nodes.at(ev.shiftKey?-1:0).focus();
    }
}

function base(s){return {version:1,entries:clone(s.entries),groups:clone(s.groups)};}
async function persist(ts){const c=ctx();const seen=new Set();for(const t of ts){if(t.scoped&&!seen.has(t.charId)){if(c.characterId!==t.charId)throw Error('Активный бот изменился во время операции');seen.add(t.charId);await c.writeExtensionField(t.charId,EB,t.arr);}}save();}
async function transact(fn, requested=[]){
  if(state.busy) return;state.busy=true;const s=store();const before=base(s);const previousUndo=s.undo;const ts=getTargets().filter(t=>requested.includes(t.key));
  const snapshots=ts.map(t=>({key:t.key,before:clone(t.block.context)}));
  try {if(ts.length!==new Set(requested).size)throw Error('Один из блоков больше недоступен. Откройте список заново.');
    const result=fn(s,ts);for(const p of snapshots)p.after=clone(ts.find(t=>t.key===p.key).block.context);
    s.undo={before,after:base(s),blocks:snapshots};await persist(ts);return result;
  }catch(e){s.entries=before.entries;s.groups=before.groups;s.undo=previousUndo;for(const p of snapshots){const t=ts.find(t=>t.key===p.key);if(t)t.block.context=p.before;}try{await persist(ts);}catch(err){console.error('[CV] rollback save failed',err);notice('Не удалось сохранить откат; проверьте настройки.',true);}throw e;
  }finally{state.busy=false;}
}
async function undo(){const s=store(),u=s.undo;if(!u)throw Error('Нет операции для отмены');if(JSON.stringify(base(s))!==JSON.stringify(u.after))throw Error('Библиотека изменилась после операции');const ts=getTargets();for(const p of u.blocks){const t=ts.find(t=>t.key===p.key);if(!t||JSON.stringify(t.block.context)!==JSON.stringify(p.after))throw Error('Блок изменён или недоступен. Отмена остановлена.');}if(!confirm('Отменить последнее изменение библиотеки и связанных блоков?'))return;await transact((s,tt)=>{s.entries=clone(u.before.entries);s.groups=clone(u.before.groups);for(const p of u.blocks)tt.find(t=>t.key===p.key).block.context=clone(p.before);},u.blocks.map(p=>p.key));store().undo=null;save();}
function avatar(e){const url=String(e.avatar||'');return /^(https?:\/\/|data:image\/(?:png|jpeg|webp);base64,)/i.test(url)?`<img class="cv-avatar" src="${esc(url)}" alt="" referrerpolicy="no-referrer">`:`<span class="cv-avatar cv-initial">${esc(e.name.trim().slice(0,1).toUpperCase()||'∗')}</span>`;}
function comparisonReset(){compareRegistry.clear();compareSeq=0;}
function libraryRecords(){return store().entries.map(e=>({item:e,source:e.archived?'Архив':'Библиотека'}));}
function sourceRecords(){return liveRows().map(r=>({item:r.item,source:r.label}));}
function sourcesOf(index,item){return [...(index.get(variantName(item))?.get(signature(item))?.sources||[])];}
function variantPanel(item,index,sourceIndex=index){
 const alternatives=differentVariants(index,item);if(!alternatives.length)return '';
 const id=String(++compareSeq);compareRegistry.set(id,{item:payload(item),sources:sourcesOf(sourceIndex,item),alternatives:alternatives.map(v=>({...v,sources:new Set([...v.sources,...sourcesOf(sourceIndex,v.item)])}))});
 const reasons=[...new Set(alternatives.flatMap(v=>differenceReasons(item,v.item)))];
 return `<details class="cv-variant-details" data-compare="${id}"><summary><span>Сравнить версии</span><small>${esc(reasons.join(' · '))} · ${alternatives.length}</small></summary><div class="cv-variant-content"></div></details>`;
}
function renderComparison(d){
 const data=compareRegistry.get(d.dataset.compare),host=d.querySelector('.cv-variant-content');if(!data||!host||host.dataset.loaded)return;
 host.dataset.loaded='1';
 const chunks=parts=>parts.map(p=>p.changed?`<mark>${esc(p.text)}</mark>`:esc(p.text)).join('');
 const sourceText=s=>esc([...s].join(' · ')||'Источник не сохранён');
 host.innerHTML=`<small>Подсвечены различия между версиями.</small>`+data.alternatives.map((v,i)=>{
  const a=data.item,b=v.item,diff=textDiff(a.text,b.text),reasons=differenceReasons(a,b);
  return `<div class="cv-compare-pair"><b>Вариант ${i+1} · ${esc(reasons.join(', '))}</b><div class="cv-compare-grid"><div><small>Эта запись · ${sourceText(data.sources)}</small><div class="cv-compare-meta">${esc(a.name)} · ${esc(a.role)}</div><pre class="cv-diff cv-diff-this">${chunks(diff.before)||'—'}</pre></div><div><small>Другая запись · ${sourceText(v.sources)}</small><div class="cv-compare-meta">${esc(b.name)} · ${esc(b.role)}</div><pre class="cv-diff cv-diff-other">${chunks(diff.after)||'—'}</pre></div></div>${diff.coarse?'<small>Длинный текст: выделен изменённый участок целиком.</small>':''}</div>`;
 }).join('');
}
function liveRows(){return getTargets().flatMap(t=>t.block.context.map((item,i)=>({item,i,key:t.key,label:t.label})).filter(r=>isText(r.item)));}
function chooseFile(accept){return new Promise(resolve=>{const f=document.createElement('input');f.type='file';f.accept=accept;f.onchange=()=>resolve(f.files[0]||null);f.oncancel=()=>resolve(null);f.click();});}
function download(o,name){const url=URL.createObjectURL(new Blob([JSON.stringify(o,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
async function readAvatar(e){const url=body.querySelector('#cv-avatar-url').value.trim(),f=body.querySelector('#cv-avatar-file').files[0];if(f){if(f.size>350000||!['image/png','image/jpeg','image/webp'].includes(f.type))throw Error('Аватар: PNG/JPEG/WebP до 350 КБ');return await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f);});}if(url&&!/^https?:\/\//i.test(url))throw Error('Аватар: нужен HTTP(S) URL');return url|| (e.avatar.startsWith('data:')?e.avatar:'');}

function render(keepScroll=false) {
    if (!ov) return;
    const scroll = keepScroll ? body.scrollTop : 0;
    comparisonReset();
    foot.innerHTML = '';
    ov.classList.toggle('cv-compact',!!store().compact);
    $('#cv-undo').innerHTML = store().undo && !state.detail && !state.picker && !state.group ?
        btn('undo','↶ Отменить','quiet') : '';
    const nav = $('.cv-tabs');
    nav.hidden = !!(state.picker || state.detail || state.quick || state.destination || state.group || state.preview);
    nav.innerHTML = Object.entries(tabs).map(([key,title]) =>
        btn('tab',title,'',`data-tab="${key}" aria-pressed="${key===state.tab}"`)).join('');
    if (state.picker) renderPicker();
    else if (state.detail) renderDetail();
    else if (state.group) renderGroup();
    else if (state.tab==='scan') renderScan();
    else if (state.tab==='blocks') renderBlocks();
    else if (state.tab==='more') renderMore();
    else renderLibrary();
    body.scrollTop = scroll;
}

function discardEdits() {
    if (!state.detail || !$('#cv-text')) return true;
    const e=state.detail;
    const dirty = $('#cv-name').value!==e.name || $('#cv-text').value!==e.text.replace(/\r\n?/g,'\n') ||
        $('#cv-category').value!==e.category || $('#cv-folder-edit').value!==e.folder ||
        $('#cv-role').value!==e.role || $('#cv-avatar-file').files.length ||
        $('#cv-avatar-url').value!==(e.avatar.startsWith('data:')?'':e.avatar);
    return !dirty || confirm('Закрыть запись без сохранения правок?');
}
function back() {
    if (!discardEdits()) return;
    const scroll = state.picker?.scroll ?? state.scroll ?? 0;
    if (state.picker) state.picker = null;
    else if (state.destination) go('blocks');
    else if (state.quick) go('library');
    else {state.detail = null; state.preview = false; state.group = null;}
    render();
    body.scrollTop = scroll;
}

function blockCount(n) {
    const ending = n%10===1 && n%100!==11 ? 'блоке' : 'блоках';
    return `В ${n} ${ending}`;
}
function countsText(c, single=true) {
    if (!c.on && !c.off && !c.conflict) return single ? 'Только в библиотеке' : 'Нет в блоке';
    const total = c.on+c.off;
    const enabled = c.on && `<span class="cv-on">${c.on}&nbsp;вкл.</span>`;
    return [single && total && blockCount(total), enabled, c.off && `${c.off}&nbsp;выкл.`,
        c.conflict && `<span class="cv-warn">Проверить ${c.conflict}</span>`].filter(Boolean).join(' · ');
}
function filtered() {
    return store().entries.filter(e =>
        !!e.archived === state.archive &&
        (!state.quick || ['Персонажи','Формы'].includes(e.category)) &&
        (!state.cat || state.cat === e.category) && (!state.folder || state.folder === e.folder) &&
        includes(`${e.name} ${e.folder} ${e.text}`,state.q)
    ).sort((a,b) => Number(state.recent.includes(b.id))-Number(state.recent.includes(a.id)) ||
        Number(includes(b.name,state.q))-Number(includes(a.name,state.q)) || a.name.localeCompare(b.name,'ru'));
}

function renderLibrary() {
    const restricted = state.quick || state.destination;
    const entries = store().entries.filter(e=>!e.archived);
    const folders = [...new Set(store().entries.map(e=>e.folder).filter(Boolean))].sort();
    state.blocks = getTargets().map(indexBlock);
    state.versions = variantIndex(libraryRecords());
    state.found = null;
    const first = !entries.length && !state.archive && !restricted;
    const title = state.quick ? 'Быстрые контексты' : state.destination ? 'Добавить в блок' :
        state.archive ? 'Архив' : state.bulk ? 'Выберите записи' : 'Мои внешности';
    body.innerHTML = `<div class="cv-line">
        ${restricted || state.archive ? btn('back-library','‹ Назад','quiet') : ''}
        <h2>${title}</h2>
        ${!restricted && !state.archive && !first ? btn('bulk-mode',state.bulk?'Готово':'Выбрать','quiet') : ''}
        </div>
        ${state.destination ? `<small>${esc(currentTarget()?.label)}</small>` : ''}
        ${first ? `<div class="cv-welcome">
            <b>Найдите внешности сразу во всех блоках</b>
            <p>Доступно блоков: ${state.blocks.length}. Выберите нужные записи и сохраните их здесь. Оригиналы останутся на месте.</p>
            ${btn('collect','Собрать из блоков','primary')}${btn('new','Создать вручную','quiet')}
        </div>` : ''}
        <div class="cv-line cv-sticky">${search('cv-search',state.archive?'Поиск в архиве':restricted?'Имя или текст':'Имя или текст',state.q)}
        ${!first && !restricted ? btn('filters',state.cat||state.folder?'Фильтры •':'Фильтры',state.filters?'tint':'') : ''}</div>
        ${state.filters ? `<div class="cv-line">
          <select id="cv-cat" aria-label="Категория">${options([['','Все категории'],...categories.map(c=>[c,c])],state.cat)}</select>
          <select id="cv-folder" aria-label="Папка">${options([['','Все папки'],...folders.map(f=>[f,f])],state.folder)}</select></div>` : ''}
        ${!first && !state.archive && !restricted && !state.bulk ? `<div class="cv-line cv-shortcuts">${btn('collect','Собрать из блоков','quiet')}${btn('new','+ Создать','quiet')}</div>` : ''}
        ${state.bulk ? `<div class="cv-line cv-shortcuts">${btn('select-all','Выбрать видимые','quiet')}${btn('select-none','Снять выбор','quiet')}</div>` : ''}
        <div id="cv-list"></div>`;
    renderLibraryList();
}

function renderLibraryList() {
    const rows = filtered();
    let found = '';
    if (state.q.trim() && !state.archive && !state.destination && !state.quick && !state.bulk) {
        state.found ??= collectCatalog(liveRows(),store().entries);
        const matches = state.found.filter(g=>g.variants.some(v=>!v.saved && includes(v.item.name+' '+v.item.text,state.q)));
        if (matches.length) {
            found = `<div class="cv-line cv-result"><div class="cv-grow"><b>Найдено в блоках · ${matches.length}</b>
              <small>Ещё не сохранены · ${matches.slice(0,3).map(nameOf).join(', ')}${matches.length>3?'…':''}</small></div>
              ${btn('collect','Посмотреть','tint')}</div>`;
        }
    }
    const html = rows.map(e=>{
        const states = state.blocks.map(b=>locate(b,e));
        const duplicate = differentVariants(state.versions,e).length;
        const info = state.destination ? describe(states[state.blocks.findIndex(b=>b.target.key===state.target)]) :
            e.archived ? 'В архиве' : countsText(summarize(states));
        const label = `${avatar(e)}<span class="cv-grow"><b>${nameOf(e)}</b>
            ${duplicate || e.folder || e.category!=='Персонажи' ? `<small class="cv-snippet">${esc([e.folder|| (e.category!=='Персонажи'?e.category:''),duplicate && e.role,duplicate && e.text.slice(0,120)].filter(Boolean).join(' · '))}</small>` : ''}
            <small>${info}</small></span>`;
        if (state.bulk) return `<label class="cv-row"><input type="checkbox" data-select="${esc(e.id)}" ${checked(state.selected.has(e.id))}>${label}</label>`;
        return `<div class="cv-row" data-id="${esc(e.id)}">
            <button class="cv-person" data-a="detail">${label}</button>
            ${e.archived?btn('archive-entry','Вернуть'):btn('pick','В блоки','tint')}</div>`;
    }).join('');
    $('#cv-list').innerHTML = found + (html ? `<div class="cv-list">${html}</div>` :
        found || (!state.q && !state.archive && !state.bulk && !store().entries.some(e=>!e.archived)) ? '' :
        emptyView(state.archive&&!state.q?'Архив пуст':'Нет подходящих записей'));
    if (state.bulk) libraryFooter();
}
function libraryFooter() {
    const count = state.selected.size;
    foot.innerHTML = `<div class="cv-line">
        ${!state.quick && !state.destination ? btn('group-new','В набор','',disabled(!count)) : ''}
        ${btn('bulk', (state.destination?'Добавить и включить':'Выбрать блоки')+' · '+count,'primary',disabled(!count))}
    </div>`;
}


function scan() {
    state.scanRows = state.file?.rows || liveRows().filter(r=>!state.source||r.key===state.source);
    state.catalog = collectCatalog(state.scanRows,store().entries);
    state.picked.clear();
    state.expanded.clear();
    state.scanIndex = variantIndex([...libraryRecords(),...state.scanRows.map(r=>({item:r.item,source:r.label}))]);
}
function hasVersions(g) {
    return g.variants.length>1 || (g.hasSaved && g.variants.some(v=>!v.saved));
}
function visibleGroups() {
    return state.catalog.filter(g=>
        g.variants.some(v=>includes(v.item.name+' '+v.item.text,state.scanQuery)) &&
        (state.scanFilter==='all' || (state.scanFilter==='new' ? g.variants.some(v=>!v.saved) : hasVersions(g))));
}
function renderScan() {
    const ts = getTargets();
    body.innerHTML = `<div class="cv-line"><h2>Собрать внешности</h2>
        ${btn('source',state.file?'Файл JSON':state.source?'Один блок':'Все блоки · '+ts.length,'quiet')}</div>
        <div id="cv-source-tools" ${state.source || state.file?'':'hidden'}>
        ${state.file ? `<div class="cv-line"><b class="cv-grow">${esc(state.file.name)}</b>${btn('clear-file','К блокам')}</div>` :
            `<select id="cv-source" aria-label="Где искать">${options([['','Все доступные блоки'],...ts.map(t=>[t.key,t.label])],state.source)}</select>
            <div class="cv-line">${btn('refresh','Обновить список','quiet')}${btn('file','Открыть JSON','quiet')}</div>`}</div>
        <small>Здесь все тексты, включая выключенные. Отметьте нужные внешности. Одинаковые копии собраны вместе.</small>
        <div class="cv-sticky">${search('cv-scan-search','Найти по имени или тексту',state.scanQuery)}</div>
        <div class="cv-line cv-shortcuts">
          <select id="cv-scan-filter" aria-label="Показать записи">${options([['new','Новые'],['variants','Разные версии'],['all','Все записи']],state.scanFilter)}</select>
          ${btn('simple','Все без различий','quiet')}
        </div>
        <div id="cv-results"></div>`;
    renderResults();
}
function variantRow(v,i,j,versioned) {
    const key = i+':'+j;
    const names = [...new Set(v.rows.map(r=>r.label))];
    return `<div class="cv-version">
        <label class="cv-line">
        ${v.saved ? '<span class="cv-on">✓</span>' : `<input type="checkbox" data-variant="${key}" ${checked(state.picked.has(key))}>`}
        <span class="cv-grow"><b>${versioned?'Версия '+(j+1):nameOf(v.item)}</b>
          <small>${v.saved?'В библиотеке · ':''}${v.sources.size===1?esc(names[0]):'В блоках: '+v.sources.size}${versioned?' · '+esc(v.item.role):''}</small>
          <span class="cv-snippet">${esc(v.item.text.slice(0,180))}</span>
        </span></label>
        <details><summary>Текст и источники</summary>
          <small>${esc(v.item.role)} · ${esc(names.join(', '))}</small>
          <pre>${esc(v.item.text)}</pre>
          ${versioned?variantPanel(v.item,state.scanIndex):''}
        </details>
    </div>`;
}
function renderResults() {
    comparisonReset();
    const visible = new Set(visibleGroups());
    const list = state.catalog.map((g,i)=>{
        if (!visible.has(g)) return '';
        if (!hasVersions(g)) return variantRow(g.variants[0],i,0,false);
        const count = g.variants.filter((v,j)=>state.picked.has(i+':'+j)).length;
        const expanded = state.expanded.has(i);
        return `<div class="cv-versions">
            <div class="cv-line"><div class="cv-grow"><b>${nameOf(g)}</b>
            <small class="cv-warn">${g.variants.length===1?'Отличается от сохранённой':'Версий: '+g.variants.length}<span data-picked-count>${count?' · выбрано '+count:''}</span></small>
            </div>${btn('expand',expanded?'Свернуть':'Сравнить','tint',`data-i="${i}"`)}</div>
            ${expanded?g.variants.map((v,j)=>variantRow(v,i,j,true)).join(''):''}</div>`;
    }).join('');
    $('#cv-results').innerHTML = list ? `<div class="cv-list">${list}</div>` :
        emptyView(!state.scanRows.length?'Текстовых записей нет. Проверьте источник или откройте JSON.':
            state.scanFilter==='new'?'Новых записей нет. Выберите «Все записи», чтобы увидеть сохранённые.':'Ничего не найдено');
    scanFooter();
}
function scanFooter() {
    const n = state.picked.size;
    foot.innerHTML = `${n && !state.file ? `<label class="cv-line"><input type="checkbox" id="cv-link" ${checked(state.link)}>
         <span>Обновлять оригиналы при правках в библиотеке</span></label>` : ''}
        <div class="cv-line">${n?btn('clear','Снять','quiet'):''}
        ${btn('save-scan','В библиотеку · '+n,'primary',disabled(!n))}</div>`;
}

async function saveScan() {
    const variants = [...state.picked].map(k=>{
        const [i,j] = k.split(':');
        return state.catalog[i].variants[j];
    });
    if (!variants.length) return;
    const link = state.link && !state.file;
    const keys = link ? [...new Set(variants.flatMap(v=>v.rows.map(r=>r.key)))] : [];
    const ids = await transact((s,ts)=>variants.map(v=>{
        const e = importRows(s,[{item:{...v.item,type:'text'}}])[0].entry;
        if (link) for (const r of v.rows) {
            const t = ts.find(t=>t.key===r.key);
            const x = t?.block.context[r.i];
            if (x!==r.item || !isText(x) || signature(x)!==signature(v.item) || managed(x) || findLinked(t,e).length) {
                throw Error('Источник изменён или содержит несколько копий. Сохраните без обновления оригиналов.');
            }
            x.cv_entry = e.id;
        }
        return e.id;
    }),keys);
    go('library');
    state.recent = ids;
    notice('Сохранено · '+ids.length);
}

function describe(s) {
    if (!s) return 'Блок недоступен';
    if (s.kind==='conflict') return `<span class="cv-warn">${s.reason}</span>`;
    if (s.kind==='missing') return s.other?'<span class="cv-warn">Есть другая версия</span>':'Нет в блоке';
    return (s.kind==='on'?'<span class="cv-on">Включено</span>':'Выключено') +
        (s.linked?' · из библиотеки':' · своя копия')+(s.other?' · есть другая версия':'');
}
const modes = {enable:'Добавить и включить', disable:'Выключить', remove:'Убрать из блоков'};
function pick(entries) {
    if (!entries.length) throw Error('Выберите записи');
    state.picker = {entries:clone(entries), mode:'enable', query:'', filter:'', keys:new Set(), scroll:body.scrollTop, replace:false};
    render();
}
function renderPicker() {
    const p = state.picker;
    const ts = getTargets();
    const solo = p.entries.length===1;
    p.plans = new Map(ts.map(t=>[t.key,plan(indexBlock(t),p.entries,p.mode)]));
    const header = solo ? nameOf(p.entries[0]) : 'Выбрано записей · '+p.entries.length;
    body.innerHTML = `<div class="cv-line">${btn('back','‹ Назад','quiet')}<h2>${header}</h2></div>
        ${solo?'':`<small>${p.entries.map(nameOf).join(', ')}</small>`}
        ${state.quick ? '<b>В какие блоки добавить?</b>' : `<select id="cv-mode" aria-label="Действие">${options(Object.entries(modes),p.mode)}</select>`}
        <div class="cv-line cv-sticky">${search('cv-target-search','Найти блок или набор',p.query)}
        <select id="cv-status" aria-label="Статус">${options([['','Все '+ts.length],['missing','Нет'],['off','Выкл.'],['on','Вкл.'],['conflict','Проверить'],['picked','Выбранные']],p.filter)}</select></div>
        <div class="cv-line cv-shortcuts">
            ${btn('pick-visible','Выбрать видимые','quiet')}${btn('pick-none','Снять выбор','quiet')}
        </div>
        <div id="cv-targets"></div>`;
    renderTargets();
}
function visiblePlans() {
    const p = state.picker;
    return [...p.plans.values()].filter(x=>includes(x.target.label,p.query) &&
        (!p.filter || (p.filter==='picked' ? p.keys.has(x.target.key) : x.states.some(s=>s.kind===p.filter))))
        .sort((a,b)=>Number(b.target.key===state.target)-Number(a.target.key===state.target));
}
function renderTargets() {
    const p = state.picker;
    const visible = visiblePlans();
    const all = $('[data-a="pick-visible"]');
    const count = visible.filter(x=>x.available || (p.replace && !x.conflict)).length;
    all.textContent='Выбрать видимые · '+count;
    all.disabled=!count;
    const rows = visible.map(({target:t,states,available,conflict})=>{
        const single = states.length===1;
        const info = single ? describe(states[0]) : conflict ? 'Нужна проверка' :
            countsText(summarize(states),false);
        const hint = t.key===state.target?'Последний выбор · ':'';
        const fix = single && states[0].repair ? btn('repair','Проверить','',`data-key="${esc(t.key)}"`) : '';
        return `<div class="cv-line cv-target">
            <label class="cv-row"><input type="checkbox" data-target="${esc(t.key)}" ${checked(p.keys.has(t.key))} ${disabled(!available && !(p.replace && !conflict))}>
            <span class="cv-grow"><b>${esc(t.label)}</b><small>${hint}${info}</small></span></label>${fix}</div>`;
    }).join('');
    $('#cv-targets').innerHTML = rows?`<div class="cv-list">${rows}</div>`:
        emptyView(p.plans.size?'Нет блоков с такими условиями':'Нет доступных блоков ExtBlocks');
    pickerFooter();
}
function pickerFooter() {
    const p = state.picker;
    const selected = [...p.keys].map(k=>p.plans.get(k));
    const extra = selected.some(x=>x.extraVersion);
    const n = selected.length;
    const independent = selected.some(x=>x.states.some(s=>s.linked===false));
    const help = p.mode==='enable' ? (extra?'В блоке есть другая версия. Обе могут оказаться включены.':
        independent?'Свои копии в выбранных блоках будут обновляться из библиотеки.':
        'Отметьте один или несколько блоков. Остальные записи останутся как есть.') :
        p.mode==='disable'?'Выключатся только связанные копии.':'Удалятся только связанные копии. Оригинал останется в библиотеке.';
    foot.innerHTML = `${state.quick?`<label class="cv-line"><input type="checkbox" id="cv-replace" ${checked(p.replace)}>Выключить остальных связанных персонажей и формы</label>`:`<small class="${extra?'cv-warn':''}">${help}</small>`}
        ${btn('apply',n?modes[p.mode]+' · '+n:'Выберите блоки',p.mode==='remove'?'danger':'primary',disabled(!n))}`;
}


async function applySelection(p) {
    const keys = [...p.keys];
    if (!keys.length) return;
    const names = p.entries.map(variantName).filter(Boolean);
    if (p.mode==='enable' && (keys.some(k=>p.plans.get(k).extraVersion) || new Set(names).size<names.length)
        && !confirm('В одном блоке окажется несколько версий с одинаковым именем. Существующие версии останутся на месте. Продолжить?')) return;
    if (p.mode==='remove' && !confirm('Удалить связанные копии из выбранных блоков ('+keys.length+')? Записи в библиотеке останутся.')) return;
    if (p.replace && !confirm('Выключить остальных связанных персонажей и формы в выбранных блоках?')) return;
    await transact((s,ts)=>{
        if (p.entries.some(e=>!getEntry(e.id)||getEntry(e.id).archived||signature(getEntry(e.id))!==signature(e))) {
            throw Error('Запись изменилась. Откройте список заново.');
        }
        place(ts,p.entries,p.mode,p.plans,p.replace);
        if (p.replace) for (const t of ts) for (const x of t.block.context) {
            const e = managed(x) && getEntry(x.cv_entry);
            if (!e || !['Персонажи','Формы'].includes(e.category) || p.entries.some(a=>a.id===e.id)) continue;
            if (signature(x)!==signature(e)) throw Error('Копия изменена в блоке '+t.label);
            x.disabled = true;
        }
    },keys);
    if (keys.length===1) {
        store().lastTarget = state.target = keys[0];
        save();
    }
    const scroll = p.scroll;
    if (state.quick) {
        close();
        notice('Контексты включены');
        return;
    }
    if (state.destination) go('blocks');
    state.picker = null;
    state.bulk = false;
    state.selected.clear();
    render();
    body.scrollTop = scroll || 0;
    notice(({enable:'Включено',disable:'Выключено',remove:'Убрано'})[p.mode]+' · блоков: '+keys.length);
}

function renderDetail() {
    const e = state.detail;
    const exists = !!getEntry(e.id);
    const records = variantIndex([...libraryRecords(),...sourceRecords()]);
    const linked = getTargets().filter(t=>findLinked(t,e).length).length;
    body.innerHTML = `<div class="cv-line">${btn('back','‹ Назад','quiet')}<h2>${exists?'Редактирование':'Новая запись'}</h2></div>
        <div class="cv-line">${avatar(e)}<label class="cv-grow">Название<input id="cv-name" value="${esc(e.name)}"></label></div>
        <label>Текст контекста<textarea id="cv-text" rows="8" spellcheck="false"></textarea></label>
        ${linked ? `<small>Изменения имени, текста и роли получат связанные блоки · ${linked}</small>`:''}
        ${exists?variantPanel(e,records):''}
        <div class="cv-line">
          <label class="cv-grow">Категория<select id="cv-category">${options(categories.map(x=>[x,x]),e.category)}</select></label>
          <label class="cv-grow">Папка<input id="cv-folder-edit" value="${esc(e.folder)}"></label>
        </div>
        <details><summary>Аватар и роль · ${esc(e.role)}</summary>
            <label>Роль<select id="cv-role">${options([...new Set([...roles,e.role])].map(x=>[x,x]),e.role)}</select></label>
            <label>Ссылка на аватар<input id="cv-avatar-url" value="${esc(e.avatar.startsWith('data:')?'':e.avatar)}" placeholder="https://…"></label>
            <label>Или файл до 350 КБ<input id="cv-avatar-file" type="file" accept="image/png,image/jpeg,image/webp"></label>
        </details>
        ${exists?btn('archive-entry',e.archived?'Вернуть из архива':'Перенести в архив','quiet'):''}`;
    $('#cv-text').value = e.text;
    foot.innerHTML = `<div class="cv-line">${btn('copy','Копировать')}${btn('save-entry','Сохранить','primary')}</div>`;
}
async function saveEntry() {
    const old = state.detail;
    const e = getEntry(old.id);
    const next = {...old,name:$('#cv-name').value,category:$('#cv-category').value,
        folder:$('#cv-folder-edit').value.trim(),role:$('#cv-role').value,
        text:$('#cv-text').value,avatar:await readAvatar(old)};
    if (!next.name.trim()||!next.text.trim()) throw Error('Заполните название и текст');
    if (old.text.replace(/\r\n?/g,'\n')===next.text) next.text = old.text;
    const keys = getTargets().filter(t=>e&&findLinked(t,e).length).map(t=>t.key);
    await transact((s,ts)=>{
        if (!e) return s.entries.push(next);
        if (signature(old)!==signature(e)) throw Error('Запись изменилась. Откройте её заново.');
        updateEntryCopies(ts,e,next);
        s.entries[s.entries.indexOf(e)] = next;
    },keys);
    if (!e) go('library');
    state.detail = null;
    state.recent = [next.id];
    notice('Запись сохранена');
}

function renderBlocks() {
    const ts = getTargets();
    const t = currentTarget() || ts[0];
    if (!t) {
        body.innerHTML = emptyView('Нет доступных блоков. Откройте бота с ExtBlocks или добавьте глобальный блок.');
        return;
    }
    if (state.target!==t.key) {state.target=t.key;state.blockPicked.clear();state.blockDestination='';}
    const items = t.block.context.filter(isText);
    state.blockRows=t.block.context.map((item,i)=>({item,i,snapshot:JSON.stringify(item)})).filter(r=>isText(r.item));
    const block = indexBlock(t);
    if (state.preview) {
        body.innerHTML = `<div class="cv-line">${btn('back','‹ Назад','quiet')}<h2>${esc(t.label)}</h2></div>
            <small>Включённые текстовые записи в порядке блока</small>`+
            (items.filter(x=>!x.disabled).map(x=>`<div><b>${nameOf(x)}</b> · ${esc(x.role||'user')}<pre>${esc(x.text)}</pre></div>`).join('')||emptyView('Нет включённых записей'));
        return;
    }
    body.innerHTML = `<div class="cv-line"><h2>Содержимое блока</h2>${btn('block-copy-mode',state.blockCopy?'Отмена':'Выбрать','quiet',disabled(!items.length&&!state.blockCopy))}</div>
        <select id="cv-block" aria-label="Выбрать блок">${options(ts.map(x=>[x.key,x.label]),t.key)}</select>
        ${state.blockCopy ? `<div class="cv-line cv-shortcuts">${btn('block-select-all','Выбрать все','quiet')}${btn('block-select-none','Снять выбор','quiet')}</div>` : `<div class="cv-line">${btn('block-add','Из библиотеки','primary')}${btn('preview','Просмотр')}</div>`}
        <small>Включено ${items.filter(x=>!x.disabled).length} из ${items.length} · ${esc(t.label)}</small>
        <div class="cv-list">${state.blockRows.map(({item:x,i,snapshot})=>{
            const e = managed(x) && getEntry(x.cv_entry);
            if (state.blockCopy) return `<label class="cv-row"><input type="checkbox" data-block-row="${i}" ${checked(state.blockPicked.get(i)===snapshot)}><span class="cv-grow"><b>${nameOf(x)}</b><small>${x.disabled?'Выключено':'Включено'} · ${esc(x.role||'user')}</small></span></label>`;
            const status = e ? locate(block,e) : null;
            return `<div class="cv-row" data-id="${esc(e?.id)}"><div class="cv-grow"><b>${nameOf(x)}</b>
                <small>${e?describe(status):x.disabled?'Выключено':'Включено'} · ${esc(x.role||'user')}</small></div>
                ${e && !e.archived ? status.kind==='conflict'?btn('pick','Проверить'):btn('toggle',x.disabled?'Включить':'Выключить') :
                    e?'Архив':btn('collect-one','Найти','quiet',`data-name="${esc(x.name)}"`)}</div>`;
        }).join('') || emptyView('Нет текстовых записей')}</div>`;
    if (state.blockCopy) blockCopyFooter();
}
function blockCopyFooter() {
    const count=state.blockPicked.size;
    const ts=getTargets().filter(t=>t.key!==state.target);
    if (!ts.some(t=>t.key===state.blockDestination)) state.blockDestination='';
    foot.innerHTML=`<small>Выбрано: ${count} · Исходный блок не изменится.</small>
        <select id="cv-copy-destination" aria-label="Куда скопировать" ${disabled(!ts.length)}>${options([['',ts.length?'Выберите другой блок':'Других блоков нет'],...ts.map(t=>[t.key,t.label])],state.blockDestination)}</select>
        ${btn('block-copy-apply','Перенести · '+count,'primary',disabled(!count||!state.blockDestination))}`;
}
async function applyBlockCopy() {
    const sourceKey=state.target, destKey=state.blockDestination;
    const picked=new Map(state.blockPicked);
    if (!picked.size || !destKey) return;
    const ts=getTargets();
    const preview=copyBlockRows(ts.find(t=>t.key===sourceKey),ts.find(t=>t.key===destKey),picked);
    if (!preview.additions.length) return notice('Все выбранные записи уже есть в этом блоке');
    let result;
    await transact((s,[dest])=>{
        result=copyBlockRows(getTargets().find(t=>t.key===sourceKey),dest,picked);
        dest.block.context.push(...result.additions);
    },[destKey]);
    state.blockCopy=false;
    state.blockPicked.clear();
    state.blockDestination='';
    store().lastTarget=state.target=destKey;
    save();
    render();
    notice('Перенесено: '+result.additions.length+(result.skipped?' · Уже были: '+result.skipped:''));
}
function renderMore() {
    const s = store();
    body.innerHTML = `<div class="cv-line"><h2>Наборы</h2>${btn('group-new','+ Создать','quiet')}</div>
        <div class="cv-list">${s.groups.map(g=>`<button class="cv-row" data-a="group-open" data-group="${esc(g.id)}"><b class="cv-grow">${nameOf(g)}</b>${g.entries.length} ›</button>`).join('')||emptyView('Сохраните несколько записей для одной ролевой.')}</div>
        <h2>Библиотека</h2>
        ${btn('archive','Архив · '+s.entries.filter(e=>e.archived).length)}
        <label class="cv-line"><input type="checkbox" id="cv-compact" ${checked(s.compact)}>Компактный список</label>
        <details><summary>Резервная копия</summary><small>Содержит записи и наборы. Блоки ExtBlocks сохраняются отдельно.</small>
            ${btn('export','Скачать JSON')}${btn('library-file','Восстановить')}</details>
        <details><summary>Как работают связи</summary>
            <p>«Собрать» копирует текст в библиотеку. Без галочки обновления оригиналы останутся независимыми.</p>
            <p>«В блоки» добавляет и включает запись. Если такой же текст с тем же именем и ролью уже есть, он получит связь. Правки из библиотеки попадут во все доступные связанные копии.</p>
            <p>Включено и выключено здесь относятся к записям внутри блоков. Доступны глобальные наборы и блоки открытого бота.</p>
            ${btn('reload','Перечитать блоки')}</details>`;
}
function renderGroup() {
    const g = state.group;
    const existing = store().groups.some(a=>a.id===g.id);
    body.innerHTML = `<div class="cv-line">${btn('back','‹ Назад','quiet')}<h2>${existing?'Набор':'Новый набор'}</h2></div>
        <label>Название<input id="cv-group-name" value="${esc(g.name)}"></label>
        <div class="cv-list">${store().entries.filter(e=>!e.archived).map(e=>
        `<label class="cv-row"><input type="checkbox" data-member="${esc(e.id)}" ${checked(g.entries.includes(e.id))}>
         ${avatar(e)}<span class="cv-grow"><b>${nameOf(e)}</b><small class="cv-snippet">${esc(e.text.slice(0,100))}</small></span></label>`).join('')}</div>
        ${existing?`<details><summary>Применить сохранённый набор</summary>
            <small>Остальные связанные записи, включая стили, выключатся в выбранных блоках.</small>
            ${getTargets().map(t=>`<label class="cv-row"><input type="checkbox" data-group-target="${esc(t.key)}">${esc(t.label)}</label>`).join('')}
            ${btn('group-apply','Применить набор','tint')}</details>${btn('group-delete','Удалить набор','quiet')}`:''}`;
    foot.innerHTML = btn('group-save','Сохранить набор','primary');
}


function input({target:x}) {
    switch (x.id) {
        case 'cv-search': state.q=x.value; renderLibraryList(); body.scrollTop=0; break;
        case 'cv-scan-search': state.scanQuery=x.value; renderResults(); body.scrollTop=0; break;
        case 'cv-target-search': state.picker.query=x.value; renderTargets(); body.scrollTop=0; break;
    }
}
function change({target:x}) {
    const p = state.picker;
    const toggle = (set,key) => x.checked ? set.add(key) : set.delete(key);
    if (x.hasAttribute('data-variant')) {
        toggle(state.picked,x.dataset.variant);
        const group = x.closest('.cv-versions');
        if (group) {
            const count=group.querySelectorAll('input:checked').length;
            group.querySelector('[data-picked-count]').textContent=count?' · выбрано '+count:'';
        }
        scanFooter();
    }
    if (x.hasAttribute('data-select')) {
        toggle(state.selected,x.dataset.select);
        libraryFooter();
    }
    if (x.hasAttribute('data-block-row')) {
        const i=Number(x.dataset.blockRow);
        const row=state.blockRows.find(r=>r.i===i);
        if (row && x.checked) state.blockPicked.set(i,row.snapshot);
        else state.blockPicked.delete(i);
        blockCopyFooter();
    }
    if (x.hasAttribute('data-target')) {
        toggle(p.keys,x.dataset.target);
        if (p.filter==='picked') renderTargets();
        else pickerFooter();
    }
    switch (x.id) {
        case 'cv-link': state.link=x.checked; break;
        case 'cv-replace':
            p.replace=x.checked;
            if (!p.replace) for (const k of p.keys) if (!p.plans.get(k).available) p.keys.delete(k);
            renderTargets();
            break;
        case 'cv-mode':
            p.mode=x.value; p.keys.clear(); p.filter=''; render(); break;
        case 'cv-status':
            p.filter=x.value; body.scrollTop=0;
            if (p.filter==='picked') p.query=$('#cv-target-search').value='';
            renderTargets();
            break;
        case 'cv-cat': state.cat=x.value; renderLibraryList(); break;
        case 'cv-folder': state.folder=x.value; renderLibraryList(); break;
        case 'cv-scan-filter': state.scanFilter=x.value; renderResults(); break;
        case 'cv-source': state.source=x.value; scan(); render(); break;
        case 'cv-block':
            state.blockPicked.clear(); state.blockDestination='';
            store().lastTarget=state.target=x.value; save(); render(); break;
        case 'cv-copy-destination': state.blockDestination=x.value; blockCopyFooter(); break;
        case 'cv-compact': store().compact=x.checked; save(); ov.classList.toggle('cv-compact',x.checked); break;
    }
}

async function loadFile() {
    const f = await chooseFile('.json,application/json');
    if (!f) return;
    const data = JSON.parse(await f.text());
    const blocks = Array.isArray(data)?data:Array.isArray(data.context)?[data]:
        Array.isArray(data.global_blocks)?data.global_blocks:Array.isArray(data.sets)?data.sets.flatMap(s=>s.global_blocks||[]):[];
    const rows = blocks.flatMap((b,i)=>(Array.isArray(b.context)?b.context:[]).filter(isText)
        .map(item=>({item,label:b.name||f.name,key:'file'+i})));
    if (!rows.length) throw Error('В JSON не найдены текстовые элементы context');
    state.file = {rows,name:f.name};
    state.link = false;
    state.scanQuery = '';
    scan();
}
async function repair(key) {
    const t = getTargets().find(t=>t.key===key);
    const e = state.picker.entries[0];
    if (!t || !locate(indexBlock(t),e).repair) throw Error('Проверьте записи в ExtBlocks');
    const copy = findLinked(t,e)[0];
    if (!confirm(`Блок «${t.label}»\n\nВ блоке · ${copy.name} (${copy.role})\n${copy.text.slice(0,300)}\n\nВ библиотеке · ${e.name} (${e.role})\n${e.text.slice(0,300)}\n\nЗаменить изменённую копию текстом из библиотеки?`)) return;
    await transact(()=>Object.assign(copy,payload(e)),[key]);
    notice('Копия обновлена');
}

async function click(ev) {
    if (ev.target===ov) return close();
    const b = ev.target.closest('[data-a]');
    if (!b || state.busy) return;
    $('.cv-notice').hidden=true;
    const a = b.dataset.a, s = store(), p = state.picker;
    const e = getEntry(b.closest('[data-id]')?.dataset.id || state.detail?.id);
    const selected = attr=>[...body.querySelectorAll('['+attr+']:checked')].map(x=>x.getAttribute(attr));
    try {
        switch(a) {
            case 'close': return close();
            case 'back': return back();
            case 'back-library': go(state.destination?'blocks':state.archive?'more':'library'); break;
            case 'tab':
                if (state.tab===b.dataset.tab && !state.archive && !state.bulk) return;
                go(b.dataset.tab); break;
            case 'filters': state.filters=!state.filters; break;
            case 'bulk-mode': state.bulk=!state.bulk; state.selected.clear(); break;
            case 'select-all': filtered().forEach(x=>state.selected.add(x.id)); return renderLibraryList();
            case 'select-none': state.selected.clear(); return renderLibraryList();
            case 'new': case 'detail':
                state.scroll=body.scrollTop;
                state.detail=e?clone(e):newEntry({name:'',role:'user',text:''});
                break;
            case 'save-entry': await saveEntry(); break;
            case 'copy':
                await navigator.clipboard.writeText($('#cv-text').value);
                return notice('Скопировано');
            case 'archive': go('library'); state.archive=true; break;
            case 'archive-entry': {
                if (!discardEdits()) return;
                const tt = getTargets().filter(t=>findLinked(t,e).length);
                if (!e.archived && !confirm('Перенести запись в архив и выключить связанные копии в доступных блоках?')) return;
                await transact((s,ts)=>{
                    if (!e.archived) for (const t of ts) for (const x of findLinked(t,e)) {
                        if (signature(x)!==signature(e)) throw Error('Копия изменена в блоке '+t.label);
                        x.disabled=true;
                    }
                    e.archived=!e.archived;
                },tt.map(t=>t.key));
                state.detail=null;
                notice(e.archived?'Перенесено в архив':'Возвращено в библиотеку');
                break;
            }
            case 'collect': case 'collect-one': {
                const q = b.dataset.name ?? state.q;
                go('scan');
                state.scanQuery=q;
                if (a==='collect-one') state.scanFilter='all';
                const groups = visibleGroups();
                if (q && groups.length===1) state.expanded.add(state.catalog.indexOf(groups[0]));
                break;
            }
            case 'source': $('#cv-source-tools').hidden=!$('#cv-source-tools').hidden; return;
            case 'file': await loadFile(); break;
            case 'clear-file': state.file=null; state.source=''; state.scanQuery=''; scan(); break;
            case 'refresh': scan(); notice('Список обновлён'); break;
            case 'expand': {
                const i = Number(b.dataset.i);
                state.expanded.has(i)?state.expanded.delete(i):state.expanded.add(i);
                return renderResults();
            }
            case 'simple': {
                const before=state.picked.size;
                for (const g of visibleGroups()) if (!hasVersions(g) && !g.variants[0].saved) {
                    state.picked.add(state.catalog.indexOf(g)+':0');
                }
                if (before===state.picked.size) notice('Нет новых записей без различий');
                else notice('Выбраны все новые тексты без разных версий');
                return renderResults();
            }
            case 'clear': state.picked.clear(); return renderResults();
            case 'save-scan': await saveScan(); break;
            case 'pick': return pick([e]);
            case 'bulk': {
                const entries = selectedEntries();
                if (!state.destination) return pick(entries);
                const t = currentTarget();
                if (!t || t.key!==state.destination) throw Error('Блок больше недоступен');
                const preview = plan(state.blocks.find(b=>b.target.key===t.key),entries,'enable');
                if (!preview.available) throw Error(preview.conflict?'Проверьте конфликтующие копии':'Записи уже включены');
                return await applySelection({entries,mode:'enable',keys:new Set([t.key]),plans:new Map([[t.key,preview]])});
            }
            case 'pick-visible':
                for (const x of visiblePlans()) if (x.available || (p.replace && !x.conflict)) p.keys.add(x.target.key);
                return renderTargets();
            case 'pick-none': p.keys.clear(); return renderTargets();
            case 'apply': return await applySelection(p);
            case 'repair': await repair(b.dataset.key); break;
            case 'block-copy-mode':
                state.blockCopy=!state.blockCopy; state.blockPicked.clear(); state.blockDestination=''; return render(true);
            case 'block-select-all':
                state.blockPicked=new Map(state.blockRows.map(r=>[r.i,r.snapshot])); return render(true);
            case 'block-select-none':
                state.blockPicked.clear(); return render(true);
            case 'block-copy-apply': return await applyBlockCopy();
            case 'preview': state.scroll=body.scrollTop; state.preview=true; break;
            case 'block-add': {
                const key = $('#cv-block').value;
                go('library');
                state.bulk=true;
                state.destination=state.target=key;
                break;
            }
            case 'toggle': {
                const key = $('#cv-block').value;
                await transact((s,[t])=>{
                    const status=locate(indexBlock(t),e);
                    if (!status.linked) throw Error('Копия изменилась. Перечитайте блоки.');
                    connect(t,e,status.kind==='off');
                },[key]);
                return render(true);
            }
            case 'group-new': case 'group-open':
                state.scroll=body.scrollTop;
                state.group=a==='group-new'?{id:uid(),name:'',entries:selectedEntries().map(e=>e.id)}:
                    clone(s.groups.find(x=>x.id===b.dataset.group));
                break;
            case 'group-save': {
                const group={id:state.group.id,name:$('#cv-group-name').value.trim(),entries:selected('data-member')};
                if (!group.name) throw Error('Введите название');
                await transact(s=>{
                    const i=s.groups.findIndex(g=>g.id===group.id);
                    if (i<0) s.groups.push(group);
                    else s.groups[i]=group;
                });
                go('more'); notice('Набор сохранён'); break;
            }
            case 'group-apply': {
                const keys=selected('data-group-target');
                if (!keys.length) throw Error('Выберите блоки');
                const g=s.groups.find(x=>x.id===state.group.id);
                if (!g.entries.some(id=>getEntry(id)&&!getEntry(id).archived)) throw Error('В наборе нет активных записей');
                if (!confirm('Применить сохранённый набор? Остальные связанные записи в выбранных блоках выключатся.')) return;
                await transact((s,ts)=>applyGroup(s,ts,g),keys);
                notice('Набор применён'); break;
            }
            case 'group-delete':
                if (!confirm('Удалить набор? Записи останутся в библиотеке.')) return;
                await transact(s=>{s.groups=s.groups.filter(g=>g.id!==state.group.id);});
                state.group=null;
                break;
            case 'reload': go('blocks'); break;
            case 'undo':
                await undo();
                if (s.undo) return;
                go('library'); notice('Последнее изменение отменено'); break;

            case 'export':download(base(s),'sora-context-vault.json');return;
            case 'library-file':{const f=await chooseFile('.json,application/json');if(!f)return;const data=validate(JSON.parse(await f.text()));if(!confirm('Объединить импорт с текущей библиотекой? Совпадающие ID с разным содержимым будут пропущены.'))return;await transact(s=>{let skipped=0;for(const e of data.entries){if(!s.entries.some(x=>x.id===e.id))s.entries.push(e);else skipped++;}const conflicts=new Set(data.entries.filter(e=>s.entries.some(x=>x.id===e.id&&signature(x)!==signature(e))).map(e=>e.id));for(const g of data.groups)if(!s.groups.some(x=>x.id===g.id)&&!g.entries.some(id=>conflicts.has(id)))s.groups.push(g);notice(`Импорт завершён. Совпадающих ID: ${skipped}`);});break;}
            default: return;
        }
        render();
    } catch (err) {
        console.error('[CV]',err);
        notice(err.message||String(err),true);
    }
}
function init(){const c=ctx();store();const menu=document.querySelector('#extensionsMenu');if(menu&&!document.querySelector('#cv-menu')){const el=document.createElement('div');el.id='cv-menu';el.className='list-group-item flex-container flexGap5';el.innerHTML=`<div class="fa-solid fa-book-bookmark extensionsMenuExtensionButton"></div><span>Context Vault</span>`;el.onclick=()=>open();menu.append(el);const q=document.createElement('div');q.id='cv-quick-menu';q.className=el.className;q.innerHTML=`<div class="fa-solid fa-layer-group extensionsMenuExtensionButton"></div><span>Быстрые контексты</span>`;q.onclick=()=>open(true);menu.append(q);}const host=document.querySelector('#extensions_settings2,#extensions_settings');if(host&&!document.querySelector('#cv-settings')){const div=document.createElement('div');div.id='cv-settings';div.className='extension_container';div.innerHTML=`<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>Sora Context Vault</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div><div class="inline-drawer-content"><button type="button" class="menu_button">Открыть библиотеку</button><small>v0.4.1</small></div></div>`;div.querySelector('button').onclick=()=>open();host.append(div);}}
const c=ctx();window.SoraContextVault={open:()=>open(),quick:()=>open(true)};if(c.eventSource&&c.event_types?.APP_READY)c.eventSource.on(c.event_types.APP_READY,init);if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
