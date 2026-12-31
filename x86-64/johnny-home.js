'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require poll';
'require tools.meowx as meowx';
'require johnny.model as model';

const getStatus = rpc.declare({object:'luci.johnny',method:'status',expect:{'':{}}});
const getAccount = rpc.declare({object:'luci.meowx',method:'panel_status',expect:{'':{}}});
const action = rpc.declare({object:'luci.johnny',method:'meow_action',params:['action'],expect:{'':{}}});
const siteCheck=rpc.declare({object:'luci.johnny',method:'site_check',params:['route','force'],expect:{'':{}}});
const exitInfo=rpc.declare({object:'luci.johnny',method:'exit_info',params:['route','force'],expect:{'':{}}});
const sites=[
    ['Google','www.google.com','google-color','未提交搜索请求。'],
    ['ChatGPT','chatgpt.com','openai','未验证登录或对话。'],
    ['YouTube','www.youtube.com','youtube','未验证播放或 Premium 权益。'],
    ['GitHub','github.com','github','未验证仓库克隆或下载。'],
    ['Gemini','gemini.google.com','gemini-color','未验证模型权限。'],
    ['Telegram','telegram.org','telegram','未验证客户端消息收发。']
];
const outcomes={ok:'可达',empty:'未测',busy:'检测中',challenge:'需验证',restricted:'受限',redirect:'跳转',timeout:'超时',
    proxy:'代理异常',tls:'TLS 异常',unknown:'待确认',error:'请求失败',http:'响应异常'};
