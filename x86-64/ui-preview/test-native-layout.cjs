// Run with the path to Aurora main.css from the firmware or the preview's aurora.css.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');

(async()=>{
    const browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE});
    try{
        const page=await browser.newPage();
        await page.setContent('<!doctype html><main id="maincontent"><div id="view"></div></main>');
        await page.addStyleTag({path:process.argv[2]});
        await page.addStyleTag({path:__dirname+'/../johnny-native.css'});
        await page.addStyleTag({content:'*{transition:none!important}#maincontent{width:100%;padding:12px;margin:0}'});
        const view=page.locator('#view');
        const show=(route,html)=>view.evaluate((v,[route,html])=>{
            document.body.dataset.page=route;
            v.innerHTML=html;
        },[route,html]);
        for(const width of [320,390,768,1280])for(const dark of [false,true]){
            await page.setViewportSize({width,height:820});
            await page.evaluate(d=>document.documentElement.dataset.darkmode=String(d),dark);
            await show('admin-status-logs',`<div class="cbi-section log-enhanced" id="content_syslog">
                <textarea id="syslog" readonly></textarea><div class="syslog-view"><div class="log-row">log</div></div></div>`);
            assert(await view.locator('#syslog').isHidden(),'Aurora must not display both log views');
            await view.locator('#content_syslog').evaluate(e=>e.classList.remove('log-enhanced'));
            assert(await view.locator('#syslog').isVisible(),'plain log fallback must remain accessible');

            await show('admin-network-network',`<div id="cbi-network-interface" class="cbi-section">
                <table class="table cbi-section-table"><tbody class="tbody"><tr class="tr cbi-section-table-row">
                <td class="td cbi-section-actions" style="min-width:368px;width:368px"><div>
                ${['重连','停止','编辑','删除'].map(t=>`<button class="cbi-button">${t}</button>`).join('')}
                </div></td></tr></tbody></table></div>`);
            if(width<768)assert(await view.locator('button').evaluateAll(buttons=>buttons.every(b=>{
                const r=b.getBoundingClientRect(),card=b.closest('.cbi-section').getBoundingClientRect();
                return r.width>0&&r.left>=card.left&&r.right<=card.right;
            })),'all interface actions should fit the mobile card');

            for(const id of ['cbi-system-system','cbi-dhcp-dnsmasq']){
                await show(id==='cbi-system-system'?'admin-system-system':'admin-network-dhcp',
                    `<section id="${id}"><div data-tab="general" data-tab-active="true"></div></section>`);
                assert.equal(await view.locator('[data-tab]').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),width>900?2:1);
            }
            await show('admin-services-meowx','<div class="mx-shell"><button class="cbi-button">MeowX</button></div>');
            assert(await view.locator('button').evaluate(b=>{
                const style=()=>['backgroundColor','borderRadius','color'].map(k=>getComputedStyle(b)[k]).join();
                const before=style(),sheet=document.styleSheets[1];
                sheet.disabled=true;
                const after=style();
                sheet.disabled=false;
                return before===after;
            }),'native styling must not override the plugin');
        }
        console.log('PASS: native tabs, interface actions, log fallback and plugin isolation');
    }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
