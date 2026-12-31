#!/usr/bin/env python3
"""Boot the built EFI image and verify the installed bypass-router behavior."""
import gzip
import base64
import hashlib
import os
from pathlib import Path
import selectors
import shutil
import shlex
import subprocess
import sys
import time
import textwrap

image = Path(sys.argv[1])
disk = image.parent / "smoke-test.img"
log_path = image.parent / "boot-test.log"
# This guest is disposable: the downloadable compressed image is never modified.
checks = r'''
set -ex
. /tmp/test-johnny-nat-diagnostics.sh
trap '
    smoke_status=$?
    set +e
    johnny_nat_diagnostics_dump
    exit "$smoke_status"
' EXIT
johnny_nat_diagnostics_start
grep -F ' -F -z -P ' /etc/init.d/dropbear
pid=$(cat /var/run/dropbear.*.pid | head -1)
tr '\0' ' ' < "/proc/$pid/cmdline" | grep ' -z '
test "$(uci get system.@system[0].hostname)" = JohnnyWrt
grep "DISTRIB_ID='ImmortalWrt'" /etc/openwrt_release
# LuCI deliberately serves the unauthenticated login page with HTTP 403.
status=$(curl -sSL -D /tmp/johnny-luci.headers -w '%{http_code}' http://127.0.0.1/cgi-bin/luci/ -o /tmp/johnny-luci.html)
test "$status" = 403
grep -i '^X-LuCI-Login-Required: yes' /tmp/johnny-luci.headers
grep 'JohnnyWrt' /tmp/johnny-luci.html
grep 'johnnywrt.svg' /tmp/johnny-luci.html
curl -fsS http://127.0.0.1/luci-static/aurora/images/johnnywrt.svg -o /tmp/johnny-icon.svg
cmp /tmp/johnny-icon.svg /www/luci-static/aurora/images/johnnywrt.svg
test -f /usr/lib/lua/luci/controller/rpc.lua
test -f /usr/lib/lua/luci/model/ipkg.lua
# Exercise RPC login and a read-only UCI request in this disposable guest.
token=$(curl -fsS -H 'Content-Type: application/json' -d '{"id":1,"method":"login","params":["root",""]}' http://127.0.0.1/cgi-bin/luci/rpc/auth | jsonfilter -e '@.result')
echo "$token" | grep -Eq '^[0-9a-f]{32}$'
rpc_hostname=$(curl -fsS -H 'Content-Type: application/json' -d '{"id":2,"method":"get","params":["system","@system[0]","hostname"]}' "http://127.0.0.1/cgi-bin/luci/rpc/uci?auth=$token" | jsonfilter -e '@.result')
test "$rpc_hostname" = JohnnyWrt
test "$(uci get luci.main.mediaurlbase)" = /luci-static/aurora
test -d /www/luci-static/aurora
test "$(uci get network.lan.proto)" = dhcp
test "$(uci get dhcp.lan.ignore)" = 1
grep -qxF /etc/meowx/po0.json /lib/upgrade/keep.d/johnny-meowx
test ! -e /etc/init.d/zerotier
test ! -e /usr/bin/zerotier-cli
test ! -e /usr/sbin/zerotier-one
test ! -e /usr/share/luci/menu.d/luci-app-zerotier.json
test ! -e /www/luci-static/resources/view/johnny/zerotier.js
test ! -e /usr/libexec/johnny-zt-nat
test ! -e /etc/nftables.d/30-johnny-zt-lan.nft
test ! -e /usr/share/nftables.d/chain-pre/srcnat/30-johnny-zt-lan.nft
test ! -e /etc/hotplug.d/net/31-zerotier-interface
test ! -e /etc/hotplug.d/iface/90-zerotier-rebind
test -z "$(uci -q get network.zerotier)"
test -z "$(uci -q get firewall.johnny_zt_nat)"
test -x /usr/bin/meowx-core
test -x /usr/sbin/tailscale
test -x /usr/sbin/tailscaled
/usr/sbin/tailscale version
/etc/init.d/tailscale running
/usr/sbin/tailscale status --json | jsonfilter -e '@.BackendState' | grep -q .
# Trace test-host connectivity failures without adding strace to the firmware.
apk update
apk add strace
test -s /etc/meowx/run/ui/index.html
test "$(uci get meowx.mixin.ui_path)" = ui
test -z "$(uci -q get meowx.mixin.ui_name)"
test ! -e /usr/sbin/quickstart
test -x /usr/bin/quickstart
test -s /www/luci-static/resources/johnny/johnny-native.css
test ! -e /www/luci-static/resources/johnny/custom-style.js
test ! -e /lib/upgrade/keep.d/johnny-theme
! grep -q custom-style /usr/share/ucode/luci/template/themes/aurora/footer.ut
test ! -e /usr/lib/lua/luci/controller/quickstart.lua
test ! -e /usr/lib/lua/luci/controller/store.lua
sh /tmp/test-dashboard-api.sh
JOHNNY_CURRENT_UPDATER=1 sh /tmp/test-update-metadata.sh
sh /tmp/test-quickstart.sh
johnny_connectivity_snapshot before-meowx
sh /tmp/test-meow-actions.sh
sh /tmp/test-subscription-refresh.sh
johnny_connectivity_snapshot before-matrix
ucode /tmp/test-network-apply.uc
johnny_connectivity_snapshot after-matrix
test -z "$(jsonfilter -i /usr/share/luci/menu.d/luci-base.json -e '@["admin/nas"].title')"
test -z "$(jsonfilter -i /usr/share/luci/menu.d/johnny-update.json -e '@["admin/system/johnny-update"].title')"
grep -q johnny_online_update /www/luci-static/resources/view/system/flash.js
test -s /www/luci-static/resources/johnny/update.js
sh /tmp/test-ui-layout.sh
sh /tmp/test-dashboard-defaults.sh
# Profile validation must work even when every geodata URL is unreachable.
(cd /etc/meowx/run && sha256sum -c geodata.sha256)
for mode in false true; do
    cat > /tmp/johnny-offline.yaml <<EOF
mode: rule
geodata-mode: $mode
geox-url:
  mmdb: http://127.0.0.1:9/unreachable
  geoip: http://127.0.0.1:9/unreachable
  geosite: http://127.0.0.1:9/unreachable
  asn: http://127.0.0.1:9/unreachable
rules:
  - GEOIP,CN,DIRECT
  - GEOSITE,cn,DIRECT
  - IP-ASN,13335,DIRECT
  - MATCH,DIRECT
EOF
    /usr/bin/meowx-core -t -d /etc/meowx/run -f /tmp/johnny-offline.yaml
done
# Updating and loading this exact kernel's module catches a mismatched feed.
# The guest disk is disposable; test-only packages never enter the ISO.
johnny_connectivity_snapshot before-apk
if strace -f -o /tmp/johnny-nat-diagnostics/apk-trace.log apk update; then
    rm -f /tmp/johnny-nat-diagnostics/apk-trace.log
else
    exit "$?"
fi
apk add kmod-veth kmod-dummy tcpdump
ip link add johnny_mod0 type dummy
ip link set johnny_mod0 up
ip link del johnny_mod0
fw4 check
# Retained-settings defaults must not rewrite an existing network.
uci set network.lan.hostname=preserved-test
uci commit network
sh /rom/etc/uci-defaults/99-zz-bypass
sh /rom/etc/uci-defaults/99-zzz-johnnywrt
test "$(uci get network.lan.hostname)" = preserved-test
test "$(uci get network.lan.proto)" = dhcp
fw4 check
uname -r
echo JOHNNY_BOOT_TEST_PASSED
'''.strip()

