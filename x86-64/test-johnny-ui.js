const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const load = name => fs.existsSync(`${__dirname}/${name}`) ? fs.readFileSync(`${__dirname}/${name}`, 'utf8') : 'return {}';
const model = new Function('baseclass', load('johnny-model.js'))({ extend: x => x });
function setup(file, readonly = false) {
    const nodes = [], calls = [], polls = [], modals = [], notifications=[];
    let account={logged_in:false},probe=async()=>({outcome:'passed',timestamp:100,elapsed_ms:12,device:'zt123'});
    const storage={},doc={createElementNS:(_,tag)=>E(tag)};
    let exit=async()=>({ip:"203.0.113.8",country:"JP",age:0});
    const connectivity=new Function('baseclass','localStorage',load('johnny-connectivity.js'))({extend:x=>x},{getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v});
    let status = {time:1, system:{}, interfaces:[], meowx:{running:true}, zerotier:{node:{online:true},networks:[],lan:{}}};
    function E(tag, attrs = {}, children = []) {
        const node = {tag, ...attrs, children, textContent:typeof children === 'string' ? children : '',
            replaceChildren(...children) { this.children=children; }, appendChild(n) { this.children.push(n); },
            classList:{add(){},remove(){}}, style:attrs.style||{}, setAttribute(k,v){this[k]=v;}};
        if ('disabled' in attrs) node.disabled=attrs.disabled!=null;
        nodes.push(node); return node;
    }
    const rpc = {declare: spec => async (...args) => {calls.push([spec.method,...args]); if(status instanceof Error) throw status;
        if(spec.method==='exit_info')return exit(...args);
        if(spec.method==='status') return status;
        if(spec.method==='panel_status') {if(account instanceof Error)throw account;return account;}
        if(spec.method==='probe') return probe(...args);
        if(spec.method==='check') return {boot:status.zerotier.boot,running:status.zerotier.running,node:status.zerotier.node,network:status.zerotier.networks[0],lan:{}};
        return {accepted:true};}};
    const ui = {changes:{init:async()=>{},apply:async()=>{}},addNotification:(_,node)=>notifications.push(node.textContent),showModal:(title,content)=>{modals.push([title,content]);return {parentElement:doc.overlay};},hideModal(){doc.closed=true;}};
    const uci = {load:async()=>{},unload(){},get:()=>null,sections:()=>[],changes:async()=>({})};
    const meowx = {panelStatus:async()=>({logged_in:false}),panelProfile:async()=>({}),subscriptionName:s=>s.name,openDashboard:async()=>{}};
    const view = new Function('view','rpc','uci','ui','poll','meowx','model','connectivity','E','L','navigator','document','localStorage',load(file))(
        {extend:x=>x},rpc,uci,ui,{add:fn=>polls.push(fn),remove:fn=>polls.splice(polls.indexOf(fn),1)},meowx,model,connectivity,E,
        {hasViewPermission:()=>!readonly,resource:x=>x,url:(...x)=>x.join('/')},{clipboard:{writeText:async()=>{}}},doc,{getItem:k=>storage[k],setItem:(k,v)=>storage[k]=v});
    return {view,nodes,calls,polls,modals,uci,meowx,connectivity,notifications,doc,storage,setExit:f=>exit=f,setProbe:p=>probe=p,setAccount:a=>{account=a;meowx.panelStatus=async()=>a;},setStatus:s=>status=s,button:label=>nodes.findLast(n=>n.tag==='button' && (n.textContent===label||n['aria-label']===label))};
}
function readyProbe(readonly=false){
    const t=setup('johnny-zerotier.js',readonly);
    t.setStatus({zerotier:{boot:'boot-1',running:true,node:{online:true,address:'node-1'},networks:[{id:'0123456789abcdef',status:'OK',portDeviceName:'zt123',assignedAddresses:['10.0.0.2/24']}],lan:{}}});
    return t;
}
test('ZeroTier only probes on a click; preserves target during status refresh',async()=>{
    const t=readyProbe();await t.view.render(await t.view.load());
    t.view.probeIP.value='192.168.8.2';t.view.probePort.value='443';
    await t.polls[0]();assert.equal(t.view.probeIP.value,'192.168.8.2');
    assert(!t.calls.some(c=>c[0]==='probe'));
    await t.button('开始检测').click();assert(t.calls.some(c=>c[0]==='probe'&&c[2]==='192.168.8.2'&&c[3]===443));
    assert.match(t.view.probeStatus.children[0].textContent,/上次检测通过/);
});
test('ZeroTier probe prevents duplicate calls, readonly calls and stale asynchronous success',async()=>{
    const ro=readyProbe(true);await ro.view.render(await ro.view.load());assert(ro.button('开始检测').disabled);
    await ro.button('开始检测').click();assert(!ro.calls.some(c=>c[0]==='probe'));
    const t=readyProbe();await t.view.render(await t.view.load());t.view.probeIP.value='192.168.8.2';t.view.probePort.value='443';
    let finish;t.setProbe(()=>new Promise(resolve=>finish=resolve));
    const pending=t.button('开始检测').click();await t.view.runProbe();
    assert.equal(t.calls.filter(c=>c[0]==='probe').length,1);
    t.view.probeIP.value='192.168.8.3';t.view.probeIP.input();
    finish({outcome:'passed',timestamp:100});await pending;
    assert.equal(t.connectivity.read(t.view.id).result,undefined);
});
test('ZeroTier failed request clears in-flight state and reports error without claiming a failed TCP check',async()=>{
    const t=readyProbe();await t.view.render(await t.view.load());t.view.probeIP.value='192.168.8.2';t.view.probePort.value='443';
    t.setProbe(async()=>{throw Error('RPC unreachable');});await t.button('开始检测').click();
    assert.equal(t.view.probing,false);assert.equal(t.connectivity.read(t.view.id).result,undefined);
    assert.match(t.view.probeError,/未完成/);
});
test('homepage renders without account and keeps unavailable telemetry unknown', async()=>{
    const t=setup('johnny-home.js'); assert.equal(typeof t.view.render,'function');
    await t.view.render(await t.view.load());
    assert(t.nodes.some(n=>n.textContent.includes('尚未登录订阅账户')));
    assert(t.nodes.some(n=>n.textContent==='暂无订阅用量信息'));
});
test('homepage polling leaves offscreen controls alone and keeps visible keyboard focus',async()=>{
    const t=setup('johnny-home.js'),v=t.view;
    await v.render(await v.load());
    const page=t.doc.scrollingElement={scrollTop:1098,clientHeight:664};
    const main={scrollTop:0};
    v.content.isConnected=true;
    v.content.closest=()=>main;
    v.content.contains=()=>true;
    let top=-800,focuses=0;
    const control=t.doc.activeElement={tagName:'BUTTON',className:'jw-node',textContent:'Tokyo',
        getAttribute:()=>null,getBoundingClientRect:()=>({top,bottom:top+40}),
        focus(){focuses++;page.scrollTop=0;}}; // Simulate a browser ignoring preventScroll.
    v.content.querySelectorAll=()=>[control];
    await t.polls[0]();
    assert.equal(focuses,0);
    assert.equal(page.scrollTop,1098);
    top=280;page.scrollTop=320;
    await t.polls[0]();
    assert.equal(focuses,1);
    assert.equal(page.scrollTop,320);
});
test('homepage restores a collapsed scroll position only during redraw, including nested theme scrolling',async()=>{
    const t=setup('johnny-home.js'),v=t.view;
    await v.render(await v.load());
    const page=t.doc.scrollingElement={scrollTop:928},main={scrollTop:0};
    v.content.isConnected=true;
    v.content.closest=()=>main;
    v.content.replaceChildren=()=>{page.scrollTop=main.scrollTop=0;};
    await t.polls[0]();
    assert.equal(page.scrollTop,928);
    page.scrollTop=0;main.scrollTop=355;
    await t.polls[0]();
    assert.equal(main.scrollTop,355);
    assert.equal(page.scrollTop,0);
    main.scrollTop=0;
    await t.polls[0]();
    assert.equal(main.scrollTop,0);
});
test('homepage renders generic interfaces without the removed ZeroTier integration',async()=>{
    const t=setup('johnny-home.js');
    t.setStatus({system:{},interfaces:[{name:'eth0',physical:true,state:'unknown'}]});
    await t.view.render(await t.view.load());
    assert(t.nodes.some(n=>n.textContent==='状态未报告'));
    assert(!t.nodes.some(n=>n.textContent==='ZeroTier'));
});
test('both homepage log links point to the native log page',async()=>{
    const t=setup('johnny-home.js');
    t.view.render(await t.view.load());
    assert.equal(t.nodes.filter(n=>n.tag==='a'&&n.href==='admin/status/logs').length,2);
});

