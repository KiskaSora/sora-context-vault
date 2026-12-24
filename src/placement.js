import {isText, managed, signature, variantName, connect, disconnect} from './core.js';

// Index the contexts once per view, including disabled and independent copies.
function add(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
}

export function indexBlock(target) {
    const links = new Map(), exact = new Map(), names = new Map();
    for (const x of target.block.context) {
        if (!isText(x)) continue;
        if (managed(x)) add(links, x.cv_entry, x);
        add(exact, signature(x), x);
        if (variantName(x)) add(names, variantName(x), x);
    }
    return {target, links, exact, names};
}

export function locate(block, entry) {
    const linked = block.links.get(entry.id) || [];
    const sig = signature(entry);
    const matches = block.exact.get(sig) || [];
    const other = (block.names.get(variantName(entry)) || []).some(x => signature(x) !== sig);
    if (linked.length > 1 || matches.length > 1) return {kind:'conflict', reason:'Несколько копий'};
    if (linked.length && !matches.includes(linked[0])) {
        return {kind:'conflict', reason:'Копия изменена', repair: !matches.length};
    }
    if (!matches.length) return {kind:'missing', other};
    const item = matches[0];
    if (managed(item) && !linked.length) return {kind:'conflict', reason:'Связь с другой записью'};
    return {kind:item.disabled ? 'off' : 'on', linked:!!linked.length, other};
}

export function summarize(states) {
    const counts = {on:0, off:0, missing:0, conflict:0, independent:0};
    for (const s of states) {
        counts[s.kind]++;
        if (s.linked === false) counts.independent++;
    }
    return counts;
}

export function actionable(state, mode) {
    switch (mode) {
        case 'enable': return state.kind === 'missing' || state.kind === 'off' ||
            (state.kind === 'on' && !state.linked);
        case 'disable': return state.linked && state.kind === 'on';
        case 'remove': return !!state.linked;
        default: return false;
    }
}

export function plan(block, entries, mode) {
    const states = entries.map(e => locate(block, e));
    const changes = entries.filter((e,i) => actionable(states[i], mode));
    const conflict = states.some(s => s.kind === 'conflict');
    return {target:block.target, states, changes, conflict,
        available:!conflict && changes.length > 0,
        extraVersion:mode === 'enable' && states.some(s => s.other && s.kind !== 'on')};
}

// Only apply actions the user previewed. Recheck every target before the first write.
export function place(targets, entries, mode, previews, replace=false) {
    const plans = targets.map(t => plan(indexBlock(t), entries, mode));
    const unique = new Set(entries.map(signature));
    if (mode === 'enable' && unique.size !== entries.length) throw Error('Выберите одну из одинаковых записей.');
    for (const p of plans) {
        const preview = previews.get(p.target.key);
        if (p.conflict || (!p.available && !replace) || JSON.stringify(preview?.states) !== JSON.stringify(p.states)) {
            throw Error('Содержимое блока изменилось. Откройте выбор блоков заново.');
        }
    }
    for (const p of plans) {
        for (const e of p.changes) {
            if (mode === 'remove') disconnect(p.target, e);
            else connect(p.target, e, mode === 'enable');
        }
    }
}