signal_probe = os.environ.get('PROCD_TEST_BINARY')
if signal_probe:
    version = os.environ.get('PROCD_TEST_VERSION', '2026.03.13~58eb263d-r3')
    if version not in ('2026.03.13~58eb263d-r2', '2026.03.13~58eb263d-r3'):
        raise ValueError('Unsupported procd test version')
    checks = ('for package in procd procd-ujail procd-seccomp; do\n'
              f'    test "$(apk info -e -v "$package")" = "$package-{version}"\n'
              'done\nsh /tmp/test-procd-startup.sh\n' + checks)

plans = image.parent / 'network-test-plans.json'
subprocess.run(['node', str(Path(__file__).with_name('network-test-plans.js')), str(plans)], check=True)
inputs = [(name, Path(__file__).with_name(name)) for name in
          ('test-ui-layout.sh', 'test-update-metadata.sh', 'test-dashboard-api.sh', 'test-meow-actions.sh', 'test-network-apply.uc', 'test-johnny-probe.sh', 'test-johnny-probe.uc', 'test-quickstart.sh', 'test-johnny-nat-diagnostics.sh', 'test-subscription-refresh.sh', 'test-dashboard-defaults.sh', 'test-procd-startup.sh')]
inputs.append(('johnny-network-plans.json', plans))
for name, source in inputs:
    content = source.read_text(encoding='utf-8').rstrip('\n') + '\n'
    digest = hashlib.sha256(content.encode()).hexdigest()
    checks = (f"cat > /tmp/{name} <<'JOHNNY_INPUT_EOF'\n{content}JOHNNY_INPUT_EOF\n"
              f"echo '{digest}  /tmp/{name}' | sha256sum -c -\n" + checks)