test('homepage stop and restart need explicit confirmation',async()=>{
    const t=setup('johnny-home.js'); assert.equal(typeof t.view.render,'function'); await t.view.render(await t.view.load());
    await t.button('关闭').click(); assert.equal(t.modals.length,1);
    assert(!t.calls.some(x=>x[0]==='meow_action'));
    await t.button('确认关闭').click(); assert(t.calls.some(x=>x[0]==='meow_action'&&x[1]==='stop'));
});
test('service operation reports completion or failure from the backend',async()=>{
    const t=setup('johnny-home.js'); await t.view.render(await t.view.load());
    await t.view.serviceAction('reload');
    t.setStatus({system:{},interfaces:[],meowx:{running:true,operation:{action:'reload',state:'failed'}},zerotier:{}});
    await t.view.refresh();
    assert.match(t.view.notice,/失败/);
    t.setStatus({system:{},interfaces:[],meowx:{running:true,operation:{action:'reload',state:'done'}},zerotier:{}});
    await t.view.refresh();
    assert.match(t.view.notice,/已完成/);
});
test('unjoined ZeroTier still refreshes its service and node status',async()=>{
    const t=setup('johnny-zerotier.js');await t.view.render(await t.view.load());
    t.setStatus({zerotier:{running:false,node:{online:false},networks:[],lan:{}}});
    await t.view.inspect(); assert.equal(t.view.running,false);assert.equal(t.view.node.online,false);
});
test('readonly homepage cannot mutate services',async()=>{
    const t=setup('johnny-home.js',true); assert.equal(typeof t.view.render,'function'); await t.view.render(await t.view.load());
    assert(t.button('关闭').disabled); assert(t.button('重载').disabled); assert(t.button('重启').disabled);
});
test('writable homepage leaves service buttons enabled',async()=>{
    const t=setup('johnny-home.js'); await t.view.render(await t.view.load());
    assert.equal(t.button('关闭').disabled,false);
    assert.equal(t.button('重启').disabled,false);
});
test('homepage status failure disables controls and duplicate rendering replaces polling',async()=>{
    const t=setup('johnny-home.js'); assert.equal(typeof t.view.render,'function'); await t.view.render(await t.view.load());
    await t.view.render(await t.view.load()); assert.equal(t.polls.length,1);
    t.setStatus(new Error('offline')); await t.polls[0]();
    assert(t.button('开启').disabled); assert(t.nodes.some(n=>n.textContent.includes('状态读取失败')));
});
test('ZeroTier authorization button only checks actual state and never fakes readiness',async()=>{
    const t=setup('johnny-zerotier.js'); assert.equal(typeof t.view.render,'function');
    t.setStatus({zerotier:{node:{online:true},networks:[{id:'0123456789abcdef',status:'ACCESS_DENIED'}],lan:{}}});
    await t.view.render(await t.view.load()); await t.button('我已授权，立即检测').click();
    assert(t.calls.some(x=>x[0]==='check')); assert(!t.nodes.some(n=>n.textContent==='已连接'));
    assert(t.nodes.some(n=>n.textContent==='请自行打开 ZeroTier 授权面板，授权此设备。'));
});
test('ZeroTier refresh tracks service changes and clears stale success on failure',async()=>{
    const t=setup('johnny-zerotier.js');
    t.setStatus({zerotier:{running:false,node:{online:false},networks:[{id:'0123456789abcdef',status:'REQUESTING_CONFIGURATION'}],lan:{}}});
    await t.view.render(await t.view.load());
    t.setStatus({zerotier:{running:true,node:{online:true},networks:[{id:'0123456789abcdef',status:'OK',assignedAddresses:['10.147.0.2/24']}],lan:{}}});
    await t.polls[0]();
    assert.equal(t.view.running,true);
    assert.equal(t.view.node.online,true);
    t.setStatus(new Error('unreachable')); await t.polls[0]();
    assert.notEqual(t.view.running,true);
    assert.notEqual(t.view.node.online,true);
    assert.equal(t.view.network,null);
});
test('ZeroTier distinguishes disabled managed addressing while retaining manual target detection',async()=>{
    const t=readyProbe();
    t.setStatus({zerotier:{running:true,node:{online:true},networks:[{id:'0123456789abcdef',status:'OK',allowManaged:false,assignedAddresses:['10.0.0.2/24']}],lan:{}}});
    await t.view.render(await t.view.load());
    assert(t.nodes.some(n=>n.textContent.includes('自动地址与路由未启用')));
    assert(t.nodes.some(n=>n.href==='admin/services/zerotier/config'));
    assert(t.nodes.some(n=>n.textContent==='已授权'));
    assert.equal(t.button('开始检测').disabled,false);
    t.view.probeIP.value='192.168.8.2';t.view.probePort.value='443';
    await t.button('开始检测').click();
    assert(t.calls.some(c=>c[0]==='probe'));
    assert(!t.calls.some(c=>c[0]==='join'));
});
test('homepage retains MeowX controls and interface state without a ZeroTier service card',async()=>{
    const t=setup('johnny-home.js');
    t.setStatus({meowx:{running:true},interfaces:[{name:'zt123',state:'unknown'}],zerotier:{running:true,node:{online:true},networks:[{id:'0123456789abcdef',portDeviceName:'zt123',status:'OK',allowManaged:false}],lan:{}}});
    await t.view.render(await t.view.load());
    assert(!t.nodes.some(n=>n.tag==='h3'&&n.textContent==='ZeroTier'));
    assert(!t.nodes.some(n=>n.textContent==='自动地址与路由未启用'));
    for(const label of ['打开面板','重载','重启'])assert(t.button(label));
    assert(t.nodes.some(n=>n.href==='admin/services/meowx'&&n.textContent==='服务设置'));
});
test('network wizard previews bypass settings without applying and preserves fields on back',async()=>{
    const t=setup('johnny-network.js');
    t.uci.sections=(config,type)=>config==='network'&&type==='device'?[{'.name':'bridge',name:'br-lan',type:'bridge',ports:['eth0']}]:[];
    t.uci.get=(config,section,key)=>section==='bridge'&&key==='ports'?['eth0']:null;
    t.setStatus({interfaces:[{name:'eth0',physical:true,state:'up'},{name:'eth1',physical:true,state:'up'}],lan:{addresses:[{address:'10.147.0.2',mask:24}]}});
    await t.view.render(await t.view.load());
    let applied=false;t.view.applyPlan=async()=>{applied=true;};
    await t.button('下一步 →').click();
    t.nodes.findLast(n=>n.tag==='input'&&n.value==='static'&&n.type==='radio').change({target:{checked:true}});
    for(const [label,value] of [['管理 IP 地址','10.147.0.3'],['主路由网关','10.147.0.1'],['首选 DNS','1.1.1.1']])
        t.nodes.findLast(n=>n.tag==='input'&&n['aria-label']===label).input({target:{value}});
    await t.button('预览变更 →').click();
    assert.equal(t.view.step,2);assert.equal(applied,false);
    assert(t.view.plan.summary.some(s=>s.includes('10.147.0.3')));
    await t.button('上一步').click();assert.equal(t.view.values.address,'10.147.0.3');
});
test('main router selection immediately separates WAN from the displayed LAN ports',async()=>{
    const t=setup('johnny-network.js');
    t.setStatus({interfaces:[{name:'eth0',physical:true},{name:'eth1',physical:true}],zerotier:{lan:{}}});
    await t.view.render(await t.view.load());
    t.view.values.lanPorts=['eth0','eth1'];
    t.nodes.findLast(n=>n.tag==='input'&&n.value==='main').change();
    assert.deepEqual(t.view.values.lanPorts,['eth0']);
});
test('network wizard starts with the existing WAN mode and DHCP setting',async()=>{
    const t=setup('johnny-network.js');
    const values={'network.wan.device':'eth1','network.wan.proto':'static','network.wan.ipaddr':'192.0.2.2','network.wan.netmask':'255.255.255.0','network.wan.gateway':'192.0.2.1','network.wan.dns':['9.9.9.9'],'network.lan.ipaddr':'192.168.50.1','network.lan.netmask':'255.255.255.0','dhcp.lan.ignore':'1'};
    t.uci.get=(...keys)=>values[keys.join('.')];
    await t.view.render({status:{interfaces:[{name:'eth0',physical:true},{name:'eth1',physical:true}],zerotier:{lan:{}}},changes:{}});
    assert.equal(t.view.values.protocol,'static');assert.equal(t.view.values.wanAddress,'192.0.2.2');assert.equal(t.view.values.wanGateway,'192.0.2.1');assert.equal(t.view.values.dnsPrimary,'9.9.9.9');assert.equal(t.view.values.dhcp,false);
});
test('network wizard accepts and preserves native WAN deny policies',()=>{
    for(const policy of ['DROP','REJECT']){
        const t=setup('johnny-network.js');
        t.uci.sections=(config,type)=>config==='firewall'&&type==='zone'?[{'.name':'wan_zone',name:'wan',network:['wan','wan6'],input:'REJECT',output:'ACCEPT',forward:policy}]:[];
        const env=t.view.environment({status:{interfaces:[{name:'eth0',physical:true},{name:'eth1',physical:true}]},changes:{}});
        assert.equal(env.complex,false,policy);
        const plan=model.networkPlan({role:'main',wanPort:'eth1',lanPorts:['eth0'],protocol:'dhcp',address:'192.168.50.1',mask:'255.255.255.0',dhcp:true,ipv6:false},env);
        const wan=plan.updates.find(s=>s.config==='firewall'&&s.section==='wan_zone');
        for(const key of ['input','output','forward'])assert.equal(Object.hasOwn(wan.values,key),false,key);
    }
});

