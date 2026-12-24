import test from 'node:test';
import assert from 'node:assert/strict';
import {clone, collectCatalog, newEntry, connect, makeItem} from '../src/core.js';
import {indexBlock, locate, summarize, plan, place} from '../src/placement.js';

const raw = (text='red',disabled=false) => ({type:'text',id:'source',name:'Alex',text,role:'user',disabled});
const block = (key,context=[]) => ({key,label:key,block:{context}});
const look = (t,e) => locate(indexBlock(t),e);
const preview = (ts,entries,mode='enable') => new Map(ts.map(t=>[t.key,plan(indexBlock(t),entries,mode)]));

test('collect once across 26 blocks, preserve disabled sources and distinguish same-name versions',()=>{
    const ts=Array.from({length:26},(_,i)=>block(String(i)));
    ts[11].block.context.push(raw());
    ts[12].block.context.push(raw('red',true));
    ts[13].block.context.push(raw('blue'));
    const before=clone(ts);
    const rows=ts.flatMap(t=>t.block.context.map(item=>({item,key:t.key})));
    const groups=collectCatalog(rows,[]);
    assert.equal(groups.length,1);
    assert.deepEqual(groups[0].variants.map(v=>v.sources.size),[2,1]);
    assert.deepEqual(ts,before);
    const e=newEntry(groups[0].variants[0].item);
    const plans=preview(ts,[e]);
    assert.equal(plans.get('13').extraVersion,true);
    place(ts.slice(0,10),[e],'enable',plans);
    assert.deepEqual(ts.slice(10),before.slice(10));
    assert.deepEqual(summarize(ts.map(t=>look(t,e))),{on:11,off:1,independent:2,missing:14,conflict:0});
    assert.ok(ts.slice(0,10).every(t=>t.block.context[0].cv_entry===e.id));
});

test('one existing independent copy is linked in place and can be turned off or removed',()=>{
    const e=newEntry(raw()), t=block('a',[raw('red',true),raw('other')]);
    const other=clone(t.block.context[1]);
    for (const mode of ['enable','disable','remove']) {
        place([t],[e],mode,preview([t],[e],mode));
        if (mode==='remove') assert.deepEqual(t.block.context,[other]);
        else {
            assert.equal(t.block.context[0].id,'source');
            assert.equal(t.block.context[0].disabled,mode==='disable');
            assert.equal(t.block.context[0].cv_entry,e.id);
            assert.equal(t.block.context.length,2);
        }
    }
});

test('ambiguous or externally edited copies block a batch before the first write',()=>{
    const e=newEntry(raw());
    for (const context of [[raw(),raw()],[makeItem(newEntry(e))],[{...makeItem(e),text:'external'}]]) {
        const ts=[block('first'),block('last',context)];
        const plans=preview(ts,[e]);
        assert.equal(plans.get('last').conflict,true);
        assert.throws(()=>place(ts,[e],'enable',plans));
        assert.deepEqual(ts[0].block.context,[]);
    }
});

test('stale target state cancels placement, including changes to independent copies',()=>{
    const e=newEntry(raw()), t=block('1',[raw()]);
    const plans=preview([t],[e]);
    t.block.context[0].disabled=true;
    assert.throws(()=>place([t],[e],'enable',plans));
    assert.deepEqual(t.block.context,[raw('red',true)]);
});

test('bulk disable and removal skip independent copies and absent records',()=>{
    const a=newEntry(raw()), b=newEntry({...raw(),name:'B'}), c=newEntry({...raw(),name:'C'});
    const t=block('a',[raw()]);
    connect(t,b);
    for (const mode of ['disable','remove']) {
        const plans=preview([t],[a,b,c],mode);
        assert.deepEqual(plans.get('a').changes,[b]);
        place([t],[a,b,c],mode,plans);
        assert.deepEqual(t.block.context[0],raw());
    }
    assert.equal(t.block.context.length,1);
});
