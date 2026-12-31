// LuCI services are the boundary; exercise the actual component's DOM/actions.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { readFileSync } = require('node:fs');
const source = readFileSync(`${__dirname}/johnny-update.js`, 'utf8');

function setup(state = 'idle', readonly = false) {
    const nodes = [], calls = [], polls = [], modals = [];
    let response = { code: 0, stdout: JSON.stringify({ state, current: 'current', latest: 'latest', message: 'status' }) };
    function E(tag, attrs = {}, children = []) {
        const node = { tag, ...attrs, children, textContent: typeof children === 'string' ? children : '' };
        nodes.push(node);
        return node;
    }
    const ui = {
        createHandlerFn: (self, fn, ...args) => () => (typeof fn === 'string' ? self[fn] : fn).apply(self, args),
        showModal: (title, contents) => modals.push({ title, contents }),
        hideModal() {}, addNotification() {}, awaitReconnect: () => calls.push('reconnect')
    };
    const fs = { exec: async (_, [action,target]) => { if(action==='flash')assert.equal(target,'latest'); calls.push(action); return response; } };
    const L = { hasViewPermission: () => !readonly, url: path => path, resource:path=>path, env:{resource_version:'test-29'} };
    const component = new Function('baseclass', 'fs', 'ui', 'poll', 'E', 'L', 'window', source)(
        { extend: value => value }, fs, ui, {
            add: fn => polls.push(fn), remove: fn => polls.splice(polls.indexOf(fn), 1)
        }, E, L, { location: { host: 'router' } });
    return { component, calls, polls, modals, nodes, setResponse: value => { response = value; },
        button: label => nodes.find(n => n.tag === 'button' && n.textContent === label) };
}

for (const [state, disabled] of Object.entries({
    idle: [false, true, true], available: [false, false, true], ready: [false, true, false],
    checking: [true, true, true], downloading: [true, true, true], flashing: [true, true, true]
})) test(`update state ${state} enables only valid actions`, async () => {
    const t = setup(state);
    await t.component.render();
    assert.deepEqual(['检查更新', '下载并校验', '保留配置升级'].map(label => t.button(label).disabled), disabled);
    assert.equal(t.button('下载并校验').hidden,state!=='available');
    assert.equal(t.button('保留配置升级').hidden,state!=='ready');
});

test('flash view loads its stylesheet on navigation and exposes build details',async()=>{
    const t=setup('current');await t.component.render();
    assert(t.nodes.some(n=>n.tag==='link'&&n.href==='johnny/johnny-native.css?v=test-29'));
    t.button('版本详情').click();
    assert.equal(t.modals.at(-1).title,'版本详情');
    assert.deepEqual(t.calls,['status']);
});
test('actions tab keeps native fields, optional reset and unknown hardware controls on redraw',async()=>{
    const t=setup(),online=await t.component.render(),fields=['dl_backup','restore','sysupgrade'].map(name=>({dataset:{name}}));
    const grid={classList:{add(){}},replaceChildren(...items){this.items=items;},appendChild(item){this.items.push(item);}};
    const node={classList:{add(){}},querySelector:key=>key==='.cbi-section-node'?grid:online,querySelectorAll:()=>fields};
    const section={render:async()=>node};
    t.component.attach(section,{});
    await section.render();
    assert.deepEqual(grid.items.map(n=>n.class),['johnny-online-update','jn-backup','jn-manual']);
    assert.equal(grid.items[1].children[1].children[1],fields[0]);
    assert.equal(grid.items[1].children[2].children[1],fields[1]);
    assert.equal(grid.items[2].children[1],fields[2]);
    fields.push({dataset:{name:'reset'}});await section.render();
    assert.equal(grid.items[3].children[0].children[1],fields[3]);
    fields.push({dataset:{name:'mtdselect'}});grid.items=null;await section.render();
    assert.equal(grid.items,null);
});
test('installed version comes from ROM and keeps the full build identifier', async () => {
    const t=setup();
    t.setResponse({code:0,stdout:JSON.stringify({state:'idle',display_version:'26.11.10',current:'test-tag'})});
    await t.component.render();
    assert(t.nodes.some(n=>n.textContent==='JohnnyWrt 26.11.10'));
    assert(t.nodes.some(n=>n.textContent==='test-tag'));
});
test('read-only view cannot enable update actions', async () => {
    const t = setup('ready', true);
    await t.component.render();
    for (const name of ['检查更新','下载并校验','保留配置升级']) assert(t.button(name).disabled);
    t.button('版本详情').click();
    assert.deepEqual(t.calls,['status']);
});

