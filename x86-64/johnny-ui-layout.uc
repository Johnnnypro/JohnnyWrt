// Preserve upstream handlers and package menu metadata; reject unknown markup.
import { readfile, writefile } from 'fs';

let root = ARGV[0] || '';
let menu = root + '/usr/share/luci/menu.d/';
let flash_path = root + '/www/luci-static/resources/view/system/flash.js';
let flash = readfile(flash_path);
let build = trim(readfile(root + '/etc/johnnywrt-release') || 'development');
assert(match(build, /^[A-Za-z0-9._-]+$/), 'Invalid build cache identifier');
let header_path = root + '/usr/share/ucode/luci/template/header.ut';
let header = readfile(header_path);
assert(header != null && length(split(header, '{{ pkgs_update_time }}')) == 2,
    'Unsupported LuCI resource version; adapt before building');
header = replace(header, /\{\{ pkgs_update_time \}\}(-johnny-[A-Za-z0-9._-]+)?/,
    '{{ pkgs_update_time }}-johnny-' + build);
let native_css = '<link rel="stylesheet" data-luci-shell href="{{ resource }}/johnny/johnny-native.css?v=' + build + '">';
let native_link = /<link rel="stylesheet" data-luci-shell href="[^"\n]*\/johnny\/johnny-native\.css\?v=[^"\n]+">/;
let other_themes = "{% if (theme != 'aurora'): %}";
let shared_css = index(header, other_themes) >= 0 ? native_css : other_themes + '\n' + native_css + '\n{% endif %}';
if (index(header, '/johnny/johnny-native.css?') >= 0)
    header = replace(header, native_link, shared_css);
else header += '\n' + shared_css + '\n';
let meow_bridge = '<script data-luci-shell src="{{ resource }}/johnny/meowx-bridge.js?v=' + build + '"></script>';
if (index(header, '/johnny/meowx-bridge.js?') >= 0)
    header = replace(header, /<script data-luci-shell src="[^"\n]*\/johnny\/meowx-bridge\.js\?v=[^"\n]+"><\/script>/, meow_bridge);
else header += '\n' + meow_bridge + '\n';
// Aurora omits cbi.js on its standalone login page. LuCI needs its String.format.
let guard = "{% if (theme != 'aurora' || !blank_page): %}";
if (index(header, guard) < 0) {
    let loader = '<script src="{{ resource }}/luci.js?';
    assert(length(split(header, loader)) == 2, 'Unsupported LuCI script loader');
    header = replace(header, loader, guard + '\n' + loader) + '\n{% endif %}\n';
}
let aurora_path = root + '/usr/share/ucode/luci/template/themes/aurora/header.ut';
let aurora = readfile(aurora_path);
assert(aurora != null && index(aurora, 'data-asset-version="1.4.0') >= 0 &&
    index(aurora, ':1.4.0') >= 0, 'Unsupported Aurora navigation cache stamp');
aurora = replace(aurora, /1\.4\.0(-johnny-[A-Za-z0-9._-]+)?"/g, '1.4.0-johnny-' + build + '"');
// Aurora replaces everything after #tabmenu on navigation, including shared header assets.
if (index(aurora, '/johnny/johnny-native.css?') >= 0)
    aurora = replace(aurora, native_link, native_css);
else {
    let cbi = '<script src="{{ resource }}/cbi.js?';
    assert(length(split(aurora, cbi)) == 2, 'Unsupported Aurora head; adapt the stylesheet placement');
    aurora = replace(aurora, cbi, native_css + '\n' + cbi);
}
let argon_path = root + '/usr/share/ucode/luci/template/themes/argon/header.ut';
let argon = readfile(argon_path);
assert(argon != null, 'Cannot read Argon header');
let bootstrap_path = root + '/usr/share/ucode/luci/template/themes/bootstrap/header.ut';
let bootstrap = readfile(bootstrap_path);
assert(bootstrap != null && index(bootstrap, '/cascade.css?v=') >= 0 &&
    (index(argon, '/luci.js?v=') >= 0 || index(argon, 'johnny-shared-luci-loader') >= 0), 'Unsupported theme asset URLs');
function version_assets(source) {
    return replace(source, /((src|href)="[^"\n]+\.(css|js))(\?v=[^"\n]*)?"/g, (all, url, attribute, extension, query) => {
        query = replace(query || '?v=0', /(-\{\{ pkgs_update_time \}\})?-johnny-[A-Za-z0-9._-]+$/, '');
        return url + query + '-{{ pkgs_update_time }}-johnny-' + build + '"';
    });
}
// The shared header loads LuCI and stamps imports with package/build versions.
// Remove Argon's legacy duplicate so it cannot select an older cache key.
argon = replace(argon, /<script src="[^"\n]*\/luci\.js[^"\n]*"><\/script>/g,
    '<!-- johnny-shared-luci-loader -->');
argon = version_assets(argon);
bootstrap = version_assets(bootstrap);
if (index(argon, 'johnny-appearance') < 0) {
    let anchor = '<head>';
    assert(length(split(argon, anchor)) == 2 && index(argon, "let mode = 'normal'") >= 0,
        'Unsupported Argon header; adapt before building');
    let bridge = '<script data-johnny-appearance>\n';
    bridge += '(() => { const mode = "{{ mode }}", query = matchMedia("(prefers-color-scheme: dark)");\n';
    bridge += 'const apply = () => document.documentElement.setAttribute("data-darkmode", mode === "dark" || (mode === "normal" && query.matches));\n';
    bridge += 'apply(); if (mode === "normal") query.addEventListener("change", apply); })();\n</script>';
    argon = replace(argon, anchor, anchor + '\n' + bridge);
}
let argon_source = readfile(root + '/www/luci-static/resources/view/argon-config.js');
assert(argon_source != null && length(split(argon_source, "'require view';")) == 2 &&
    length(split(argon_source, 'return view.extend(')) == 2, 'Unsupported Argon config view');
// Reuse official fields and handlers without its automatic full-page view initializer.
let argon_modal = replace(replace(argon_source, "'require view';", "'require baseclass';"),
    'return view.extend(', 'return baseclass.extend(');
let argon_acl_path = root + '/usr/share/rpcd/acl.d/luci-app-argon-config.json';
let argon_acl = json(readfile(argon_acl_path));
let acl = argon_acl['luci-app-argon-config'];
let mutations = acl.read.ubus['luci.argon'] || acl.write.ubus?.['luci.argon'];
assert(length(mutations) == 2 && index(mutations, 'remove') >= 0 && index(mutations, 'rename') >= 0,
    'Unsupported Argon background RPC permissions');
delete acl.read.ubus['luci.argon'];
if (!acl.write.ubus) acl.write.ubus = {};
acl.write.ubus['luci.argon'] = mutations;
let argon_menu_path = menu + 'luci-app-argon-config.json';
let argon_menu = json(readfile(argon_menu_path));
assert(argon_menu['admin/system/argon-config'], 'Missing Argon settings menu');
delete argon_menu['admin/system/argon-config'].title;
let directive = "'require johnny.update as johnnyUpdate';";
let anchor = 'ss=o.subsection;if(has_sysupgrade){';
let option = "o=ss.option(form.DummyValue,'johnny_online_update');o.render=function(){return johnnyUpdate.render();};";
option += "o=ss.option(form.DummyValue,'johnny_manual_upload');o.render=function(){return E('h3',{},'手动上传');};";
assert(flash != null, 'Cannot read the upstream firmware view');
if (index(flash, directive) < 0) {
    assert(length(split(flash, anchor)) == 2, 'Unsupported LuCI firmware view; adapt the integration before building');
    assert(length(split(flash, "'use strict';")) == 2, 'Unsupported LuCI directive header');
    flash = replace(flash, "'use strict';", "'use strict';" + directive);
    flash = replace(flash, anchor, anchor + option);
    flash = replace(flash, "_('Upload a sysupgrade-compatible image here to replace the running firmware.')",
        "'可从仓库检查更新，也可以手动上传固件文件。'");
}
assert(index(flash, "'johnny_online_update'") >= 0, 'Incomplete LuCI firmware integration');
let layout = 'johnnyUpdate.attach(s,this);';
if (index(flash, layout) < 0) {
    assert(length(split(flash, anchor)) == 2, 'Unsupported LuCI firmware actions section');
    flash = replace(flash, anchor, anchor + layout);
}

// Validate everything before changing files. uci-defaults retries write failures.
for (let path, content in {
    [header_path]: header,
    [aurora_path]: aurora,
    [argon_path]: argon,
    [bootstrap_path]: bootstrap,
    [root + '/www/luci-static/resources/johnny/argon-config.js']: argon_modal,
    [argon_acl_path]: sprintf('%J\n', argon_acl),
    [argon_menu_path]: sprintf('%J\n', argon_menu),
    [flash_path]: flash
}) assert(writefile(path, content) == length(content), 'Cannot write ' + path);