test('network wizard refuses restrictive firewall policy and disabled forwarding',()=>{
    for(const restriction of ['policy','forwarding','zone-owner']){
        const t=setup('johnny-network.js');
        t.uci.sections=(config,type)=>config==='firewall'&&type==='zone'?[{'.name':'lan_zone',name:'lan',network:['lan'],input:restriction==='policy'?'DROP':'ACCEPT',forward:'ACCEPT',output:'ACCEPT'},...(restriction==='zone-owner'?[{'.name':'custom',name:'isolated',network:['lan']}]:[])]:config==='firewall'&&type==='forwarding'&&restriction==='forwarding'?[{src:'lan',dest:'wan',enabled:'0'}]:[];
        assert.equal(t.view.environment({status:{interfaces:[{name:'eth0',physical:true}]},changes:{}}).complex,true,restriction);
    }
});
test('network wizard refuses implicit LAN VLAN and other-session pending configuration',()=>{
    const t=setup('johnny-network.js');t.uci.get=(c,s,o)=>c==='network'&&s==='lan'&&o==='device'?'eth0.10':null;
    assert.equal(t.view.environment({status:{interfaces:[{name:'eth0',physical:true}]},changes:{}}).complex,true);
    t.uci.get=()=>null;
    assert.equal(t.view.environment({status:{interfaces:[],pending_network:true},changes:{}}).pending,true);
});
test('network apply refuses newly staged work and changed configuration before any write',async()=>{
    for(const changed of ['pending','topology']){
        const t=setup('johnny-network.js');let saved=false;
        t.uci.save=async()=>{saved=true;};
        const status={interfaces:[{name:'eth0',physical:true}],zerotier:{lan:{}}};
        t.setStatus(status);await t.view.render({status,changes:{}});
        if(changed==='pending')t.setStatus({...status,pending_network:true});
        else t.uci.sections=()=>[{'.name':'custom',name:'custom'}];
        await assert.rejects(()=>t.view.applyPlan({updates:[],deletes:[]}),/未应用|变化/);
        assert.equal(saved,false);
    }
});
function subscriptionPage(readonly=false){
    const t=setup('johnny-home.js',readonly);
    t.subscription={'.name':'demo',name:'Demo',used_bytes:'100',total_bytes:'1000',update_ts:'100'};
    t.uci.get=()=> 'subscription:demo';t.uci.sections=()=>[t.subscription];
    t.meowx.refreshSubscription=async()=>({success:true,applied:true});
    t.text=()=>{const read=n=>typeof n==='string'?n:Array.isArray(n)?n.map(read).join(' '):read(n?.children||[]);return read(t.view.content);};
    return t;
}
test('one icon updates the selected subscription and redisplays provider quota without account login',async()=>{
    const t=subscriptionPage();let selected,loaded=false;
    t.meowx.refreshSubscription=async id=>{selected=id;return {success:true,applied:true};};
    await t.view.render(await t.view.load());
    const button=t.button('更新订阅与用量');assert(button,'accessible refresh control');
    t.uci.unload=c=>{assert.equal(c,'meowx');loaded=false;};
    t.uci.load=async c=>{assert.equal(c,'meowx');loaded=true;t.subscription={...t.subscription,used_bytes:'200',update_ts:'200'};};
    await button.click();
    assert.equal(selected,'demo');assert(loaded);assert.match(t.text(),/200 B/);assert.match(t.text(),/已应用/);
    assert(!t.button('刷新账户'));assert(!t.button('刷新用量'));
    assert.equal(button.textContent,'');assert.equal(button.title,'更新订阅与用量');
});
test('subscription refresh serializes repeated clicks while polling and clears its loading state',async()=>{
    const t=subscriptionPage();let finish,count=0;
    t.meowx.refreshSubscription=()=>{count++;return new Promise(resolve=>finish=resolve);};
    await t.view.render(await t.view.load());const button=t.button('更新订阅与用量');assert(button);
    const first=button.click();await new Promise(setImmediate);await button.click();await t.polls[0]();
    assert.equal(count,1);assert(t.button('更新订阅与用量').disabled);assert.match(t.text(),/正在更新/);
    finish({success:true,applied:true});await first;
    assert.equal(t.button('更新订阅与用量').disabled,false);assert(!/正在更新/.test(t.text()));
});
test('subscription refresh rejects read-only, local profiles, unavailable status, busy service and pending changes',async()=>{
    for(const kind of ['readonly','local','offline','service','session','global']){
        const t=subscriptionPage(kind==='readonly');let count=0;
        t.meowx.refreshSubscription=async()=>{count++;return {success:true};};
        if(kind==='local')t.uci.get=()=> 'file:local.yaml';
        if(kind==='offline')t.setStatus(new Error('offline'));
        if(kind==='service')t.setStatus({meowx:{operation:{state:'running'}}});
        if(kind==='session')t.uci.changes=async()=>({meowx:[['set','config','profile','file:other']]});
        if(kind==='global')t.setStatus({meowx:{pending:true}});
        await t.view.render(await t.view.load());const button=t.button('更新订阅与用量');assert(button,kind);await button.click();
        assert.equal(count,0,kind);
    }
});
test('subscription result distinguishes busy, failed download, failed apply and service-off update',async()=>{
    for(const [response,expected] of [[{success:false,busy:true},/正在更新/],[{success:false,error_type:'download'},/失败.*保留/],[{success:true,applied:false},/应用失败/],[{success:true},/未应用/]]){
        const t=subscriptionPage();t.meowx.refreshSubscription=async()=>response;
        await t.view.render(await t.view.load());const button=t.button('更新订阅与用量');assert(button);await button.click();
        assert.match(t.text(),expected);assert(!t.text().includes('已应用'));assert.equal(t.notifications.length,0,'native helper owns response notifications');
        assert.equal(t.button('更新订阅与用量').disabled,false);
    }
});
test('subscription refresh rechecks pending and operation state and rejects an incomplete status response',async()=>{
    for(const status of [{}, {meowx:{pending:true}}, {meowx:{operation:{state:'running'}}}]){
        const t=subscriptionPage();let calls=0;
        t.meowx.refreshSubscription=async()=>{calls++;return {success:true};};
        await t.view.render(await t.view.load());
        t.setStatus(status);await t.button('更新订阅与用量').click();
        assert.equal(calls,0);assert.equal(t.notifications.length,1);
    }
});
test('subscription transport failure keeps known quota and reports uncertainty instead of success',async()=>{
    const t=subscriptionPage();t.meowx.refreshSubscription=async()=>{throw Error('RPC lost');};
    await t.view.render(await t.view.load());const button=t.button('更新订阅与用量');assert(button);await button.click();
    assert.match(t.text(),/100 B/);assert.match(t.text(),/未确认/);assert(!t.text().includes('已应用'));
    assert.equal(t.button('更新订阅与用量').disabled,false);assert.equal(t.notifications.length,1);
});
test('subscription reload failure keeps the last profile and quota usable for retry',async()=>{
    const t=subscriptionPage();let cached=true,fail=true,calls=0;
    t.uci.get=()=>cached?'subscription:demo':undefined;
    t.uci.sections=()=>cached?[t.subscription]:[];
    t.uci.unload=()=>{cached=false;};
    t.uci.load=async()=>{if(fail)throw Error('UCI read failed');cached=true;t.subscription={...t.subscription,used_bytes:'200'};};
    t.meowx.refreshSubscription=async()=>{calls++;return {success:true,applied:true};};
    await t.view.render({status:{meowx:{}},account:{logged_in:false}});
    await t.button('更新订阅与用量').click();
    assert(t.text().includes('100 B'));assert(t.text().includes('更新结果未确认'));
    await t.view.refresh();assert(t.text().includes('100 B'));
    assert(!t.button('更新订阅与用量').disabled);
    fail=false;await t.button('更新订阅与用量').click();
    assert.equal(calls,2);assert(t.text().includes('200 B'));assert(t.text().includes('已应用'));
});
test('subscription result does not follow the user to another selected profile',async()=>{
    const t=subscriptionPage();await t.view.render(await t.view.load());const button=t.button('更新订阅与用量');assert(button);await button.click();
    assert.match(t.text(),/已应用/);t.uci.get=()=> 'file:local.yaml';t.view.draw();assert(!t.text().includes('已应用'));
});
test('account status transport failure is not treated as confirmed logout',async()=>{
    const t=setup('johnny-home.js');t.setAccount(new Error('offline'));
    await t.view.render(await t.view.load());
    assert(t.nodes.some(n=>n.textContent==='账户状态暂不可用'));
});
test('subscription switching is serialized and reports failure',async()=>{
    const t=setup('johnny-home.js');let finish,count=0;
    t.meowx.switchProfile=()=>{count++;return new Promise(resolve=>{finish=resolve;});};
    await t.view.render(await t.view.load());
    const select=t.nodes.findLast(n=>n.tag==='select'&&n['aria-label']==='当前订阅');
    const first=select.change({target:{value:'subscription:one'}});
    const second=select.change({target:{value:'subscription:two'}});
    // Wait for UCI changes and the independent server-side pending check.
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(count,1);
    finish({success:false,error:'invalid subscription'});await Promise.all([first,second]);
    assert(t.notifications.some(s=>s.includes('invalid subscription')));
});