test('unavailable status leaves the surrounding firmware page renderable', async () => {
    const t = setup();
    t.setResponse({ code: 1, stderr: 'Permission denied' });
    const element = await t.component.render();
    assert.equal(element.tag, 'div');
    assert(t.nodes.some(n => n.textContent.includes('Permission denied')));
    for (const name of ['检查更新','下载并校验','保留配置升级']) assert(t.button(name).disabled);
    t.button('版本详情').click();
    assert.deepEqual(t.modals.at(-1).contents.slice(0, 2).map(row => row.children[1].textContent), ['暂不可用', '暂不可用']);
});

test('poll failure disables flashing and clears open version details until recovery', async () => {
    const t = setup('ready');
    await t.component.render();
    t.button('版本详情').click();
    const rows = t.modals.at(-1).contents.slice(0, 2);
    const versions = () => rows.map(row => row.children[1].textContent);
    assert.deepEqual(versions(), ['current', 'latest']);
    t.setResponse({ code: 0, stdout: 'not JSON' });
    await t.polls[0]();
    assert(t.button('保留配置升级').disabled);
    assert.deepEqual(versions(), ['暂不可用', '暂不可用']);
    t.setResponse({ code: 0, stdout: JSON.stringify({ state:'available', current:'current', latest:'newer', message:'status' }) });
    await t.polls[0]();
    assert.deepEqual(versions(), ['current', 'newer']);
});

test('flash requires a separate explicit confirmation', async () => {
    const t = setup('ready');
    await t.component.render();
    t.button('保留配置升级').click();
    assert.equal(t.modals.length, 1);
    assert.doesNotMatch(t.modals[0].contents[0].textContent, /ZeroTier/);
    assert.match(t.modals[0].contents[0].textContent, /备份/);
    assert(!t.calls.includes('flash'));
    await t.button('确认升级并重启').click();
    assert.deepEqual(t.calls, ['status', 'flash', 'reconnect']);
});

test('check and download use the fixed backend and do not flash', async () => {
    const t = setup('available');
    await t.component.render();
    await t.button('检查更新').click();
    await t.button('下载并校验').click();
    assert.deepEqual(t.calls, ['status', 'check', 'download']);
});

test('saving backup configuration and rerendering keeps only one poll', async () => {
    const t = setup();
    await t.component.render();
    await t.component.render();
    assert.equal(t.polls.length, 1);
});

test('update source opens the independent JohnnyWrt release repository', async () => {
    const t=setup();await t.component.render();
    const source=t.nodes.find(n=>n.tag==='a'&&n.textContent==='Johnnnypro / JohnnyWrt');
    assert.equal(source?.href,'https://github.com/Johnnnypro/JohnnyWrt/releases');
});
test('an open confirmation expires on a new target or failed status read',async()=>{
    for(const res of [{code:1},{code:0,stdout:JSON.stringify({state:'ready',latest:'newer'})}]){
        const t=setup('ready');await t.component.render();t.button('保留配置升级').click();
        const confirm=t.button('确认升级并重启');
        t.setResponse(res);await t.polls[0]();assert(confirm.disabled);
        await confirm.click();assert(!t.calls.includes('flash'));
    }
});
