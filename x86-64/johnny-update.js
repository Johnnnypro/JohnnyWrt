'use strict';
'require baseclass';
'require fs';
'require ui';
'require poll';

return baseclass.extend({
    attach: function(section, view) {
        // LuCI recreates the actions tab after saving the backup list.
        const render = section.render.bind(section);
        section.render = () => render().then(node => {
            const grid = node.querySelector('.cbi-section-node');
            const online = node.querySelector('.johnny-online-update');
            const fields = Array.from(node.querySelectorAll('.cbi-value:not([data-name="actions"])'));
            const field = name => fields.find(el => el.dataset.name === name);
            const backup = field('dl_backup'), restore = field('restore'), upload = field('sysupgrade'), reset = field('reset');
            // Leave the native view intact on layouts with extra controls (e.g. MTD).
            if (!grid || !online || !backup || !restore || !upload || fields.length !== (reset ? 4 : 3)) return node;
            const row = (title, hint, control) => E('div', {class:'jn-row'}, [
                E('div', {}, [E('strong', {}, title), E('small', {}, hint)]), control
            ]);
            const list = E('button', {type:'button', class:'jn-list', disabled:!L.hasViewPermission() || null,
                click:ui.createHandlerFn(view,'handleBackupList')}, '备份清单');
            node.classList.add('jn-flash');
            grid.classList.add('jn-grid');
            grid.replaceChildren(online,
                E('section', {class:'jn-backup'}, [
                    E('div', {class:'jn-head'}, [E('strong', {}, '配置备份'), list]),
                    row('当前配置', '下载系统配置存档', backup),
                    row('恢复配置', '上传备份，已有证书和脚本可能保留', restore)
                ]),
                E('section', {class:'jn-manual'}, [
                    E('strong', {}, '手动更新'), upload,
                    E('small', {}, '升级前请备份配置。选择兼容的 .img.gz 镜像，请勿上传 ISO。')
                ]));
            if (reset) grid.appendChild(E('section', {class:'jn-reset'}, [
                row('恢复出厂设置', '清除当前配置并重启，网络连接会中断。', reset)
            ]));
            return node;
        });
    },
    load: function() {
        return fs.exec('/usr/libexec/johnny-update', ['status']);
    },
    action: function(action, target) {
        return fs.exec('/usr/libexec/johnny-update', target ? [action, target] : [action]).then(function(res) {
            if (res.code !== 0) throw new Error(res.stderr || '更新操作失败');
        }).catch(function(e) {
            ui.addNotification(null, E('p', {}, e.message));
            throw e;
        });
    },
    render: function() {
        var ready, confirmButton, confirmTag, self = this, readonly = !L.hasViewPermission();
        var current = E('span', {}, '读取中…'), latest = E('span', {}, '尚未检查'), message = E('p');
        var version = E('strong', {}, 'JohnnyWrt'), status = E('span', {}, '读取中');
        var platform = E('div', {class:'jn-platform'}, '');
        var check = E('button', {'type': 'button', 'disabled': true, 'class': 'cbi-button cbi-button-action',
            'click': ui.createHandlerFn(this, 'action', 'check')}, '检查更新');
        var download = E('button', {'type': 'button', 'disabled': true, 'class': 'cbi-button cbi-button-action',
            'click': ui.createHandlerFn(this, 'action', 'download')}, '下载并校验');
        var flash = E('button', {'type': 'button', 'disabled': true, 'class': 'cbi-button cbi-button-apply', 'click': function() {
            if (!ready || readonly) return;
            var target = confirmTag = ready;
            ui.showModal('确认保留配置升级？', [
                E('p', {}, '目标版本 ' + target + '。升级会暂时中断网络并重启。请先下载配置备份，并核对网络和 MeowX 等配置是否已纳入备份。自行安装的软件包可能需要重装。'),
                E('a', {'href': L.url('admin/system/flash'), 'target': '_blank', 'rel': 'noopener'}, '打开配置备份页面'),
                E('div', {'class': 'right'}, [
                    E('button', {'class': 'btn', 'click': ui.hideModal}, '取消'), ' ',
                    confirmButton = E('button', {'class': 'btn cbi-button-apply', 'click': ui.createHandlerFn(self, function() {
                        if (!ready || target !== ready || target !== confirmTag) return;
                        return self.action('flash', target).then(function() {
                            ui.showModal('正在升级', [E('p', {'class': 'spinning'}, '请勿断电，等待设备重新上线…')]);
                            ui.awaitReconnect(window.location.host);
                        });
                    })}, '确认升级并重启')
                ])
            ]);
        }}, '保留配置升级');
        function setReady(tag) {
            ready = tag;
            flash.disabled = !tag;
            if (confirmButton && confirmTag !== tag) {
                confirmTag = null;
                confirmButton.disabled = true;
                confirmButton.textContent = '状态已变化，请重新确认';
            }
        }
        function update(res) {
            if (res.code !== 0) throw new Error(res.stderr || '无法读取更新状态');
            var s = JSON.parse(res.stdout), busy = ['checking', 'downloading', 'flashing'].indexOf(s.state) >= 0;
            version.textContent = 'JohnnyWrt' + (s.display_version ? ' ' + s.display_version : '');
            var build = /^Johnnywrt-ISO-([\d.]+)-(\d+)$/.exec(s.current);
            platform.textContent = build ? 'ImmortalWrt ' + build[1] + '  ·  x86/64  ·  UEFI  ·  SquashFS  ·  构建\u00a0' + build[2] : s.current;
            status.textContent = ({ idle:'待检查', checking:'检查中', current:'已是最新', available:'可更新',
                downloading:'下载中', ready:'校验通过', flashing:'升级中', error:'操作失败' })[s.state] || '状态未知';
            status.className = s.state === 'error' ? 'jn-error' : ['current','ready'].includes(s.state) ? 'jn-good' : 'jn-status';
            current.textContent = s.current;
            latest.textContent = s.latest || '尚未检查';
            message.textContent = s.message;
            message.className = busy ? 'spinning' : '';
            check.disabled = readonly || busy;
            download.disabled = readonly || s.state !== 'available';
            download.hidden = s.state !== 'available';
            flash.hidden = s.state !== 'ready';
            setReady(!readonly && s.state === 'ready' ? s.latest : null);
        }
        function refresh() {
            return self.load().then(update).catch(function(e) {
                status.textContent = '暂不可用';
                current.textContent = latest.textContent = '暂不可用';
                status.className = 'jn-error';
                message.className = '';
                download.hidden = flash.hidden = true;
                message.textContent = '在线更新暂时不可用：' + e.message;
                check.disabled = download.disabled = true;
                setReady(null);
            });
        }
        function row(title, content) {
            return E('div', {'class': 'jn-version'}, [E('small', {}, title), content]);
        }
        var details = E('button', {type:'button', class:'cbi-button', click:function() {
            ui.showModal('版本详情', [
                row('当前构建', current), row('仓库版本', latest),
                E('p', {}, '请先备份配置。下载后将核对 SHA256 和系统兼容性，确认后才会升级并重启。'),
                E('div', {class:'right'}, [E('button', {type:'button', class:'cbi-button', click:ui.hideModal}, '关闭')])
            ]);
        }}, '版本详情');
        if (this.refreshPoll) poll.remove(this.refreshPoll);
        this.refreshPoll = refresh;
        poll.add(refresh, 3);
        return refresh().then(function() {
            return E('div', {'class': 'johnny-online-update'}, [
                ...(window.document?.querySelector('link[data-luci-shell][href*="/johnny/johnny-native.css?"]') ? [] :
                    [E('link', {rel:'stylesheet', href:L.resource('johnny/johnny-native.css')+'?v='+encodeURIComponent(L.env.resource_version||'development')})]),
                E('div', {class:'jn-banner'}, [
                    E('div', {class:'jn-head'}, [E('strong', {}, '在线更新'), status]),
                    version, platform, E('div', {class:'jn-actions'}, [check, download, flash, details])
                ]),
                E('div', {class:'jn-foot'}, [message,
                    E('a', {'href': 'https://github.com/Johnnnypro/JohnnyWrt/releases',
                        'target': '_blank', 'rel': 'noopener'}, 'Johnnnypro / JohnnyWrt')])
            ]);
        });
    }
});