test('network wizard changes role and previews without adding IPv6 controls or policy',async()=>{
    const t=setup('johnny-network.js');
    t.uci.sections=(c,type)=>c==='network'&&type==='device'?[{'.name':'bridge',name:'br-lan',type:'bridge',ports:['eth0','eth1']}]:[];
    t.uci.get=(c,s,k)=>s==='bridge'&&k==='ports'?['eth0','eth1']:null;
    t.setStatus({interfaces:[{name:'eth0',physical:true},{name:'eth1',physical:true}],zerotier:{lan:{}}});
    await t.view.render(await t.view.load());
    t.nodes.findLast(n=>n.tag==='input'&&n.value==='main'&&n.type==='radio').change();
    await t.button('下一步 →').click();
    assert.equal(t.view.step,1);
    assert(!t.button('开启 IPv6'));assert(!t.button('关闭 IPv6'));
    await t.button('预览变更 →').click();
    assert.equal(t.view.step,2);
    assert(!t.view.plan.updates.some(x=>Object.hasOwn(x.values,'ipv6')));
});

test('manual checks remain available without automatic controller readiness',async()=>{
    const t=setup('johnny-home.js');
    await t.view.render(await t.view.load());
    await t.polls[0]();
    assert(!t.calls.some(([name])=>name==='site_check'));
    await t.button('立即检测').click();
    assert.equal(t.calls.filter(([name])=>name==='site_check').length,1);
    const ro=setup('johnny-home.js',true);
    await ro.view.render(await ro.view.load());
    assert(ro.button('立即检测').disabled);
    t.setStatus({meowx:{running:true},sites:{busy:true}});
    await t.polls[0]();
    assert(t.button('检测中…').disabled);
    t.setStatus({meowx:{running:true},sites:{time:100,results:{'www.google.com':{state:'challenge',http:403},'chatgpt.com':{state:'ok',http:200,ms:120}}}});
    await t.polls[0]();
    assert(t.nodes.some(n=>n.textContent==='需验证'));
    assert(t.nodes.some(n=>n.textContent==='120 ms'));
    assert(t.nodes.some(n=>n.href==='admin/system/flash'));
});
test('switching a subscription must not overwrite pending settings',async()=>{
    const t=subscriptionPage();let changed=false;
    t.meowx.switchProfile=async()=>{changed=true;return {success:true};};
    t.uci.changes=async()=>({meowx:[['set']]});
    await t.view.render(await t.view.load());
    await t.nodes.findLast(n=>n['aria-label']==='当前订阅').change({target:{value:'subscription:two'}});
    assert(!changed);
    assert(t.notifications.some(n=>n.includes('未保存')));
});
test('counter samples from a previous interface must not appear after failover',async()=>{
    const t=setup('johnny-home.js');
    const report=(time,name)=>({time,meowx:{},interfaces:[{name,physical:true,rx:time*30,tx:time*20}]});
    await t.view.render({status:report(1,'eth0')});
    t.setStatus(report(2,'eth0'));await t.view.refresh();assert.equal(t.view.history.length,1);
    t.setStatus(report(63,'eth0'));await t.view.refresh();assert.equal(t.view.history.length,1);
    t.setStatus(report(64,'eth1'));await t.view.refresh();assert.equal(t.view.history.length,0);
});
test('home uses local day and night scenes and never passes arbitrary location data into URLs',async()=>{
    const t=setup('johnny-home.js');
    await t.view.render(await t.view.load());
    const art=()=>t.nodes.findLast(n=>n.class?.includes('jw-hero')).style;
    for(const [country,continent,key] of [['SG','AS','sg'],['NG','AF','africa'],['ZZ','AN','antarctica'],['../../test','ZZ','world']]){
        t.view.exit={country,continent,ip:'203.0.113.1'};t.view.draw();
        for(const phase of ['day','night'])assert(art().includes('/'+key+'-'+phase+'.avif'));
    }
    const files=fs.readdirSync(__dirname+'/home/art');
    assert.equal(files.length,72);
    for(const file of files){
        assert.match(file,/^[a-z]+-(day|night)\.avif$/);
        assert.equal(fs.readFileSync(__dirname+'/home/art/'+file).toString('ascii',4,12),'ftypavif');
    }
    assert(!t.calls.some(([name])=>name==='exit_info'));
});
test('native mode and selector controls honor pending changes and group order',async()=>{
    const t=setup('johnny-home.js');
    let changes=0;
    t.meowx.api=async (method,path,body)=>{
        if(method==='PUT'){changes++;assert.equal(path,'/proxies/Route%20A');assert.equal(body.name,'Next');return {};}
        if(path==='/configs')return {mode:'rule'};
        return {proxies:{B:{type:'Selector',all:['X']},'Route A':{type:'Selector',now:'Next',all:['Next']},GLOBAL:{type:'Selector',all:['Route A','B']}}};
    };
    await t.view.render(await t.view.load());
    assert.equal(t.view.group,'Route A');
    await t.view.choose('node','Next','Route A');
    assert.equal(changes,1);
    t.uci.changes=async()=>({meowx:[['set']]});
    await t.view.choose('node','Next','Route A');
    assert.equal(changes,1);
    assert(t.notifications.some(n=>n.includes('未保存')));
});