if signal_probe:
    data = Path(signal_probe).read_bytes()
    encoded = '\n'.join(textwrap.wrap(base64.b64encode(data).decode(), 76))
    checks = ("cat > /tmp/procd-probe.b64 <<'PROCD_EOF'\n" + encoded + "\nPROCD_EOF\n"
              "ucode -e 'import {readfile,writefile} from \"fs\"; writefile(\"/tmp/test-startup-signal\", b64dec(replace(readfile(\"/tmp/procd-probe.b64\"), /\\s/g, \"\")));'\n"
              f"echo '{hashlib.sha256(data).hexdigest()}  /tmp/test-startup-signal' | sha256sum -c -\n" + checks)
if os.environ.get('RELEASE_VERSION'):
    version = shlex.quote(os.environ['RELEASE_VERSION'])
    checks = (f'test "$(cat /rom/etc/johnnywrt-version)" = {version}\n'
              f'test "$(ubus call luci.johnny status | jsonfilter -e \'@.system.display_version\')" = {version}\n' + checks)
checks = 'set -e\n' + checks
# BusyBox's interactive console truncated the former 5750-byte JSON line at 510.
# Validate the exact payload on the host, then verify each transferred file in guest.
for number, line in enumerate(checks.splitlines(), 1):
    if len(line.encode()) > 500:
        raise ValueError(f'Serial test input line {number} exceeds 500 bytes')
if sys.argv[2:] == ['--check-input']:
    print('PASS: serial test input fits console lines and includes file checksums')
    sys.exit(0)

with gzip.open(image, "rb") as source, disk.open("wb") as target:
    shutil.copyfileobj(source, target)

process = subprocess.Popen(
    ["qemu-system-x86_64", "-machine", "q35", "-m", "512", "-smp", "2",
     "-bios", "/usr/share/OVMF/OVMF_CODE.fd",
     "-drive", f"file={disk},format=raw,if=virtio",
     "-netdev", "user,id=lan", "-device", "virtio-net-pci,netdev=lan",
     "-netdev", "user,id=wan,net=10.0.3.0/24", "-device", "virtio-net-pci,netdev=wan",
     "-display", "none", "-serial", "stdio", "-monitor", "none", "-no-reboot"],
    stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
)
selector = selectors.DefaultSelector()
selector.register(process.stdout, selectors.EVENT_READ)
started = time.monotonic()
activated = False
sent = False
output = b""
passed = False
try:
    with log_path.open("wb") as log:
        # Keep the existing full-function timeout, including network and download margin.
        while time.monotonic() - started < 900:
            for key, _ in selector.select(timeout=1):
                chunk = os.read(key.fileobj.fileno(), 65536)
                if not chunk:
                    raise RuntimeError("QEMU exited before the boot checks completed")
                log.write(chunk)
                log.flush()
                output += chunk
            # Allow first-boot UCI defaults and services to finish before testing.
            if not activated and time.monotonic() - started > 65 and b"Please press Enter" in output:
                process.stdin.write(b"\n")
                process.stdin.flush()
                activated = True
            # askfirst flushes pending input while starting ash. Wait for ash's
            # actual prompt before sending the checks, otherwise they are lost.
            if activated and not sent and b"root@JohnnyWrt:~# " in output:
                # A here-document keeps the test marker separate from echoed input.
                process.stdin.write(("cat > /tmp/check.sh <<'JOHNNY_EOF'\n" + checks +
                                     "\nJOHNNY_EOF\nsh /tmp/check.sh || echo JOHNNY_BOOT_TEST_FAILED\n").encode())
                process.stdin.flush()
                sent = True
            if (b"\nJOHNNY_BOOT_TEST_PASSED\r\n" in output and
                    b"\nJOHNNY_NAT_DIAGNOSTICS_END\r\n" in output):
                passed = True
                break
            if b"\nJOHNNY_BOOT_TEST_FAILED\r\n" in output:
                break
finally:
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()
    selector.close()
    if not passed:
        with disk.open('rb') as source, gzip.open(image.parent / 'smoke-failed.img.gz', 'wb', compresslevel=1) as target:
            shutil.copyfileobj(source, target)
    disk.unlink(missing_ok=True)

if not passed:
    print(output[-16000:].decode(errors="replace"))
    raise SystemExit("Boot checks failed or timed out; see boot-test.log")
print("PASS: boot, branding, APK kernel feed, offline MeowX, native network modes and ZeroTier absence")
