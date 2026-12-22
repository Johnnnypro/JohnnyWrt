#!/bin/sh
# Only in a disposable guest; restore its original unconfigured service.
set -eu
saved=$(mktemp -d)
cp /etc/config/meowx "$saved/config"
cleanup() {
    /etc/init.d/meowx stop >/dev/null 2>&1 || true
    cp "$saved/config" /etc/config/meowx
    rm -f /etc/meowx/profiles/johnny-test.yaml /tmp/johnny-meow-action.json
    rm -rf "$saved"
}
trap cleanup EXIT
mkdir -p /etc/meowx/profiles
cat > /etc/meowx/profiles/johnny-test.yaml <<'EOF'
mode: rule
mixed-port: 17890
external-controller: 127.0.0.1:9090
secret: disposable-test
rules:
  - MATCH,DIRECT
EOF
uci set meowx.config.profile='file:johnny-test.yaml'
uci set meowx.config.core_only=1
uci set meowx.mixin.api_listen='127.0.0.1:9090'
uci set meowx.mixin.api_secret='disposable-test'
uci set meowx.mixin.mixed_port=17890
uci set meowx.mixin.authentication=0
uci set meowx.config.auto_update_interval=0
uci commit meowx
act() {
    ubus call luci.johnny meow_action "{\"action\":\"$1\"}" | grep -q '"accepted": true'
    for attempt in $(seq 1 60); do
        state=$(jsonfilter -i /tmp/johnny-meow-action.json -e '@.state')
        [ "$state" != running ] && break
        sleep 1
    done
    echo "MeowX $1: expected $2, observed $state"
    test "$state" = "$2"
}
ubus call luci.johnny meow_action '{"action":"restart;touch /tmp/johnny-action-injection"}' | grep -q error
test ! -e /tmp/johnny-action-injection
act start done
ubus call luci.johnny status > /tmp/johnny-meow-status.json
test "$(jsonfilter -i /tmp/johnny-meow-status.json -e '@.meowx.available')" = true
curl -sS --max-time 10 --noproxy '' --proxy http://127.0.0.1:17890 http://127.0.0.1/cgi-bin/luci/ -o /dev/null
sleep 2
ubus call luci.johnny status > /tmp/johnny-meow-status.json
ucode -e 'import {readfile} from "fs";let m=json(readfile("/tmp/johnny-meow-status.json")).meowx;assert(m.rx>0);assert(m.tx>0);assert(m.mode=="rule");'
# Exercise the shared exit cache without a public lookup, only in this disposable guest.
mkdir -m 700 /tmp/johnny-exit
ucode -e '
import { writefile, unlink, rmdir } from "fs";
import { connect } from "ubus";
let bus=connect(), dir="/tmp/johnny-exit/";
let query=route=>bus.call("luci.johnny","exit_info",{route,force:false});
let mx=bus.call("luci.johnny","status",{}).meowx;
assert(mx.pid>0 && mx.running);
writefile(dir+"route",sprintf("%J",[mx.pid,17890,"A"]));
assert(query("A").busy);
writefile(dir+"result",sprintf("%J",{success:true,ip:"203.0.113.8",country_code:"JP",continent_code:"AS"}));
let hit=query("A");
assert(hit.ip=="203.0.113.8" && hit.country=="JP" && hit.continent=="AS" && hit.age>=0 && !hit.busy);
writefile(dir+"result","{}");
let failed=query("A");
assert(failed.error && failed.ip==hit.ip);
unlink(dir+"result");
let changed=query("B");
assert(changed.busy && !changed.ip);
unlink(dir+"last");unlink(dir+"route");assert(rmdir(dir));
'
echo 'PASS: exit cache hit, pending worker, failed recheck and route isolation'
# Use the actual proxy and RPC, but do not depend on public web pages in CI.
test -x /usr/libexec/johnny-site-check
test -s /www/luci-static/resources/johnny/home/art/world-day.avif
test -s /www/luci-static/resources/johnny/home/art/world-night.avif
test -s /www/luci-static/resources/johnny/home/icons/openai.svg
test -s /www/luci-static/resources/johnny/home/icons/flag-jp.svg
mkdir /tmp/johnny-sites.lock
ubus call luci.johnny site_check | grep -q error
rmdir /tmp/johnny-sites.lock
ubus call luci.johnny site_check | grep -q accepted
for i in $(seq 1 15); do
    [ -d /tmp/johnny-sites.lock ] || break
    sleep 1
done
test ! -d /tmp/johnny-sites.lock
ubus call luci.johnny status > /tmp/johnny-meow-status.json
ucode -e '
import {readfile} from "fs";
let s=json(readfile("/tmp/johnny-meow-status.json")).sites;
assert(!s.busy && s.time > 0 && length(s.results)==6);
for (let h in ["www.google.com","chatgpt.com","www.youtube.com","github.com","gemini.google.com","telegram.org"])
    assert(s.results[h].state && s.results[h].state!="proxy");
'
ubus call luci.johnny site_check | grep -q cached
test ! -d /tmp/johnny-sites.lock
ubus call luci.johnny site_check '{"route":"invalid"}' | grep -q error
rm -f /tmp/johnny-sites
echo "PASS: MeowX site check, concurrent request guard and all six result records"
act reload done
act restart done
act stop done
ubus call luci.johnny exit_info | grep -q error
ubus call luci.johnny site_check | grep -q error
test "$(uci get meowx.config.enabled)" = 0
uci set meowx.config.profile='file:missing-johnny-test.yaml'
uci commit meowx
act start failed
echo 'PASS: MeowX start/reload/restart/stop, rejected action, missing profile failure and real controller traffic'