function exitPage(readonly=false){
    const t=setup('johnny-home.js',readonly);
    t.mx={running:true,available:true,pid:10,mode:'rule'};
    t.setStatus({time:100,meowx:t.mx});
    t.auto={now:'Tokyo'};
    t.meowx.api=async(_,path)=>path==='/configs'?{mode:t.mx.mode}:
        {proxies:{Main:{type:'Selector',now:'Auto',all:['Auto']},Auto:t.auto}};
    t.queries=()=>t.calls.filter(([name])=>name==='exit_info');
    t.open=async()=>{t.view.render(await t.view.load());await new Promise(resolve=>setTimeout(resolve,0));};
    return t;
}
test('mode button has a plain label and opens the mode selector on click',async()=>{
    const t=exitPage();await t.open();
    await t.button('规则模式').click();
    assert.equal(t.modals.at(-1)[0],'切换模式');
    assert.deepEqual(t.nodes.findLast(n=>n['aria-label']==='代理模式').children.map(n=>n.value),['rule','global','direct']);
});
test('background and detached home pages skip polling and confirm the route when visible again',async()=>{
    const t=exitPage();await t.open();
    const previous=t.calls.length, nodes=t.nodes.length;
    t.doc.hidden=true;await t.polls[0]();
    t.doc.hidden=false;t.view.content.isConnected=false;await t.polls[0]();
    assert.equal(t.calls.length,previous);assert.equal(t.nodes.length,nodes);
    t.auto.now='Paris';delete t.view.content.isConnected;await t.polls[0]();
    assert(t.calls.slice(previous).some(c=>c[0]==='status'));
    assert.equal(t.view.path.at(-1),'Paris');
});
test('visible home checks the exit independently, masks it and allows manual refresh',async()=>{
    const t=exitPage();await t.open();
    assert.equal(t.queries().length,1);
    assert.equal(t.view.exit.country,'JP');
    assert(!t.nodes.some(n=>n.textContent.includes('203.0.113.8')));
    t.button('显示出口 IP').click();assert(t.nodes.some(n=>n.textContent.includes('203.0.113.8')));
    for(let i=0;i<12;i++)await t.polls[0]();
    assert.equal(t.queries().length,1);
    await t.button('刷新出口').click();assert.equal(t.queries()[1][2],true);
    assert.equal(t.calls.filter(([name])=>name==='site_check').length,1);
    t.view.exitDue=0;t.doc.hidden=true;await t.polls[0]();assert.equal(t.queries().length,2);
    t.doc.hidden=false;await t.polls[0]();assert.equal(t.queries().length,3);
});
test('exit preference persists, manual check still works and readonly or stopped pages never check',async()=>{
    const ro=exitPage(true);await ro.open();assert.equal(ro.queries().length,0);
    const t=exitPage();t.mx.running=false;await t.open();assert.equal(t.queries().length,0);
    t.mx.running=true;await t.polls[0]();assert.equal(t.queries().length,1);
    t.button('自动检测出口').click();await t.open();assert.equal(t.queries().length,1);
    assert.equal(t.button('自动检测出口')['aria-checked'],'false');
    await t.button('刷新出口').click();assert.equal(t.queries().length,2);
});
test('late exit results cannot follow a nested node change, service restart or mode change',async()=>{
    const t=exitPage();let finish;t.setExit(()=>new Promise(resolve=>finish=resolve));await t.open();
    await t.polls[0]();assert.equal(t.queries().length,1);
    t.auto.now='Seoul';t.setExit(async()=>({ip:'203.0.113.9',country:'KR',age:120}));
    for(let i=0;i<6;i++)await t.polls[0]();
    finish({ip:'203.0.113.8',country:'JP',age:0});await new Promise(setImmediate);
    assert.equal(t.view.exit.country,'KR');assert(t.nodes.some(n=>n.textContent==='2 分钟前更新'));
    t.setExit(async()=>{throw Error('offline');});await t.button('刷新出口').click();
    assert.equal(t.view.exit.country,'KR');assert(t.nodes.some(n=>n.textContent.includes('已过期')));
    t.setStatus({meowx:{...t.mx,pid:11}});await t.polls[0]();assert(!t.view.exit);
    t.mx.mode='global';t.setStatus({meowx:{...t.mx,pid:11}});await t.polls[0]();
    assert.equal(t.queries().length,5);
});
test('node flag replaces only a leading country label, independent of the measured exit',async()=>{
    const t=setup('johnny-home.js'), v=t.view;
    await v.render(await v.load());
    v.data.meowx.connections=147;
    v.group='节点选择';v.groups=[v.group];
    for(const [name,country,continent,label] of [
        ['🇯🇵 Example','JP','AS','日本'],['JP Example [01]','JP','AS','日本'],
        ['🇯🇵 JP Example','HK','AS','香港'],['Example','','EU','欧洲'],['🇯🇵 Example','','','全球'],
        ['JProxy JP','','','全球'],['JP-Example','','','全球']]){
        v.path=[v.group,name];
        v.proxies={[v.group]:{now:name},[name]:{history:[{delay:49}]}};
        v.exit={country,continent,ip:'203.0.113.1',city:'Tokyo'};v.draw();
        const line=t.nodes.findLast(n=>n.class==='jw-node-line');
        const node=line.children.at(-1),flagged=/^(🇯🇵|JP[ -])/.test(name);
        assert.equal(line.children.length,flagged?2:1);
        if(flagged)assert.equal(line.children[0].src,'johnny/home/icons/flag-jp.svg');
        assert.equal(node.className,'jw-node');assert.equal(node.textContent,flagged?name.slice(name.indexOf('Example')):name);
        assert.equal(node.title,node.textContent);assert(!node.disabled);
        assert(t.nodes.findLast(n=>n.class==='jw-address').children[1].textContent.startsWith(label+' · •••'));
    }
    assert(t.nodes.some(n=>n.textContent==='节点选择 · 147 个连接'));
    assert(t.nodes.some(n=>n.class==='jw-delay'&&n.textContent==='49 ms'));
    assert(t.nodes.some(n=>n.tag==='svg'&&n.class==='jw-graph'));
    for(const file of fs.readdirSync(__dirname+'/home/art').filter(f=>/^[a-z]{2}-day/.test(f)))
        assert(fs.existsSync(__dirname+'/home/icons/flag-'+file.slice(0,2)+'.svg'));
});
test('visible site checks share fresh results, expire at one hour and follow the route',async()=>{
    const t=exitPage(),checks=()=>t.calls.filter(([name])=>name==='site_check');
    await t.open();assert.equal(checks().length,1);
    const key=checks()[0][1];assert.match(key,/^[a-f0-9]{8}$/);assert.equal(checks()[0][2],false);
    const report={time:100,route:key,results:{'www.google.com':{state:'ok',http:200,ms:72}}};
    const tick=async time=>{t.setStatus({time,meowx:t.mx,sites:report});await t.polls[0]();};
    await tick(1000);await tick(3699);assert.equal(checks().length,1);
    t.doc.hidden=true;await tick(3700);assert.equal(checks().length,1);
    t.doc.hidden=false;await tick(3700);assert.equal(checks().length,2);
    report.time=3700;
    t.auto.now='Paris';for(let i=0;i<6;i++)await tick(3701+i);
    assert.equal(checks().length,3);assert.notEqual(checks()[2][1],key);
    assert.equal(t.view.currentSites().time,0);
    t.mx.running=false;await tick(3800);assert.equal(checks().length,3);assert.equal(t.view.currentSites().time,0);
});
test('a proxy timeout hides unconfirmed results and only rechecks a changed route on recovery',async()=>{
    for(const changed of [false,true]){
        const t=exitPage(),api=t.meowx.api,checks=()=>t.calls.filter(([name])=>name==='site_check');
        await t.open();
        const sites={time:100,route:checks()[0][1],results:{'chatgpt.com':{state:'ok',ms:72}}};
        t.setStatus({time:130,meowx:t.mx,sites});
        t.meowx.api=async(m,p)=>{if(p==='/proxies')throw Error('timeout');return api(m,p);};
        for(let i=0;i<6;i++)await t.polls[0]();
        assert.equal(checks().length,1);assert.equal(t.queries().length,1);
        assert(!t.view.currentSites().results);
        assert(!t.nodes.findLast(n=>n.class==='jw-exit').children.some(n=>n.class==='jw-address'));
        if(changed)t.auto.now='Paris';
        t.meowx.api=api;
        for(let i=0;i<6;i++)await t.polls[0]();
        assert.equal(checks().length,changed?2:1);assert.equal(t.queries().length,changed?2:1);
        if(changed)assert.notEqual(checks()[1][1],sites.route);
        else assert.equal(t.view.currentSites().results['chatgpt.com'].ms,72);
    }
});
test('initial missing proxy data pauses checks in rule mode but direct mode needs no selector',async()=>{
    for(const mode of ['rule','direct']){
        const t=exitPage();t.mx.mode=mode;
        t.meowx.api=async(_,p)=>p==='/configs'?{mode}:null;
        await t.open();
        assert.equal(t.queries().length,mode==='direct'?1:0);
        assert.equal(t.calls.filter(c=>c[0]==='site_check').length,mode==='direct'?1:0);
    }
});
test('connection rows show service details without exposing tokens or reissuing requests',async()=>{
    const t=setup('johnny-home.js');
    t.meowx.mesh=async()=>({backend:'Running',settings:{enabled:true}});
    t.meowx.po0Status=async()=>({success:true,enabled:true,custom:[{token:'do-not-show',result:{kind:'success'}},{result:{ok:false}}]});
    t.meowx.ggyStatus=t.meowx.akileStatus=async()=>({success:true,enabled:false});
    await t.view.render(await t.view.load());
    const count=t.calls.length;
    for(const name of ['喵窝','白名单上报'])await t.button('查看'+name+'详情').click();
    const text=JSON.stringify(t.modals);
    assert.match(text,/已连接/);assert.match(text,/po0/);assert.match(text,/1 \/ 2 成功/);
    assert.doesNotMatch(text,/do-not-show/);assert.equal(t.calls.length,count);
});
test('auto sites can be disabled independently of manual checks, pending operations and read-only views',async()=>{
    for(const flag of ['readonly','hidden','busy','unavailable','disabled']){
        const t=exitPage(flag==='readonly');t.doc.hidden=flag==='hidden';
        if(flag==='disabled')t.storage['johnny.autoSites']='false';
        if(flag==='unavailable')t.mx.available=false;
        if(flag==='busy')t.setStatus({meowx:t.mx,sites:{busy:true}});
        await t.open();assert(!t.calls.some(c=>c[0]==='site_check'),flag);
        if(flag==='disabled'){await t.button('立即检测').click();assert(t.calls.some(c=>c[0]==='site_check'&&c[2]));}
    }
});
test('direct ports are selected, single port mode is guarded and toggling roles retains LAN',async()=>{
    const t=setup('johnny-network.js');t.uci.get=(c,s,k)=>s==='lan'&&k==='device'?'eth0':null;
    t.setStatus({interfaces:[{name:'eth0',physical:true}]});await t.view.render(await t.view.load());
    assert.deepEqual(t.view.values.lanPorts,['eth0']);t.nodes.findLast(n=>n.value==='main').change();
    assert(t.button('下一步 →').disabled);assert.throws(()=>t.view.makePlan(t.view.env),/LAN/);
    t.setStatus({interfaces:[{name:'eth0',physical:true},{name:'eth1',physical:true}]});await t.view.render(await t.view.load());
    t.view.values.lanPorts=['eth0','eth1'];for(const role of ['main','bypass'])t.nodes.findLast(n=>n.value===role).change();
    assert.deepEqual(t.view.values.lanPorts,['eth0','eth1']);
});
test('polling discards prior proxy samples on stop and reloads externally switched subscriptions',async()=>{
    const t=subscriptionPage();let cached='demo';t.uci.get=()=>`subscription:${cached}`;
    t.uci.load=async()=>{cached='second';};
    await t.view.render({status:{time:1,meowx:{running:true,pid:1,subscription:'demo',rx:1,tx:1}}});
    t.setStatus({time:6,meowx:{running:true,pid:1,subscription:'second',rx:11,tx:11}});
    await t.polls[0]();assert.equal(cached,'second');assert.equal(t.view.proxyHistory.length,1);
    t.setStatus({time:11,meowx:{running:false}});await t.polls[0]();assert.equal(t.view.proxyHistory.length,0);
});
test('wizard leaves unrecognized bridge members for advanced settings',()=>{
    const t=setup('johnny-network.js');t.uci.sections=(c,type)=>c==='network'&&type==='device'?[{'.name':'bridge',name:'br-lan',type:'bridge',ports:['eth0','dheth0']}]:[];
    assert(t.view.environment({status:{interfaces:[{physical:true,name:'eth0'}]},changes:{}}).complex);
});
for(const legacy of [false,true])test('single port bypass limits writes to LAN address fields, legacy helper '+legacy,async()=>{
    const t=setup('johnny-network.js'),v=t.view;
    const lan={device:'br-lan',proto:'static',ipaddr:'192.0.2.5',gateway:'192.0.2.1',netmask:'255.255.255.0',dns:['1.1.1.1']};
    const bridge={'.name':'bridge',name:'br-lan',type:'bridge',ports:['eth0']};
    if(legacy)bridge.ports.push('dheth0');
    t.uci.sections=(c,type)=>c==='network'&&type==='device'?[bridge]:c==='network'&&type==='interface'?[{'.name':'lan'}]:[];
    t.uci.get=(c,s,k)=>{if(s==='wan'||s==='wan6')return null;const data=c==='dhcp'?{ignore:'1',ra:'relay'}:s==='bridge'?bridge:lan;return k?data[k]:data;};
    const status={dheth0_missing:true,interfaces:[{physical:true,name:'eth0',state:'up'}],lan:{up:true,addresses:[{address:lan.ipaddr}]}};
    t.setStatus(status);
    if(legacy){
        assert(v.environment({status:{...status,dheth0_missing:false}}).complex);
        bridge.ports.push('eth0.10');assert(v.environment({status}).complex);bridge.ports.pop();
    }
    await v.render(await v.load());assert.equal(v.step,1);assert(!t.button('下一步 →'));
    await t.button('更改模式').click();
    t.nodes.findLast(n=>n.value==='main').change();assert(t.button('下一步 →').disabled);
    t.nodes.findLast(n=>n.value==='bypass').change();await t.button('下一步 →').click();
    await t.button('预览变更 →').click();assert(t.button('应用并确认连接').disabled);
    await t.button('上一步').click();assert.equal(v.step,1);
    t.nodes.findLast(n=>n['aria-label']==='备用 DNS').input({target:{value:'9.9.9.9'}});
    await t.button('预览变更 →').click();assert(!t.button('应用并确认连接').disabled);
    const writes=[];t.uci.save=async()=>{};t.uci.set=(...a)=>writes.push(a);
    await v.applyPlan(v.plan);
    assert.deepEqual(writes,[['network','lan','dns',['1.1.1.1','9.9.9.9']],['network','lan','peerdns','0']]);
});
test('picker dismisses only on backdrop, and submits the unmodified node key after confirmation',async()=>{
    const t=setup('johnny-home.js'),v=t.view,writes=[],raw='🇭🇰 HK Hong Kong';
    const proxies={Route:{type:'Selector',now:'JP Tokyo',all:['JP Tokyo',raw]}};
    t.meowx.api=async(m,p,b)=>m==='PUT'?(writes.push(b.name),{}):p==='/configs'?{mode:'rule'}:{proxies};
    const overlay=t.doc.overlay={contains:()=>true,addEventListener(k,fn){this[k]=fn;},removeEventListener(k){delete this[k];}};
    await v.render(await v.load());v.chooser('node');
    const pick=()=>t.nodes.findLast(n=>n.class==='jw-picks').children[1].click();
    pick();overlay.click({target:{}});assert(!t.doc.closed);
    overlay.click({target:overlay});assert(t.doc.closed);assert(!overlay.click);assert.deepEqual(writes,[]);
    v.chooser('node');pick();await t.button('确认切换').click();assert.deepEqual(writes,[raw]);assert(!overlay.click);
    v.chooser('node');t.doc.closed=false;overlay.contains=()=>false;
    overlay.click({target:overlay});assert(!t.doc.closed);assert(!overlay.click);
});
test('connection summary excludes the LAN bridge from physical port counts',async()=>{
    const t=setup('johnny-home.js');
    t.setStatus({interfaces:[{name:'eth0',physical:true,state:'up'},{name:'br-lan',physical:false,state:'up'}]});
    await t.view.render(await t.view.load());
    assert(t.nodes.some(n=>n.tag==='summary'&&n.textContent==='物理网口 · 1 / 1 已连接'));
    const ports=t.nodes.find(n=>n.tag==='details'&&n.children[0].textContent.includes('物理网口'));
    assert.deepEqual(ports.children.slice(1).map(row=>row.children[0].textContent),['eth0']);
});
test('network changes expose IPv6 service changes and never display PPPoE secrets',()=>{
    const t=setup('johnny-network.js');t.uci.get=(c,s,k)=>k==='ra'?'relay':k==='password'?'hidden-before':null;
    const changes=t.view.planChanges({updates:[{config:'dhcp',section:'lan',values:{ra:'disabled'}},{config:'network',section:'wan',values:{password:'hidden-after'}}],deletes:[]});
    assert.equal(changes.length,2);assert.match(JSON.stringify(changes),/RA/);assert.doesNotMatch(JSON.stringify(changes),/hidden-/);
});
test('picker starts inside the active selector, filters and orders real names and only writes on confirmation',async()=>{
    const t=setup('johnny-home.js'),v=t.view,writes=[];
    const proxies={'Route':{type:'Selector',now:'Line',all:['Line','DIRECT']},Line:{type:'Selector',now:'🇯🇵 A',all:['🇯🇵 A','Other','Fast / 2']},'🇯🇵 A':{history:[{delay:48}]},Other:{history:[]},'Fast / 2':{history:[{delay:26}]}};
    t.meowx.api=async(m,p,b)=>m==='PUT'?(writes.push([p,b.name]),{}):p==='/configs'?{mode:'rule'}:{proxies};
    await v.render(await v.load());v.chooser('node');
    const cards=()=>t.nodes.findLast(n=>n.class==='jw-picks').children;
    assert.deepEqual(cards().map(n=>n.title),['A','Other','Fast / 2']);assert(t.button('确认切换').disabled);
    assert(t.nodes.some(n=>n.textContent==='未测'));
    t.nodes.findLast(n=>n['aria-label']==='节点排序').change({target:{value:'delay'}});
    assert.deepEqual(cards().map(n=>n.title),['Fast / 2','A','Other']);
    t.nodes.findLast(n=>n['aria-label']==='搜索节点').input({target:{value:'fast'}});
    assert.equal(cards().length,1);cards()[0].click();assert.equal(writes.length,0);
    await t.button('确认切换').click();assert.deepEqual(writes,[['/proxies/Line','Fast / 2']]);
});
test('picker preserves original names, limits global mode and rejects a stale selection',async()=>{
    const t=setup('johnny-home.js'),v=t.view,choices=['DIRECT','🇯🇵 Test 01','🇳🇬 Lagos'];let current='DIRECT',writes=0;
    t.meowx.api=async(method,path)=>{
        if(method==='PUT'){writes++;return {};}
        if(path==='/configs')return {mode:'global'};
        return {proxies:{GLOBAL:{type:'Selector',now:current,all:choices},Extra:{type:'Selector',all:['DIRECT']}}};
    };
    await v.render(await v.load());v.chooser('node');
    assert.equal(t.nodes.findLast(n=>n.class==='jw-pick-nav').children.length,1);
    const cards=t.nodes.findLast(n=>n.class==='jw-picks').children;
    assert.equal(cards[1].children[0].src,'johnny/home/icons/flag-jp.svg');
    assert.equal(cards[1].children[1].children[0].textContent,'Test 01');
    assert.equal(cards[2].children[0].children[0].textContent,choices[2]);
    cards[1].click();current=choices[2];await t.button('确认切换').click();
    assert.equal(writes,0);assert.match(t.notifications.at(-1),/策略组已变化/);
});