const continents={AF:'africa',AS:'asia',EU:'europe',NA:'northamerica',SA:'southamerica',OC:'oceania',AN:'antarctica'};
function scene(exit) {
    const key=String(exit?.country||'').toLowerCase();
    return 'kr hk jp sg tw ph us de gb fr ca au cn mo my th vn id in nz nl ru tr it ch ae br ar'.split(' ').includes(key)?
        key:Object.hasOwn(continents,exit?.continent)?continents[exit.continent]:'world';
}
// Format the label only. MeowX uses the full string as its proxy key.
function nodeLabel(name) {
    const emoji=/^([\u{1f1e6}-\u{1f1ff}]{2})\ufe0f?\s*/u.exec(name);
    const rest=name.slice(emoji?.[0].length||0);
    const prefix=/^([A-Z]{2})[\s|·:_-]+/.exec(rest);
    const country=emoji?Array.from(emoji[1],c=>String.fromCharCode(c.codePointAt(0)-0x1f1e6+65)).join(''):prefix?.[1];
    const art=scene({country});
    const text=prefix&&prefix[1]===country?rest.slice(prefix[0].length):rest;
    if(art.length!==2||!text)return {text:name,flag:[]};
    return {text,flag:[E('img',{class:'jw-flag',alt:regionName({country}),src:L.resource('johnny/home/icons/flag-'+art+'.svg')})]};
}
function regionName(exit) {
    const code=exit?.country;
    if(/^[A-Z]{2}$/.test(code)&&code!=='ZZ'){
        const label={HK:'香港',MO:'澳门',TW:'台湾'}[code]||
            (Intl.DisplayNames&&new Intl.DisplayNames('zh-CN',{type:'region',fallback:'none'}).of(code));
        if(label)return label;
    }
    return {AF:'非洲',AS:'亚洲',EU:'欧洲',NA:'北美洲',SA:'南美洲',OC:'大洋洲',AN:'南极洲'}[exit?.continent]||'全球';
}
function bytes(n) {
    if (n == null || !Number.isFinite(+n)) return '—';
    const units=['B','KB','MB','GB','TB']; let i=0;
    while(n>=1024 && i<4){n/=1024;i++;}
    return Number(n).toFixed(i ? 1 : 0)+' '+units[i];
}
function link(label, ...path) {return E('a',{class:'cbi-button',href:L.url(...path)},label);}
function row(label,value) {return E('div',{class:'jw-row'},[E('span',{},label),E('strong',{},value == null ? '—' : String(value))]);}
function serviceRow(label,value,details) {
    return E('button',{type:'button',class:'jw-row jw-service-detail','aria-haspopup':'dialog','aria-label':'查看'+label+'详情',
        click:()=>ui.showModal(label+'详情',[E('div',{class:'jw-page'},[
            row(label,value),...details, E('div',{class:'jw-between'},[link('MeowX 设置','admin','services','meowx'),
                E('button',{type:'button',class:'cbi-button',click:()=>ui.hideModal()},'关闭')])])])},
        [E('span',{},label),E('strong',{},value??'—')]);
}
function badge(text,ok) {return E('span',{class:'jw-badge '+(ok?'jw-good':'jw-muted')},text);}
function icon(name){
    const paths={
        pin:'<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0Z"/><circle cx="12" cy="10" r="2.5"/>',
        eye:'<path d="M2 12Q12 -3 22 12Q12 27 2 12Z"/><circle cx="12" cy="12" r="3"/>',
        hide:'<path d="M3 3l18 18M9 5q7-2 13 7l-3 4M6 7l-4 5q6 9 14 6"/>',
        cpu:'<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M8 2v3m8-3v3M8 19v3m8-3v3M2 8h3m-3 8h3m14-8h3m-3 8h3"/>',
        memory:'<rect x="2" y="5" width="20" height="13" rx="2"/><path d="M6 9v5m4-5v5m4-5v5m4-5v5M6 18v3m4-3v3m4-3v3m4-3v3"/>',
        disk:'<path d="m5 3-3 14v4h20v-4L19 3zM2 17h20M6 9h12"/><circle cx="17" cy="19" r=".6"/>',
        clock:'<circle cx="12" cy="12" r="10"/><path d="M12 5v7l5 3"/>',
        router:'<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M6 13V7m12 6V7M8 4q4-4 8 0M10 7q2-2 4 0M7 17h1m3 0h1"/>'};
    return E('img',{class:'jw-ui-icon',alt:'',src:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#1685ee" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>')});
}
function statTitle(name,label){return E('span',{class:'jw-stat-title'},[E('span',{class:'jw-stat-icon'},[icon(name)]),E('span',{},label)]);}
function refreshIcon(){
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
    svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
    path.setAttribute('d','M20 7v5h-5M20 12a8 8 0 1 0-2.3 5.7');
    svg.appendChild(path);return svg;
}
function shortcut(label,description,symbol,...path){return link(E('span',{class:'jw-shortcut-content'},[icon(symbol),E('span',{},[E('strong',{},label),E('small',{},description)])]),...path);}
function card(title,children,logo,extra) {return E('section',{class:'jw-card'+(logo?' jw-service':'')},[
    E('div',{class:'jw-card-title'},[...(logo?[E('img',{src:L.resource(logo),alt:'',class:'jw-logo'})]:[]),E('h3',{},title),...(extra?[extra]:[])]),...children]);}
function graph(samples) {
    const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 600 150');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
    svg.setAttribute('class','jw-graph');
    if(samples.length<2)return svg;
    const keys=['rx','tx'];
    const peak=Math.max(1,...samples.flatMap(s=>keys.map(k=>Number(s[k])||0)))*1.15;
    keys.forEach(key=>{
        const points=samples.map(s=>[(600-(samples.at(-1).time-s.time)*10).toFixed(1),(145-(Number(s[key])||0)/peak*135).toFixed(1)]);
        const d='M'+points.map(p=>p.join(',')).join(' L');
        const fill=document.createElementNS(ns,'path'),line=document.createElementNS(ns,'path');
        fill.setAttribute('d',d+' L600,150 L'+points[0][0]+',150 Z');fill.setAttribute('fill',key==='tx'?'#12aa9912':'#3069f721');
        line.setAttribute('d',d);line.setAttribute('fill','none');line.setAttribute('stroke',key==='tx'?'var(--jw-tx)':'var(--jw-rx)');line.setAttribute('stroke-width','2.5');line.setAttribute('vector-effect','non-scaling-stroke');
        svg.appendChild(fill);svg.appendChild(line);
    });return svg;
}

return view.extend({
    async loadServices() {
        const calls=[()=>meowx.api('GET','/proxies'),()=>meowx.api('GET','/configs'),()=>meowx.mesh('status'),
            ()=>meowx.po0Status(),()=>meowx.ggyStatus(),()=>meowx.akileStatus()];
        const results=await Promise.all(calls.map(async call=>{try{return await call();}catch(e){return null;}}));
        const [groups,cfg,mesh,...lists]=results;
        this.proxiesUnavailable=!groups?.proxies||typeof groups.proxies!=='object'||Array.isArray(groups.proxies);
        const proxies=this.proxiesUnavailable?{}:groups.proxies;
        this.mode=cfg?.mode||this.data?.meowx?.mode;
        this.proxies=proxies;
        const order=new Set([...(proxies.GLOBAL?.all||[]),...Object.keys(proxies)]);
        this.groups=[...order].filter(k=>proxies[k]?.type==='Selector'&&Array.isArray(proxies[k].all));
        this.group=this.mode==='global'?'GLOBAL':this.groups.find(k=>k!=='GLOBAL');
        this.path=[];
        for(let name=this.group;name&&this.path.length<14;name=proxies[name]?.now)this.path.push(name);
        this.mesh=!mesh?'状态未知':mesh.backend==='Running'?'已连接':mesh.applying?'应用中':mesh.settings?.enabled?'未连接':'未启用';
        this.meshEnabled=mesh?.settings?.enabled==null?'状态未知':mesh.settings.enabled?'已启用':'未启用';
        let total=0,ok=0;
        this.whiteDetails=lists.map(x=>{
            if(!x?.success)return '状态未知';
            if(!x.enabled)return '未启用';
            const entries=[...x.custom||[],...x.panel||[],...x.tokens||[],...x.nodes||[]];
            const count=entries.filter(e=>e.result?.kind==='success'||e.result?.ok===true).length;
            total+=entries.length;ok+=count;
            return entries.length?count+' / '+entries.length+' 成功':'暂无记录';
        });
        this.white=lists.some(x=>!x?.success)?'状态未知':!lists.some(x=>x.enabled)?'未启用':!total?'暂无记录':ok+' / '+total+' 成功';
    },
    async choose(kind,value,group,expected) {
        if(!L.hasViewPermission()||this.busy||!this.data?.meowx?.running)return;
        ui.hideModal();
        await this.perform(async()=>{
            if((await uci.changes()).meowx?.length||(await getStatus()).meowx?.pending)
                throw new Error('请先处理 MeowX 未保存设置');
            if(kind==='node'&&expected!==undefined){
                const live=(await meowx.api('GET','/proxies'))?.proxies?.[group];
                if(live?.type!=='Selector'||live.now!==expected||!live.all?.includes(value))
                    throw new Error('策略组已变化，请重新选择节点');
            }
            const r=kind==='mode'?await meowx.setMode(value):
                await meowx.api('PUT','/proxies/'+encodeURIComponent(group),{name:value});
            if(r?.message||r?.error||r?.success===false)throw new Error(r.message||r.error||'切换失败');
            this.resetExit(true);
            await this.loadServices();
        });
    },
    chooser(kind) {
        if(kind==='mode'){
            const modes={rule:'规则模式',global:'全局模式',direct:'直连模式'};
            const select=E('select',{'aria-label':'代理模式'},Object.keys(modes).map(value=>
                E('option',{value,selected:value===this.mode||null},modes[value])));
            ui.showModal('切换模式',[E('label',{class:'cbi-value'},['模式 ',select]),E('div',{class:'right'},[
                E('button',{type:'button',class:'cbi-button',click:()=>ui.hideModal()},'关闭'),
                E('button',{type:'button',class:'cbi-button cbi-button-action',click:()=>this.choose('mode',select.value)},'切换')])]);
            return;
        }
        const groups=this.groups.filter(g=>this.mode==='global'?g==='GLOBAL':g!=='GLOBAL');
        if(!groups.length)return;
        const proxies=this.proxies,active=this.path.filter(g=>groups.includes(g)).at(-1);
        let group=active||groups[0],pick=proxies[group].now,query='',order='default';
        const nav=E('div',{class:'jw-pick-nav'}),cards=E('div',{class:'jw-picks'}),banner=E('div',{class:'jw-pick-banner'});
        const title=E('strong',{}),summary=E('span',{'aria-live':'polite'});
        const delay=name=>proxies[name]?.history?.at(-1)?.delay;
        const latency=name=>{
            const ms=delay(name);
            return E('small',{class:ms>120?'jw-high':ms>0?'jw-low':''},ms>0?ms+' ms':proxies[name]?.all?'策略组':'未测');
        };
        const dismiss=e=>{
            if(!overlay.contains(cards))overlay.removeEventListener('click',dismiss);
            else if(e.target===overlay)cancel();
        };
        const cancel=()=>{overlay?.removeEventListener('click',dismiss);ui.hideModal();};
        const confirm=E('button',{type:'button',class:'cbi-button cbi-button-action',click:()=>{
            if(confirm.disabled)return;
            overlay?.removeEventListener('click',dismiss);
            return this.choose('node',pick,group,proxies[group].now);
        }},'确认切换');
        const search=E('input',{type:'search',placeholder:'搜索节点','aria-label':'搜索节点',input:e=>{query=e.target.value.trim().toLowerCase();draw();}});
        const sort=E('select',{'aria-label':'节点排序',change:e=>{order=e.target.value;draw();}},[
            E('option',{value:'default'},'默认排序'),E('option',{value:'delay'},'延迟最低'),E('option',{value:'name'},'名称排序')]);
        const mobile=E('select',{'aria-label':'选择策略组',change:e=>selectGroup(e.target.value)},groups.map(g=>E('option',{value:g},g)));
        function draw(){
            const proxy=proxies[group], names=proxy.all.filter(name=>name.toLowerCase().includes(query));
            if(order==='delay')names.sort((a,b)=>(delay(a)>0?delay(a):Infinity)-(delay(b)>0?delay(b):Infinity));
            if(order==='name')names.sort((a,b)=>a.localeCompare(b,'zh-CN',{numeric:true}));
            title.textContent=group+' · '+names.length;title.title=group;
            const sync=()=>{
                const label=nodeLabel(pick||'未选择');
                summary.replaceChildren(pick===proxy.now?'使用中　':'待切换至　',...label.flag,label.text);summary.title=label.text;
                confirm.disabled=!pick||pick===proxy.now||!names.includes(pick)||!L.hasViewPermission();
            };
            if(!names.includes(pick))pick=proxy.now;
            const buttons=names.map(name=>{
                const label=nodeLabel(name);
                const btn=E('button',{type:'button',title:label.text,'aria-pressed':String(name===pick),click:()=>{
                    for(const item of buttons)item.setAttribute('aria-pressed',String(item===btn));
                    pick=name;sync();
                }},[...label.flag,E('span',{},[E('strong',{},label.text),latency(name)]),...(name===proxy.now?[E('small',{class:'jw-current'},'当前')]:[])]);
                return btn;
            });
            cards.replaceChildren(...(buttons.length?buttons:[E('p',{class:'jw-subtle'},'没有匹配的节点')]));
            cards.scrollTop=0;sync();
        }
        function selectGroup(g){
            group=g;pick=proxies[g].now;query='';search.value='';mobile.value=g;
            nav.replaceChildren(...groups.map(key=>{
                const label=nodeLabel(proxies[key].now||'—');
                return E('button',{type:'button',title:key+' · '+label.text,'aria-pressed':String(key===g),click:()=>selectGroup(key)},
                    [E('strong',{},key),E('small',{},[...label.flag,label.text])]);
            }));
            const label=nodeLabel(pick||'未选择');
            banner.replaceChildren(E('small',{},'本组当前'),E('div',{},[...label.flag,E('strong',{title:label.text},label.text),latency(pick)]));
            draw();
        }
        selectGroup(group);
        const overlay=ui.showModal('策略组选择',[E('div',{class:'jw-page jw-picker'},[
            E('button',{class:'jw-picker-close',type:'button','aria-label':'关闭策略组选择',click:cancel},'×'),
            E('div',{class:'jw-picker-grid'},[nav,E('div',{class:'jw-pick-body'},[mobile,banner,E('div',{class:'jw-pick-tools'},[title,search,sort]),cards])]),
            E('div',{class:'jw-pick-foot right'},[summary,E('button',{type:'button',class:'cbi-button',click:cancel},'取消'),confirm])])])?.parentElement;
        overlay?.addEventListener('click',dismiss);
    },
    resetExit(force=false){
        this.forceExit=force;this.exitRoute=null;this.exitRequest=null;
        this.exit=null;this.masked=true;this.exitError=false;this.exitDue=0;
    },
    routePending(){
        const mx=this.data?.meowx;
        return mx?.running&&mx.available&&this.proxiesUnavailable&&(this.mode||mx.mode)!=='direct';
    },
    syncExit(force=false){
        const mx=this.data?.meowx;
        // Discard late replies but keep the last confirmed route and its expiry.
        if(this.routePending()){this.exitRequest=null;return;}
        const route=mx?.running&&mx.operation?.state!=='running'&&L.hasViewPermission()?
            JSON.stringify([mx.pid,uci.get('meowx','config','profile'),this.mode||mx.mode,this.mode==='direct'?[]:this.path]):null;
        if(this.exitRoute!==route){
            this.resetExit(this.forceExit);this.exitRoute=route;
        }
        if(!route||this.busy||this.exitRequest||document.hidden||this.content.isConnected===false)return;
        if(!force&&(!this.autoExit||!mx.available||Date.now()<this.exitDue))return;
        const request=this.exitRequest={};
        this.exitError=false;
        if(force)this.draw();
        return this.queryExit(request,route,force||!!this.forceExit);
    },
    async queryExit(request,route,force){
        this.forceExit=false;
        try {
            for(let i=0;i<10;i++){
                if(request!==this.exitRequest||document.hidden||this.content.isConnected===false)return;
                const data=await exitInfo(route,force&&i===0);
                if(request!==this.exitRequest)return;
                if(data?.ip){
                    this.exit=data;
                    this.exitTime=Date.now()-Math.max(0,data.age||0)*1000;
                    this.exitDue=data.busy?0:this.exitTime+300000;
                }
                if(data?.error||(!data?.busy&&!data?.ip))throw new Error();
                if(!data.busy)return;
                if(data.ip&&i===0)this.draw();
                await new Promise(resolve=>setTimeout(resolve,900));
            }
            throw new Error();
        } catch(e) {
            if(request===this.exitRequest){this.exitError=true;this.exitDue=Date.now()+60000;}
        } finally {
            if(request===this.exitRequest){this.exitRequest=null;this.draw();}
        }
    },
    exitLine(exit,disabled){
        const busy=!!this.exitRequest, minutes=Math.floor((Date.now()-this.exitTime)/60000);
        const status=busy?'检测中…':this.exitError?(exit?'检测失败 · 已过期':'出口检测失败'):
            !exit?'出口未检测':minutes>0?minutes+' 分钟前更新':'刚刚更新';
        const parts=[];
        if(exit){
            const ip=exit.ip, label=this.masked?'显示出口 IP':'隐藏出口 IP';
            const masked=ip.includes(':')?'••••:…:'+ip.split(':').pop():'•••.•••.•••.'+ip.split('.').pop();
            parts.push(E('button',{type:'button',class:'jw-address',title:label,'aria-label':label,
                click:()=>{this.masked=!this.masked;this.draw();}},[icon('pin'),E('span',{},regionName(exit)+' · '+(this.masked?masked:ip)),icon(this.masked?'eye':'hide')]));
        }
        parts.push(E('button',{type:'button',class:'jw-exit-button'+(busy?' jw-refreshing':''),disabled:disabled||busy||null,
            title:'通过 MeowX 查询 ipwho.is，仅代表本次请求的出口','aria-label':'刷新出口','aria-busy':String(busy),
            click:()=>this.syncExit(true)},[refreshIcon()]),E('small',{role:'status'},status));
        return E('div',{class:'jw-exit'},parts);
    },
    siteRoute(){
        const mx=this.data?.meowx;
        if(!mx?.running||mx.operation?.state==='running'||this.routePending())return '';
        // A compact cache key, without sending subscription or node names to the status endpoint.
        const route=JSON.stringify([mx.pid,uci.get('meowx','config','profile'),this.mode||mx.mode,this.mode==='direct'?[]:this.path]);
        let key=2166136261;
        for(let i=0;i<route.length;i++)key=Math.imul(key^route.charCodeAt(i),16777619);
        return (key>>>0).toString(16).padStart(8,'0');
    },
    currentSites(){
        const report=this.data?.sites||{},route=this.siteRoute(),age=this.data?.time-report.time;
        const changed=!route||(report.route && report.route!==route);
        if(changed||age>=3600||age<0)return {busy:!!route&&report.busy,time:0,previous:report.time};
        return report;
    },
    syncSites(){
        const mx=this.data?.meowx,route=this.siteRoute(),report=this.currentSites();
        if(report.time&&!report.busy){this.siteFailed=false;this.siteRetry=0;}
        if(!route||!this.autoSites||!mx.available||mx.pending||this.busy||this.siteRequest||report.busy||report.time||
            document.hidden||this.content.isConnected===false||!L.hasViewPermission())return;
        if(route===this.siteAttempt&&Date.now()<this.siteRetry&&this.siteStamp===this.data.sites?.time)return;
        this.siteStamp=this.data.sites?.time;
        this.siteAttempt=route;this.siteRetry=Date.now()+60000;
        this.siteRequest=this.checkSites(false).catch(()=>{this.siteFailed=true;}).finally(()=>{this.siteRequest=null;});
    },
    async checkSites(force=true){
        const route=this.siteRoute();this.siteFailed=false;
        const r=await siteCheck(route,force);
        if(r?.accepted&&!r.cached&&route===this.siteRoute()&&this.data){this.data.sites={busy:true,time:0};this.draw();}
        if(!r?.accepted)throw new Error(r?.error||'无法启动站点检测');
    },
    siteCard(report,disabled) {
        const pending=report.busy, stamp=report.time?new Date(report.time*1000).toLocaleString():'尚未检测';
        const info=pending?'检测中…':!this.data?.meowx?.running?'服务未运行':this.siteFailed?'检测失败':report.previous?'结果已过期':report.time?
            '上次 '+new Date(report.time*1000).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit',hour12:false}):stamp;
        const buttons=sites.map(([label,host,logo,scope])=>{
            const r=report.results?.[host], state=pending?'busy':r?.state||'empty';
            const text=outcomes[state]||'待确认';
            return E('button',{type:'button',class:'jw-site',click:()=>ui.showModal(label+' · 站点检测',[
                row('公开首页',host),row('上次检测',stamp),row('结果',text),
                row('响应状态',!pending&&r?.http?'HTTP '+r.http:'—'),row('首字节耗时',state==='ok'?r.ms+' ms':'—'),
                E('p',{},'由路由器通过 MeowX 按实际规则访问，分流可能使用不同节点。'+scope),
                E('div',{class:'right'},[E('button',{class:'cbi-button',type:'button',click:()=>ui.hideModal()},'关闭')])])},[
                E('img',{alt:'',src:L.resource('johnny/home/icons/'+logo+'.svg'),class:'jw-logo-'+logo}),
                E('span',{},[E('strong',{},label),E('small',{},[E('span',{class:'jw-outcome jw-outcome-'+state},text),
                    ...(state==='ok'?[E('span',{},r.ms+' ms')]:[])])])]);
        });
        const check=this.button(pending?'检测中…':report.time?'重新检测':'立即检测',()=>this.checkSites(),disabled||pending);
        return E('section',{class:'jw-card jw-sites'},[
            E('div',{},[E('h3',{},'站点检测'),E('small',{title:stamp},info)]),
            E('div',{class:'jw-site-list'},buttons),check]);
    },
    load: async function() {
        const results=await Promise.allSettled([getStatus(),uci.load('meowx'),getAccount()]);
        if(L.hasViewPermission())await this.loadServices();
        return {status:results[0].status==='fulfilled'?results[0].value:null,
            account:results[2].status==='fulfilled'?results[2].value:null};
    },
    button: function(label,handler,disabled) {
        return E('button',{type:'button',class:'cbi-button',disabled:disabled||null,click:()=>{if(!disabled)return this.perform(handler);}},label);
    },
    perform:async function(handler){
        if(this.busy)return;
        this.menuOpen=false;this.busy=true;this.draw();
        try {await handler();} catch(e) {ui.addNotification(null,E('p',{},e.message || String(e)),'error');}
        finally {this.busy=false;await this.refresh();}
    },
    reloadSubscriptions:async function(){
        this.subscriptionSnapshot ||= {current:uci.get('meowx','config','profile')||'',subscriptions:uci.sections('meowx','subscription')};
        uci.unload('meowx');await uci.load('meowx');
        this.subscriptionSnapshot=null;
    },
    updateSubscription:async function(section){
        this.subscriptionUpdating=section;this.subscriptionResult=null;this.draw();
        try {
            const pending=await uci.changes(),status=await getStatus();
            if(!status.meowx)throw new Error('MeowX 状态暂不可用，请稍后重试');
            if(pending.meowx?.length || status.meowx?.pending)
                throw new Error('请先应用或撤销 MeowX 未保存设置（包括其他登录页面）');
            if(status.meowx?.operation?.state==='running')throw new Error('MeowX 正在处理服务操作，请稍候');
            if(status.meowx.subscription!=null && status.meowx.subscription!==section){
                await this.reloadSubscriptions();throw new Error('当前订阅已变化，请核对后重新更新');
            }
            const result=await meowx.refreshSubscription(section);
            const text=result?.busy?'订阅正在更新，请稍后重试':!result?.success?'更新失败，已保留上次订阅和用量':
                result.applied===false?'订阅已下载，但应用失败；服务继续使用原配置':
                result.applied?'订阅已更新 · 已应用':'订阅已更新，当前未应用';
            this.subscriptionResult={section,text,good:!!result?.success&&result.applied!==false};
            if(result?.applied){this.resetExit(true);await this.loadServices();}
            await this.reloadSubscriptions();
        } catch(e) {
            this.subscriptionResult={section,text:'更新结果未确认，请检查连接后重试',good:false};
            throw e;
        } finally {this.subscriptionUpdating=null;}
    },
    serviceAction: function(verb) {
        const execute=async()=>{
            const pending=await uci.changes();
            if(pending.meowx?.length) throw new Error('请先应用或撤销 MeowX 未保存设置');
            const result=await action(verb);
            if(!result.accepted) throw new Error(result.error || '服务操作未成功');
            this.resetExit(true);
            this.notice='操作已提交，正在读取服务状态…';
        };
        if(verb==='stop' || verb==='restart') {
            const label=verb==='stop'?'关闭':'重启';
            ui.showModal('确认'+label+' MeowX',[E('p',{},'代理连接会暂时中断。'),
                E('div',{class:'jw-actions'},[this.button('取消',async()=>ui.hideModal(),false),
                    this.button('确认'+label,async()=>{ui.hideModal();await execute();},!L.hasViewPermission())])]);
            return;
        }
        return execute();
    },
    refresh: async function() {
        try {
            const next=await getStatus();
            this.previous=this.data; this.data=next;
            if(L.hasViewPermission()&&(!this.previous||next.meowx?.running!==this.previous.meowx?.running||
                next.meowx?.pid!==this.previous.meowx?.pid||next.meowx?.available!==this.previous.meowx?.available||
                next.meowx?.subscription!==this.previous.meowx?.subscription||
                next.meowx?.mode!==this.previous.meowx?.mode||++this.serviceTick>=6)) {
                this.serviceTick=0;
                if(!this.busy&&next.meowx&&!next.meowx.pending){
                    try {await this.reloadSubscriptions();} catch(e) {this.notice='订阅信息刷新失败，已保留上次用量';}
                }
                await this.loadServices();
            }
            const operation=next.meowx?.operation;
            if(!next.meowx?.running||next.meowx.pid!==this.previous?.meowx?.pid){this.proxyHistory=[];this.proxyTime=null;}
            if(operation?.state!==this.previous?.meowx?.operation?.state)this.noticeUntil=Date.now()+8000;
            if(operation?.state==='running')this.notice='MeowX 正在处理，请稍候…';
            else if(operation)this.notice=Date.now()<this.noticeUntil?
                (operation.state==='done'?'MeowX 操作已完成':'MeowX 操作失败，请查看服务日志'):'';
            this.failure=null;
        } catch(e) {this.data=null;this.failure='状态读取失败，请检查连接后重试';}
        this.syncExit();this.syncSites();this.draw();
    },
    draw: function() {
        const data=this.data||{}, system=data.system||{}, mx=data.meowx||{};
        const readonly=!L.hasViewPermission() || !this.data || this.busy || mx.operation?.state==='running';
        const current=this.subscriptionSnapshot?.current ?? (uci.get('meowx','config','profile')||'');
        const subscriptions=this.subscriptionSnapshot?.subscriptions ?? uci.sections('meowx','subscription');
        const subscription=subscriptions.find(s=>'subscription:'+s['.name']===current);
        const quota=model.quota(subscription||{}), account=this.account;
        const mxRate=model.rates(mx.running && this.previous && mx.pid===this.previous.meowx?.pid && {...this.previous.meowx,time:this.previous.time},
            {...mx,time:data.time});
        const profileName=subscription?meowx.subscriptionName(subscription):(current?'本地配置':'尚未选择订阅');
        const profile=E('select',{'aria-label':'当前订阅',title:profileName,disabled:readonly||mx.pending||null,change:ev=>{
            if(readonly)return;
            const value=ev.target.value;
            return this.perform(async()=>{
                if((await uci.changes()).meowx?.length||mx.pending||(await getStatus()).meowx?.pending)
                    throw new Error('请先处理 MeowX 未保存设置');
                const result=await meowx.switchProfile(value);
                if(!result?.success)throw new Error(result?.error||'切换订阅失败');
                this.resetExit(true);await this.reloadSubscriptions();await this.loadServices();
            });
        }},[E('option',{value:current},profileName),
            ...subscriptions.filter(s=>s!==subscription).map(s=>E('option',{value:'subscription:'+s['.name']},meowx.subscriptionName(s)))]);
        const accountNodes=account?.logged_in ? [E('span',{title:account.username||'订阅账户'},account.username||'订阅账户')] :
            [E('span',{},account?'尚未登录订阅账户':'账户状态暂不可用'),link('登录／订阅设置','admin','services','meowx')];
        const updating=!!this.subscriptionUpdating;
        const refresh=this.button([refreshIcon(),E('span',{},'更新订阅')],()=>this.updateSubscription(subscription['.name']),readonly||!subscription||mx.pending);
        refresh.className='cbi-button jw-refresh'+(updating?' jw-refreshing':'');
        refresh.setAttribute('aria-label','更新订阅与用量');refresh.setAttribute('title','更新订阅与用量');
        refresh.setAttribute('aria-busy',String(updating));
        const result=this.subscriptionResult?.section===subscription?.['.name']?this.subscriptionResult:null;
        const toggle=this.button(mx.running?'关闭':'开启',()=>this.serviceAction(mx.running?'stop':'start'),readonly);
        toggle.className='jw-toggle'+(mx.running?' jw-toggle-on':'');toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(!!mx.running));
        const direct=(this.mode||mx.mode)==='direct', group=this.proxies?.[this.group];
        const name=group?.now&&this.path.at(-1);
        const history=this.proxies?.[name]?.history;
        const delay=history?.[history.length-1]?.delay;
        const pending=this.routePending(),exit=mx.running&&!pending?this.exit:null;
        const art=scene(exit);
        const modeLabel={rule:'规则模式',global:'全局模式',direct:'直连模式'}[this.mode||mx.mode]||'模式未知';
        const label=nodeLabel(!data.meowx?'状态未知':!mx.running?'服务未运行':pending?'线路待确认':direct?'本地直连':name||'查看节点');
        const node=this.button(label.text,()=>this.chooser('node'),
            readonly||!mx.running||direct||!group||!this.groups.includes(this.group));
        node.className='jw-node';
        if(mx.running&&!direct&&name)node.setAttribute('title',label.text);
        const selector=(direct?'出站模式':this.group||'节点选择')+(mx.connections==null?'':' · '+mx.connections+' 个连接');
        const modeButton=this.button(modeLabel,()=>this.chooser('mode'),readonly||!mx.running||!this.mode);
        const menu=E('details',{class:'jw-more',open:this.menuOpen||null,toggle:e=>{if(e.target.isConnected)this.menuOpen=e.target.open;}},[
            E('summary',{'aria-label':'更多操作'},'•••'),E('div',{},[
                link('服务设置','admin','services','meowx'),link('运行日志','admin','status','logs'),
                E('button',{type:'button',class:'cbi-button jw-auto-exit',role:'switch','aria-label':'自动检测出口',
                    'aria-checked':String(this.autoExit),disabled:readonly||null,title:'本浏览器打开首页时通过 MeowX 查询 ipwho.is',click:()=>{
                        this.autoExit=!this.autoExit;
                        try {localStorage.setItem('johnny.autoExit',String(this.autoExit));} catch(e) {}
                        if(!this.autoExit){this.exitRequest=null;this.exitDue=0;}
                        this.syncExit();this.draw();
                    }},'自动检测出口'),
                E('button',{type:'button',class:'cbi-button jw-auto-exit',role:'switch','aria-label':'自动检测站点',
                    'aria-checked':String(this.autoSites),disabled:readonly||null,title:'首页可见时每小时通过 MeowX 检测六个公开首页',click:()=>{
                        this.autoSites=!this.autoSites;
                        try {localStorage.setItem('johnny.autoSites',String(this.autoSites));} catch(e) {}
                        this.syncSites();this.draw();
                    }},'站点检测 · 每小时'),
                this.button('重载',()=>this.serviceAction('reload'),readonly||!mx.running),
                this.button('重启',()=>this.serviceAction('restart'),readonly)])]);
        const meowCard=E('section',{class:'jw-card jw-service jw-hero',
            style:'--day:url("'+L.resource('johnny/home/art/'+art+'-day.avif')+'");--night:url("'+L.resource('johnny/home/art/'+art+'-night.avif')+'")'},[
            E('div',{class:'jw-brand'},[E('img',{class:'jw-logo',src:L.resource('view/meowx/logo-light.png'),alt:''}),
                E('h3',{},'MeowX'), badge(!data.meowx?'状态未知':mx.running?'运行中':'未运行',mx.running),toggle]),
            E('div',{class:'jw-route'},[
                E('small',{class:'jw-selector'},selector),
                E('div',{class:'jw-node-line'},[...label.flag,node]),
                ...(!direct&&mx.running?[E('span',{class:'jw-delay',title:'核心最近一次节点延迟记录'},delay>0?delay+' ms':'未测')]:[]),
                ...(mx.running?[this.exitLine(exit,readonly||pending)]:[])]),
            E('div',{class:'jw-actions jw-service-actions'},[
                this.button('打开面板',()=>meowx.openDashboard(),readonly||!mx.running),modeButton,menu])
        ]);
        const subscriptionCard=E('section',{class:'jw-card jw-subscription jw-plan'},[
            E('div',{class:'jw-between'},[E('h3',{},'订阅用量'),refresh]),
            E('div',{class:'jw-plan-body'},[
                E('div',{class:'jw-ring',style:'--used:'+(quota.percent||0)+'%'},[
                    E('strong',{},quota.percent==null?'—':quota.percent.toFixed(1)+'%'),E('small',{},'已使用')]),
                E('div',{class:'jw-subscription-picker'},[profile,
                    row('已用',bytes(quota.used)),row('剩余',bytes(quota.remaining)),
                    row('到期',quota.expires?new Date(quota.expires*1000).toLocaleDateString():'未知')])]),
            E('div',{class:'jw-plan-foot'},[
                E('small',{},quota.updated?'更新于 '+new Date(quota.updated*1000).toLocaleString():'等待用量更新'),
                E('small',{},quota.total==null?'暂无订阅用量信息':'总量 '+bytes(quota.total))]),
            E('div',{class:'jw-subscription-account'},accountNodes),
            E('div',{class:'jw-subtle jw-subscription-result'+(result?.good?' jw-subscription-ok':''),role:'status','aria-live':'polite'},
                updating?'正在更新订阅与用量…':result?.text||'')
        ]);
        let cpu=null;
        const a=this.previous?.system?.cpu,b=system.cpu;
        if(a&&b&&b.total>a.total&&b.idle>=a.idle) cpu=Math.max(0,Math.min(100,100*(1-(b.idle-a.idle)/(b.total-a.total))));
        const memory=system.memory||{}, free=memory.available??memory.free;
        const used=memory.total!=null&&free!=null?memory.total-free:null;
        const disk=String(system.storage||'').trim().split(/\s+/);
        const stat=(key,label,value)=>card(statTitle(key,label),[E('strong',{class:'jw-number'},value)]);
        const stats=E('div',{class:'jw-stats'},[
            stat('cpu','CPU',cpu==null?'—':cpu.toFixed(1)+'%'),
            stat('memory','内存',bytes(used)+' / '+bytes(memory.total)),
            stat('disk','存储',disk.length>4?bytes(+disk[2]*1024)+' / '+bytes(+disk[1]*1024):'—'),
            stat('clock','运行时间',system.uptime==null?'—':Math.floor(system.uptime/86400)+' 天 '+Math.floor(system.uptime%86400/3600)+' 小时')]);
        const iface=(data.interfaces||[]).find(x=>x.name===this.interface)|| (data.interfaces||[]).find(x=>x.physical);
        if(iface?.name!==this.interface){this.interface=iface?.name;this.history=[];this.historyTime=null;}
        const last=(this.previous?.interfaces||[]).find(x=>x.name===iface?.name);
        const rates=model.rates(last&&{...last,time:this.previous.time},iface&&{...iface,time:data.time});
        if(rates.rx!=null && data.time!==this.historyTime){this.history.push({...rates,time:data.time});this.historyTime=data.time;}
        if(mxRate.rx!=null&&data.time!==this.proxyTime){this.proxyHistory.push({...mxRate,time:data.time});this.proxyTime=data.time;}
        this.history=this.history.filter(s=>s.time>=data.time-60);
        this.proxyHistory=this.proxyHistory.filter(s=>s.time>=data.time-60);
        const source=this.port?rates:mxRate, samples=this.port?this.history:this.proxyHistory;
        const tab=(port,label)=>E('button',{type:'button','aria-pressed':String(!!this.port===port),click:()=>{this.port=port;this.draw();}},label);
        const traffic=E('section',{class:'jw-card jw-live'},[
            E('div',{class:'jw-between'},[E('h3',{},'实时流量'),E('div',{class:'jw-tabbar'},[
                ...(this.port?[E('select',{'aria-label':'流量网口',change:ev=>{this.interface=ev.target.value;this.history=[];this.historyTime=null;this.draw();}},
                    (data.interfaces||[]).filter(x=>x.physical).map(x=>E('option',{value:x.name,selected:x.name===this.interface||null},x.name)))]:[]),
                tab(false,'代理'),tab(true,'网口')])]),
            E('div',{class:'jw-rates jw-proxy-rates'},['rx','tx'].map((k,i)=>E('div',{},[
                row(i?this.port?'↑ 发送':'↑ 上传':this.port?'↓ 接收':'↓ 下载',source[k]==null?'—':bytes(source[k])+'/s')]))),
            E('div',{class:'jw-chart'},graph(samples)),
            E('div',{class:'jw-between jw-axis'},['60 秒前','45 秒','30 秒','15 秒','现在'].map(t=>E('small',{},t)))
        ]);
        const report=this.currentSites();
        const reachable=sites.some(([,host])=>report.results?.[host]?.state==='ok');
        const physical=(data.interfaces||[]).filter(i=>i.physical);
        const interfaces=E('section',{class:'jw-card jw-summary'},[
            E('div',{class:'jw-between'},[E('h3',{},'连接状态'),link('网络诊断','admin','network','diagnostics')]),
            serviceRow('喵窝',this.mesh,[row('组网设置',this.meshEnabled),E('p',{},'连接状态仅代表本机组网服务，未检测到其他设备的连通性。')]),
            serviceRow('白名单上报',this.white,['po0','GGY','Akile'].map((label,i)=>row(label,this.whiteDetails?.[i]))),
            E('details',{open:this.showInterfaces||null,toggle:e=>{if(e.target.isConnected)this.showInterfaces=e.target.open;}},[
                E('summary',{},'物理网口 · '+physical.filter(i=>i.state==='up').length+' / '+physical.length+' 已连接'),
                ...physical.map(x=>row(x.name,({up:'已连接',down:'未连接',unknown:'状态未报告',dormant:'等待连接',lowerlayerdown:'下层链路未连接'}[x.state]||'状态未知')))]),
            row('互联网（站点检测）',!mx.running?'服务未运行':report.busy?'检测中':!report.time?'待检测':reachable?'可访问':'未确认')]);
        this.updated.textContent=data.time?'上次刷新 '+new Date(data.time*1000).toLocaleTimeString():'';
        const focused=document.activeElement;
        const controls='button,summary,select,a';
        const focusIndex=focused&&this.content.contains(focused)?Array.from(this.content.querySelectorAll(controls)).indexOf(focused):-1;
        // Aurora scrolls the document on phones and may scroll #maincontent on desktop.
        const main=this.content.isConnected&&this.content.closest('#maincontent');
        const scroller=main?.scrollTop?main:document.scrollingElement;
        const top=this.content.isConnected&&scroller?.scrollTop;
        this.content.replaceChildren(
            ...(this.failure?[E('p',{class:'alert-message warning'},this.failure)]:[]),
            ...(this.notice?[E('p',{class:'jw-subtle'},this.notice)]:[]),
            E('div',{class:'jw-home-grid'},[meowCard,subscriptionCard,this.siteCard(report,readonly||!mx.running||pending),traffic,interfaces]),
            stats,
            E('div',{class:'jw-shortcuts'},[shortcut('接口管理','查看 WAN 与 LAN 状态','router','admin','network','network'),shortcut('网络设置','配置接口与防火墙','router','admin','johnny-network'),shortcut('日志查看','系统与服务日志','memory','admin','status','logs'),shortcut('备份与更新','固件备份与系统更新','disk','admin','system','flash')])
        );
        if(focusIndex>=0){
            const next=this.content.querySelectorAll(controls)[focusIndex];
            if(next?.tagName===focused.tagName&&next.className===focused.className&&next.getAttribute('aria-label')===focused.getAttribute('aria-label')&&
                (next.tagName==='SELECT'||next.textContent===focused.textContent)){
                const rect=next.getBoundingClientRect();
                if(rect.bottom>0&&rect.top<document.scrollingElement.clientHeight)next.focus({preventScroll:true});
            }
        }
        // Correct synchronous jumps only. Never chase a later swipe or momentum scroll.
        if(top>0&&scroller.scrollTop!==top)scroller.scrollTop=top;
    },
    render: function(initial) {
        this.serviceTick=0;this.data=initial.status;this.account=initial.account;this.history=[];this.proxyHistory=[];this.content=E('div');this.updated=E('small',{class:'jw-updated'});
        if(this.poller) poll.remove(this.poller);
        this.autoSites=true;this.autoExit=true;this.resetExit();
        try {this.autoSites=localStorage.getItem('johnny.autoSites')!=='false';} catch(e) {}
        try {this.autoExit=localStorage.getItem('johnny.autoExit')!=='false';} catch(e) {}
        this.poller=()=>{
            if(document.hidden||this.content.isConnected===false){
                this.serviceTick=6; // Recheck the active route on the first visible poll.
                return;
            }
            return this.refresh();
        };
        poll.add(this.poller,5);this.draw();
        setTimeout(()=>{this.syncSites();if(this.syncExit()||this.siteRequest)this.draw();},0);
        return E('div',{class:'jw-page jw-overview'},[E('link',{rel:'stylesheet',href:L.resource('johnny/johnny.css')+'?v='+encodeURIComponent(L.env?.resource_version||'development')}),
            E('div',{class:'jw-header'},[E('h2',{},'设备概览'),this.updated,link('网络向导','admin','johnny-network')]),this.content]);
    },
    handleSaveApply:null,handleSave:null,handleReset:null
});
