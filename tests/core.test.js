import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs';import {empty,targets,importRows,connect,disconnect,updateEntryCopies,applyGroup,newEntry,validate,signature,findLinked,copyBlockRows} from '../src/core.js';
const item=(name,text,disabled=false)=>({id:name,type:'text',name,role:'user',text,disabled});
const target=(context=[])=>({key:'1',label:'test',block:{context}});
test('identical text dedupes; different versions survive',()=>{const s=empty();importRows(s,[{item:item('Sora','2.0::hair::')},{item:item('Sora','2.0::hair::',true)},{item:item('Sora','1.5::hair::')}]);assert.equal(s.entries.length,2);assert.equal(s.entries[0].text,'2.0::hair::');});
test('attach existing record, preserve ID, update without enabling disabled',()=>{const x=item('Sora','2.0::hair::',true),t=target([x]),e=newEntry(x);connect(t,e,false);assert.equal(t.block.context.length,1);assert.equal(x.id,'Sora');const n={...e,text:'1.5::hair::'};updateEntryCopies([t],e,n);assert.equal(x.text,n.text);assert.equal(x.disabled,true);});
test('external edit blocks sync',()=>{const e=newEntry(item('Sora','a')),t=target();connect(t,e);t.block.context[0].text='external';assert.throws(()=>updateEntryCopies([t],e,{...e,text:'b'}),/Конфликт/);assert.equal(t.block.context[0].text,'external');});
test('group does not change ordinary context',()=>{const s=empty(),a=newEntry(item('Sora','a')),b=newEntry(item('Tony','b')),raw=item('chat','c');s.entries=[a,b];const t=target([raw]);connect(t,a);connect(t,b);applyGroup(s,[t],{entries:[b.id]});assert.equal(findLinked(t,a)[0].disabled,true);assert.equal(findLinked(t,b)[0].disabled,false);assert.equal(raw.disabled,false);disconnect(t,a);assert.equal(t.block.context.length,2);});
test('scope enumeration',()=>{const b={id:'a',name:'NAI',block_type:'generated',context:[]};const c={extensionSettings:{ExtBlocks:{sets:[{name:'set',global_blocks:[b]}]}},characterId:0,characters:[{name:'bot',avatar:'bot.png',data:{extensions:{ExtBlocks:[{...b,id:'b'}]}}}]};assert.equal(targets(c).length,2);assert.notEqual(targets(c)[0].key,targets(c)[1].key);});
test('validate rejects duplicate IDs',()=>{const s=empty();const e=newEntry(item('A','a'));s.entries=[e,e];assert.throws(()=>validate(s));});
test('real naiduet export, when fixture available',{skip:!process.env.CV_FIXTURE},()=>{const p=process.env.CV_FIXTURE;if(!p)return;const data=JSON.parse(fs.readFileSync(p,'utf8'));const s=empty();const rows=data.context.filter(x=>x.type==='text').map(item=>({item}));importRows(s,rows);assert.equal(s.entries.length,rows.length);assert.equal(s.entries.find(e=>e.name==='Тони').text,rows.find(r=>r.item.name==='Тони').item.text);assert.equal(s.entries.find(e=>e.name==='Сора ').role,'user');});

test('bulk block copy preserves exact text, role, status and order; no duplicate or source mutation',()=>{
 const a={...item('Sora','2.0::hair::\n',true),role:'system',cv_entry:'linked'},b=item('Sora','other version'),c=item('Haru','existing');
 const source=target([a,b,c]),dest={...target([{...c,id:'existing'}]),key:'2'};
 const old=JSON.stringify(source.block.context);
 const result=copyBlockRows(source,dest,new Map([[2,JSON.stringify(c)],[1,JSON.stringify(b)],[0,JSON.stringify(a)]]));
 assert.equal(result.skipped,1);assert.equal(result.additions.length,2);
 assert.deepEqual(result.additions.map(x=>x.text),[a.text,b.text]);
 assert.equal(result.additions[0].role,'system');assert.equal(result.additions[0].disabled,true);
 assert.notEqual(result.additions[0].id,a.id);assert.ok(!('cv_entry' in result.additions[0]));
 assert.equal(JSON.stringify(source.block.context),old);assert.equal(dest.block.context.length,1);
 assert.throws(()=>copyBlockRows(source,dest,new Map([[0,'stale']])),/изменился/);
 assert.throws(()=>copyBlockRows(source,source,new Map()),/другой блок/);
});
