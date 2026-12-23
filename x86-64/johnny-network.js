'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require johnny.model as model';

const getStatus=rpc.declare({object:'luci.johnny',method:'status',expect:{'':{}}});
function list(value){return Array.isArray(value)?value:String(value||'').split(/\s+/).filter(Boolean);}
function field(label,input){return E('label',{class:'jw-field'},[E('span',{},label),input]);}
function row(label,value){return E('div',{class:'jw-row'},[E('span',{},label),E('strong',{},value||'—')]);}
function icon(name){
    const paths={globe:'<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18M5 6h14M5 18h14"/>',
        router:'<rect x="3" y="13" width="18" height="7" rx="2"/><path d="M6 13V7m12 6V7M8 4q4-4 8 0M10 7q2-2 4 0M7 17h1m3 0h1"/>',
        computer:'<rect x="4" y="3" width="16" height="13" rx="1"/><path d="M2 20h20M9 16v4m6-4v4"/>',
        shield:'<path d="M12 2 4 6v6c0 5 8 10 8 10s8-5 8-10V6zM8 12l3 3 5-6"/>'};
    return E('img',{alt:'',class:'jw-net-icon',src:'data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" color="#147eff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'+paths[name]+'</svg>')});
}
return view.extend({
    load:async function(){
        const values=await Promise.all([getStatus(),uci.load('network'),uci.load('dhcp'),uci.load('firewall'),uci.changes()]);
        return {status:values[0],changes:values[4]};
    },
    environment:function(data){
        const devices=uci.sections('network','device'),interfaces=uci.sections('network','interface');
        const bridge=devices.find(s=>s.name==='br-lan'),zones=uci.sections('firewall','zone');
        const lanZone=zones.find(s=>s.name==='lan'),wanZone=zones.find(s=>s.name==='wan');
        const ports=(data.status.interfaces||[]).filter(x=>x.physical).map(x=>x.name);
        const wan=uci.get('network','wan','device')||uci.get('network','wan','ifname');
        const lan=list(uci.get('network','lan','device')||uci.get('network','lan','ifname'));
        const forwarding=uci.sections('firewall','forwarding');
        const members=list(bridge?.ports);
        const legacy=data.status.dheth0_missing===true&&ports.length===1&&ports[0]==='eth0'&&
            members.length===2&&members.includes('eth0')&&members.includes('dheth0')&&
            uci.get('network','lan','device')==='br-lan'&&!wan&&uci.get('dhcp','lan','ignore')==='1'&&
            ['static','dhcp'].includes(uci.get('network','lan','proto'))&&
            interfaces.every(i=>['loopback','lan'].includes(i['.name']));
        const complex=devices.some(s=>s!==bridge&&s.type&&s.type!=='ethernet')
            || (bridge&&bridge.type!=='bridge')
            || (!legacy&&members.some(p=>!ports.includes(p)))
            || list(uci.get('network','lan','ipaddr')).length>1
            || list(lanZone?.network).some(n=>n!=='lan')
            || list(wanZone?.network).some(n=>!['wan','wan6'].includes(n))
            || (lanZone&&['input','output','forward'].some(key=>lanZone[key]!=='ACCEPT'))
            || (wanZone&&(wanZone.output!=='ACCEPT'||['input','forward'].some(key=>!['REJECT','DROP'].includes(wanZone[key]))))
            || zones.some(s=>s!==lanZone&&s!==wanZone&&list(s.network).some(n=>['lan','wan','wan6'].includes(n)))
            || zones.filter(s=>s.name==='lan').length>1 || zones.filter(s=>s.name==='wan').length>1
            || forwarding.some(s=>s.src==='lan'&&s.dest==='wan'&&s.enabled==='0')
            || lan.some(p=>p!=='br-lan'&&!ports.includes(p)) || (lan.includes('br-lan')&&!bridge)
            || (wan&&!ports.includes(wan))
            || (uci.get('network','wan6','proto')&&!['dhcpv6','none'].includes(uci.get('network','wan6','proto')))
            || uci.sections('network','bridge-vlan').length>0;
        return {ports,legacy,dhcp:uci.get('dhcp','lan'),bridge:bridge?.['.name'],interfaces:interfaces.map(s=>s['.name']),complex,
            pending:!!data.status.pending_network||Object.values(data.changes||{}).some(x=>x.length),
            lanZone:lanZone?.['.name'],wanZone:wanZone?.['.name'],
            lanWanForward:uci.sections('firewall','forwarding').some(s=>s.src==='lan'&&s.dest==='wan'&&s.enabled!=='0')};
    },
    networkSnapshot:function(){return JSON.stringify(['network','dhcp','firewall'].map(c=>uci.sections(c)));},
    makePlan:function(env){
        if(env.legacy&&(!this.single||this.values.role!=='bypass'))throw new Error('旧网桥仅支持修改旁路由地址和 DNS');
        const plan=model.networkPlan(this.values,env);
        // On an existing single-port bypass, edit only the LAN address and DNS.
        if(this.single){
            const lan=plan.updates.find(i=>i.config==='network'&&i.section==='lan');
            delete lan.values.ifname;delete lan.values.device;
            const old=uci.get('network','lan');
            if(!old||env.ports.length!==1||!env.ports.includes(this.values.lanPorts[0]))throw new Error('接入网口已变化，请重新打开向导');
            if(old.proto===lan.values.proto){
                if(old.proto==='dhcp')for(const key of ['ipaddr','netmask','gateway'])delete lan.values[key];
                else if(list(old.ipaddr)[0]===lan.values.ipaddr)delete lan.values.ipaddr;
            }
            if(old.proto===lan.values.proto&&JSON.stringify(list(old.dns))===JSON.stringify(this.values.dns)){
                delete lan.values.dns;delete lan.values.peerdns;
            }
            plan.updates=[lan];plan.deletes=[];
        }
        return plan;
    },
    planChanges:function(plan){
        const labels={proto:'地址获取方式',ipaddr:'IP 地址',netmask:'子网掩码',gateway:'网关',dns:'DNS 服务器',peerdns:'接收上游 DNS',
            device:'设备',ports:'网口',ignore:'忽略 DHCP 请求',ra:'IPv6 路由通告 RA',dhcpv6:'DHCPv6',ndp:'NDP',
            username:'拨号账号',password:'拨号密码',start:'地址池起点',limit:'地址数量',leasetime:'租期'};
        const changes=[];
        for(const item of plan.deletes)if(uci.get(item.config,item.section))changes.push({label:item.section.toUpperCase(),before:'已有接口',after:'删除接口'});
        for(const {config,section,values} of plan.updates){
            for(const [key,value] of Object.entries(values)){
                const old=uci.get(config,section,key);
                if(JSON.stringify(old??null)===JSON.stringify(value??null))continue;
                const secret=key==='password'||key==='username';
                const display=x=>{
                    if(x==null)return '—';
                    if(secret)return '••••••';
                    if(key==='proto')return ({dhcp:'自动获取',static:'固定地址',pppoe:'宽带拨号'})[x]||String(x);
                    if(['ignore','peerdns','masq','mtu_fix'].includes(key)&&['0','1'].includes(x))return x==='1'?'是':'否';
                    if(['ra','dhcpv6','ndp'].includes(key)&&x==='disabled')return '关闭';
                    return Array.isArray(x)?x.join('、'):String(x);
                };
                const label=(this.single?'':config+'.'+section+' · ')+(labels[key]||key);
                changes.push({label,before:display(old),after:secret&&value!=null?'已修改':display(value)});
            }
        }
        return changes;
    },
    applyPlan:async function(plan){
        const changes=await uci.changes();
        if(Object.values(changes||{}).some(x=>x.length))throw new Error('检测到新的未应用设置，请先处理后重新打开向导');
        const status=await getStatus();
        if(status.pending_network)throw new Error('检测到其他页面或后台的未应用设置，请先处理后重新打开向导');
        await Promise.all(['network','dhcp','firewall'].map(c=>{uci.unload(c);return uci.load(c);}));
        if(this.snapshot!==this.networkSnapshot())throw new Error('网络配置已变化，请重新打开向导确认');
        plan=this.makePlan(this.environment({status,changes:await uci.changes()}));
        const changesNow=this.planChanges(plan);
        if(this.delta&&JSON.stringify(plan)!==JSON.stringify(this.plan))throw new Error('待应用的配置已变化，请重新预览');
        if(!changesNow.length)return;
        for(const item of plan.deletes) if(uci.get(item.config,item.section))uci.remove(item.config,item.section);
        for(const item of plan.updates){
            if(!uci.get(item.config,item.section))uci.add(item.config,item.type,item.section);
            for(const [key,value] of Object.entries(item.values)){
                if(JSON.stringify(uci.get(item.config,item.section,key)??null)===JSON.stringify(value??null))continue;
                if(value==null)uci.unset(item.config,item.section,key);
                else uci.set(item.config,item.section,key,value);
            }
        }
        await uci.save();
        await ui.changes.init();
        return ui.changes.apply(true);
    },
    input:function(key,label,type='text'){
        const el=E('input',{type,value:this.values[key]||'','aria-label':label,autocomplete:type==='password'?'new-password':'off',
            input:ev=>{this.values[key]=ev.target.value;}});
        return el;
    },
    select:function(key,options){return E('select',{value:this.values[key],change:ev=>{
        this.values[key]=ev.target.value;
        if(key==='wanPort')this.values.lanPorts=this.values.lanPorts.filter(p=>p!==this.values.wanPort);
        this.draw();}},
        options.map(([value,label])=>E('option',{value,selected:value===this.values[key]||null},label)));},
    choices:function(key,options){return E('div',{class:'jw-choice-grid'},options.map(([value,label,description])=>E('label',{class:'jw-choice '+(this.values[key]===value?'jw-choice-selected':'')},[
        E('input',{type:'radio',name:key,value,checked:this.values[key]===value||null,change:()=>{
            if(key==='role'){
                if(value==='main')this.bypassPorts=[...this.values.lanPorts];
                else if(this.bypassPorts)this.values.lanPorts=this.bypassPorts;
            }
            this.values[key]=value;
            if(key==='role'&&value==='main')this.values.lanPorts=this.values.lanPorts.filter(p=>p!==this.values.wanPort);
            this.draw();}}),
        ...(key==='role'?[icon(value==='main'?'router':'globe')]:[]),
        E('span',{},[E('strong',{},label),E('small',{},description)])])));},
    button:function(label,handler,disabled){return E('button',{type:'button',class:'cbi-button',disabled:disabled||null,click:async()=>{
        if(disabled||this.busy)return;
        try{await handler();}catch(e){ui.addNotification(null,E('p',{},e.message||String(e)),'error');}
    }},label);},
    draw:function(){
        const v=this.values,main=v.role==='main',readonly=!L.hasViewPermission();let contents=[];
        const titles=['接入网口','地址与 DNS','确认应用'];
        const portInfo=E('div',{class:'jw-port-summary'},[icon('router'),E('span',{},(main?'WAN '+v.wanPort+' · LAN ':'接入网口 ')+v.lanPorts.join('、')),
            ...(this.step?[this.button('更改',()=>{this.step=0;this.draw();})]:[])]);
        if(this.single&&this.step){
            const lan=this.data.status.lan||{},port=this.data.status.interfaces.find(x=>x.name===v.lanPorts[0]);
            const station=(image,name,address)=>E('div',{class:'jw-station'},[icon(image),E('div',{},[E('strong',{},name),E('small',{},address)])]);
            contents.push(E('div',{class:'jw-topology'},[
                station('router','上级网关',uci.get('network','lan','gateway')||'自动获取'),
                E('div',{class:'jw-cable'},[E('span',{class:'jw-badge '+(port?.state==='up'?'jw-good':'jw-muted')},v.lanPorts[0]+(port?.state==='up'?' 已连接':' 未连接'))]),
                station('computer','JohnnyWrt',lan.addresses?.[0]?.address||'待获取'),
                E('div',{class:'jw-station'},[E('div',{},[E('strong',{},'本机 DHCP 已关闭'),E('small',{},'由主路由分配地址')])])]));
        }else contents.push(E('div',{class:'jw-net-title'},[icon(this.step===1?'globe':'router'),E('div',{},[E('h3',{},this.step?titles[this.step]:'路由模式'),E('p',{},this.step===2?'请检查下方列出的实际变更。':this.step===1?'设置 JohnnyWrt 的管理地址和 DNS 服务器。':'设置路由模式与物理网口，应用前可预览变更。')]),
            E('span',{class:'jw-role-badge'},main?'主路由':'旁路由')]),portInfo);
        if(this.step===0){
            contents.push(this.choices('role',[
                ['bypass','旁路由','接入已有主路由，默认关闭 DHCP 服务。'],['main','主路由',this.env.ports.length<2?'需独立 WAN 和 LAN 网口，当前仅检测到一个。':'作为上网网关，使用独立 WAN 和 LAN 网口。']]),E('hr'));
            if(main)contents.push(field('WAN 上网网口',this.select('wanPort',this.env.ports.map(p=>[p,p]))));
            contents.push(E('h4',{},main?'LAN 内网网口':'接入网口'),E('div',{class:'jw-port-options'},this.env.ports.map(p=>E('label',{class:'jw-port-option'},[
                E('input',{type:'checkbox',checked:v.lanPorts.includes(p)||null,disabled:main&&p===v.wanPort||!main&&this.env.ports.length===1||null,change:ev=>{
                    v.lanPorts=ev.target.checked?[...v.lanPorts.filter(x=>x!==p),p]:v.lanPorts.filter(x=>x!==p);
                    this.draw();
                }}),icon('router'),E('strong',{},p),E('small',{},this.data.status.interfaces.find(x=>x.name===p)?.state==='up'?'已连接':'未连接')]))));
            if(main&&this.env.ports.length<2)contents.push(E('p',{class:'alert-message warning'},'主路由需要独立 WAN 和 LAN 网口。单网口 VLAN 方案请使用高级设置。'));
            contents.push(E('p',{class:'jw-subtle'},'单网口 VLAN 和 IPv6 请使用原生网络设置。'));
        }else if(this.step===1){
            if(main||this.single)contents.push(E('h4',{},main?'WAN 上网方式':'管理地址'));
            contents.push(this.choices('protocol',[
                ['dhcp','自动获取（DHCP）','从上级路由获取地址。'],['static','固定地址',main?'使用指定的 WAN 地址。':'使用指定管理地址。'],
                ...(main?[['pppoe','宽带拨号（PPPoE）','输入运营商提供的账号与密码。']]:[])]));
            if(main&&v.protocol==='static')contents.push(field('WAN IP 地址',this.input('wanAddress','WAN IP 地址')),field('WAN 子网掩码',this.input('wanMask','WAN 子网掩码')),field('WAN 网关',this.input('wanGateway','WAN 网关')));
            if(main&&v.protocol==='pppoe')contents.push(field('拨号账号',this.input('username','拨号账号')),field('拨号密码',this.input('password','拨号密码','password')));
            if(main||v.protocol==='static'){
                const fields=[field(main?'LAN 管理 IP':'管理 IP 地址',this.input('address','管理 IP 地址')),field('子网掩码',this.input('mask','子网掩码'))];
                if(!main)fields.push(field('主路由网关',this.input('gateway','主路由网关')));
                contents.push(E('div',{class:'jw-address-inputs'},fields));
            }
            const inputs=[field('首选 DNS',this.input('dnsPrimary','首选 DNS')),field('备用 DNS（可选）',this.input('dnsOther','备用 DNS'))];
            contents.push(E('div',{class:'jw-dns-inputs'},inputs),E('p',{class:'jw-subtle'},v.protocol==='static'?
                '请使用空闲地址，至少填写一个 DNS。备用栏可用空格分隔两个地址。':
                (main?'DNS 留空时使用上级网络下发的设置。':'管理地址可能改变，请在主路由的租约中查看新地址。DNS 留空时跟随上级网络。')));
            if(!this.single){
                contents.push(E('hr'));
                const toggle=this.button(main&&v.dhcp?'关闭 DHCP':'开启 DHCP',()=>{v.dhcp=!v.dhcp;this.draw();},!main||readonly);
                toggle.className='jw-toggle'+(main&&v.dhcp?' jw-toggle-on':'');toggle.setAttribute('role','switch');toggle.setAttribute('aria-checked',String(main&&v.dhcp));
                contents.push(E('div',{class:'jw-field'},[E('strong',{},'DHCP 服务'),E('div',{class:'jw-dhcp-control'},[toggle,E('span',{},main&&v.dhcp?'已开启':'已关闭')])]),
                    E('p',{class:'jw-field-hint'},main?'为 LAN 内网设备自动分配地址。':'由主路由分配地址，避免冲突。'));
            }
        }else{
            const header=['设置项','当前值','应用后'];
            const diffRow=values=>E('div',{class:'jw-diff-row'},values.map(text=>E('span',{},text)));
            if(this.delta.length){
                contents.push(E('h4',{},'以下 '+this.delta.length+' 项将改变'),E('div',{class:'jw-diff'},[
                    diffRow(header),...this.delta.map(c=>diffRow([c.label,c.before,c.after]))]),
                    E('p',{class:'jw-reconnect'},!main&&v.protocol==='dhcp'?'自动获取地址后，请到主路由的租约中查找新地址。':'应用后管理地址为 '+v.address),
                    E('p',{class:'jw-subtle'},'应用时网络可能短暂断开，请重新连接并按 LuCI 提示确认。超时未确认将自动恢复。'));
            }else contents.push(E('p',{class:'jw-no-change'},'配置没有变化，无需应用。'));
        }
        if(this.single&&this.step===1){
            if(this.env.legacy)contents.push(E('p',{class:'jw-subtle'},'未检测到旧网桥成员 dheth0。仅修改管理地址与 DNS，保留原网桥和 DHCP 设置。'));
            contents.push(this.button('更改模式',()=>{this.step=0;this.draw();},readonly));
        }
        contents.push(E('div',{class:'jw-network-footer'},[
            E('a',{href:L.url('admin','network','network')},'打开原生网络设置 ↗'),E('div',{class:'jw-actions'},[
            ...(this.step>(this.single?1:0)?[this.button('上一步',()=>{this.step--;this.draw();},false)]:[]),
            this.step<2?this.button(this.step===1?'预览变更 →':'下一步 →',()=>{
                if(this.step===0){
                    if(main)v.lanPorts=v.lanPorts.filter(p=>p!==v.wanPort);
                    if(!v.lanPorts.length)throw new Error('请选择 LAN 网口，WAN 与 LAN 必须分开');
                    if(!main&&v.protocol==='pppoe')v.protocol='dhcp';
                }
                if(this.step===1){v.dns=(v.dnsPrimary+' '+v.dnsOther).trim().split(/\s+/).filter(Boolean);this.plan=this.makePlan(this.env);this.delta=this.planChanges(this.plan);}
                this.step++;this.draw();
            },readonly||this.env.pending||this.env.complex||(main&&this.env.ports.length<2)):this.button('应用并确认连接',async()=>{
                this.busy=true;try{await this.applyPlan(this.plan);}finally{this.busy=false;}
            },readonly||!this.delta.length)])]));
        this.content.replaceChildren(...contents);
        const start=this.single&&this.step?1:0;
        this.steps.replaceChildren(...titles.map((s,i)=>E('div',{class:'jw-network-step '+(i<=this.step?'jw-network-step-active ':'')+(i<this.step?'jw-network-step-done':'')},[
            E('span',{class:'jw-step-circle'},i<this.step?'✓':String(i+1-start)),E('strong',{},s)])).slice(start));
    },
    render:function(data){
        this.data=data;this.env=this.environment(data);this.delta=null;
        this.snapshot=this.networkSnapshot();
        const wan=uci.get('network','wan','device')||uci.get('network','wan','ifname');
        const dns=list(uci.get('network',wan?'wan':'lan','dns'));
        const lanPorts=list(this.env.bridge?uci.get('network',this.env.bridge,'ports'):
            uci.get('network','lan','device')||uci.get('network','lan','ifname')).filter(p=>this.env.ports.includes(p));
        this.values={role:wan?'main':'bypass',wanPort:wan||this.env.ports[1]||this.env.ports[0],
            lanPorts:lanPorts.length||this.env.ports.length!==1||wan?lanPorts:[...this.env.ports],protocol:uci.get('network',wan?'wan':'lan','proto')||'dhcp',
            address:list(uci.get('network','lan','ipaddr'))[0]||'192.168.1.1',mask:uci.get('network','lan','netmask')||'255.255.255.0',
            gateway:uci.get('network','lan','gateway')||'',wanAddress:uci.get('network','wan','ipaddr')||'',wanMask:uci.get('network','wan','netmask')||'255.255.255.0',wanGateway:uci.get('network','wan','gateway')||'',
            username:uci.get('network','wan','username')||'',password:uci.get('network','wan','password')||'',
            dnsPrimary:dns[0]||'',dnsOther:dns.slice(1).join(' '),dhcp:uci.get('dhcp','lan','ignore')!=='1'};
        const device=uci.get('network','lan','device');
        this.single=!wan&&this.env.ports.length===1&&!this.env.complex&&!this.values.dhcp&&
            !this.env.interfaces.some(i=>i==='wan'||i==='wan6')&&['static','dhcp'].includes(this.values.protocol)&&
            lanPorts.length===1&&(device==='br-lan'||device===lanPorts[0]);
        this.step=this.single?1:0;
        this.content=E('section',{class:'jw-card jw-network-form'});this.steps=E('div',{class:'jw-network-progress'});this.draw();
        const lan=data.status.lan||{},currentPorts=this.values.lanPorts.join('、');
        const sidebar=E('aside',{class:'jw-network-sidebar'},[
            E('section',{class:'jw-card'},[E('div',{class:'jw-between'},[E('h3',{},'当前配置'),E('span',{class:'jw-badge '+(lan.up?'jw-good':'jw-muted')},lan.up?'已连接':'待检查')]),
                row('路由模式',wan?'主路由':'旁路由'),row('DHCP 服务',this.values.dhcp?'已开启':'已关闭'),
                row('接入网口',currentPorts),row('当前获取方式',({dhcp:'自动获取',static:'固定地址',pppoe:'宽带拨号'}[uci.get('network','lan','proto')]||'待获取')),
                row('当前管理地址',(lan.addresses||[]).map(a=>a.address).join('、'))]),
            E('section',{class:'jw-card jw-protection'},[E('h3',{},[icon('shield'),'应用保护']),
                E('p',{},'应用前可预览变更。应用后请重新连接并确认，逾期未确认将自动恢复原设置。')])]);
        return E('div',{class:'jw-page jw-network-wizard'+(this.single?' jw-single':'')},[E('link',{rel:'stylesheet',href:L.resource('johnny/johnny.css')+'?v='+encodeURIComponent(L.env?.resource_version||'development')}),
            E('div',{class:'jw-header'},[E('div',{},[E('h2',{},'网络向导'),...(this.single?[E('span',{class:'jw-role-badge'},'单网口旁路由'),this.steps]:[E('p',{},'设置主路由或旁路由的接入网口、管理地址和 DNS。')])])]),
            ...(this.env.pending||this.env.complex?[E('p',{class:'alert-message warning'},this.env.pending?'请先应用或撤销已有设置，再重新打开向导。':'检测到自定义网络结构，请使用高级网络设置，以保留 VLAN 和现有接口。')]:[]),
            ...(this.single?[this.content]:[this.steps,E('div',{class:'jw-network-layout'},[this.content,sidebar])])]);
    },handleSaveApply:null,handleSave:null,handleReset:null
});
