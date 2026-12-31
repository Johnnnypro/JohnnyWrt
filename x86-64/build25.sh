#!/bin/bash
# Log file for debugging
# 目前支持少部分第三方软件apk 通过打开shell/apk-custom-packages.sh的注释来集成
source shell/apk-custom-packages.sh
if [ "${CUSTOM_BYPASS:-0}" = "1" ]; then
  set -e
  CUSTOM_PACKAGES="$CUSTOM_PACKAGES meowx-core meowx luci-app-meowx luci-i18n-meowx-zh-cn tailscale"
  CUSTOM_PACKAGES="$CUSTOM_PACKAGES luci-theme-aurora"
  CUSTOM_PACKAGES="$CUSTOM_PACKAGES luci-mod-rpc luci-lib-ipkg luci-compat libuci-lua ucode-mod-socket ip-full"
fi
echo "第三方apk软件包: $CUSTOM_PACKAGES"
LOGFILE="/tmp/uci-defaults-log.txt"
echo "Starting 99-custom.sh at $(date)" >> $LOGFILE
echo "编译固件大小为: $PROFILE MB"
echo "Include Docker: $INCLUDE_DOCKER"

echo "Create pppoe-settings"
mkdir -p  /home/build/immortalwrt/files/etc/config

# 创建pppoe配置文件 yml传入环境变量ENABLE_PPPOE等 写入配置文件 供99-custom.sh读取
cat << EOF > /home/build/immortalwrt/files/etc/config/pppoe-settings
enable_pppoe=${ENABLE_PPPOE}
pppoe_account=${PPPOE_ACCOUNT}
pppoe_password=${PPPOE_PASSWORD}
EOF

echo "cat pppoe-settings"
cat /home/build/immortalwrt/files/etc/config/pppoe-settings

if [ -z "$CUSTOM_PACKAGES" ]; then
  echo "⚪️ 未选择 任何第三方软件包"
else
  # ============= 同步第三方插件库==============
  # 同步第三方软件仓库run/apk
  echo "🔄 正在同步第三方软件仓库 Cloning run file repo..."
  git clone --depth=1 https://github.com/wukongdaily/apk.git /tmp/store-apk-repo

  # 拷贝 run/x86 下所有 run 文件和apk文件 到 extra-packages 目录
  mkdir -p /home/build/immortalwrt/extra-packages
  cp -r /tmp/store-apk-repo/run/x86/* /home/build/immortalwrt/extra-packages/

  echo "✅ Run files copied to extra-packages:"
  # 解压并拷贝apk到packages目录
  sh shell/apk-prepare-packages.sh
  ls -lah /home/build/immortalwrt/packages/
fi

if [ "${CUSTOM_BYPASS:-0}" = "1" ]; then
  # Rebuilt stable packages contain only the documented upstream signal fix.
  for package in procd procd-ujail procd-seccomp; do
    rm -f packages/"$package"-[0-9]*.apk
    cp "johnny-procd/$package-2026.03.13~58eb263d-r3.apk" packages/
  done
  # Use the author's 25.12 APK instead of the older bundled theme.
  # MeowX must come from its signed vendor feed, never a stale store APK.
  rm -f packages/meowx-*.apk packages/luci-app-meowx-*.apk packages/luci-i18n-meowx-*.apk
  rm -f packages/luci-theme-aurora-*.apk
  curl -fL --retry 3 https://github.com/eamonxg/luci-theme-aurora/releases/download/v1.4.0/luci-theme-aurora-1.4.0-r20260920.apk -o packages/luci-theme-aurora-1.4.0-r20260920.apk
  echo '05f9015e0a4e2859f6a153f69e472f2984481490d4ce6db19b8a41bba7264f1e  packages/luci-theme-aurora-1.4.0-r20260920.apk' | sha256sum -c -
  # Bundle the dashboard and fonts so opening it needs no first-run download.
  curl -fL --retry 3 https://github.com/Zephyruso/zashboard/releases/download/v3.29.1/dist.zip -o /tmp/zashboard.zip
  echo '4f16cce229e223bd07b5a3daccfbfb8bf349d7335572d412959284ab6c9bab50  /tmp/zashboard.zip' | sha256sum -c -
  unzip -q /tmp/zashboard.zip -d /tmp/zashboard
  mkdir -p files/etc/meowx/run/ui
  cp -a /tmp/zashboard/dist/. files/etc/meowx/run/ui/
  test -s files/etc/meowx/run/ui/index.html
  # Pin upstream data to one immutable commit and verify every download.
  # These names match meowx-core's asset lookup, including its profile tests.
  GEO_URL=https://raw.githubusercontent.com/MetaCubeX/meta-rules-dat/d7fba95fbfc9eb82ec33b1762b3d7e11833eacd9
  for pair in geoip.metadb:geoip.metadb geoip.dat:GeoIP.dat geosite.dat:GeoSite.dat GeoLite2-ASN.mmdb:ASN.mmdb; do
    curl -fL --retry 3 --connect-timeout 20 --max-time 180 "$GEO_URL/${pair%%:*}" -o "files/etc/meowx/run/${pair#*:}"
  done
  cp custom25/geodata.sha256 files/etc/meowx/run/geodata.sha256
  (cd files/etc/meowx/run && sha256sum -c geodata.sha256)
  # Add the signed APK feed to ImageBuilder and the installed firmware.
  MEOWX_URL="https://dl.miaomiaowux.com/meowx/openwrt"
  MEOWX_FEED="$MEOWX_URL/openwrt-25.12/x86_64/meowx/packages.adb"
  mkdir -p keys files/etc/apk/keys files/etc/apk/repositories.d files/etc/hotplug.d/net files/etc/hotplug.d/iface
  curl -fL --retry 3 "$MEOWX_URL/public-key.pem" -o keys/meowx.pem
  echo "$MEOWX_FEED" >> repositories
  cp keys/meowx.pem files/etc/apk/keys/meowx.pem
  echo "$MEOWX_FEED" > files/etc/apk/repositories.d/meowx.list
  cp custom25/99-zz-bypass files/etc/uci-defaults/99-zz-bypass
  cp custom25/99-zzz-johnnywrt files/etc/uci-defaults/99-zzz-johnnywrt
  mkdir -p files/lib/upgrade/keep.d
  cp custom25/johnny-meowx.keep files/lib/upgrade/keep.d/johnny-meowx
  mkdir -p files/usr/libexec files/etc/nftables.d files/usr/share/nftables.d/chain-pre/srcnat files/www/luci-static/aurora/images
  cp custom25/johnny-fix-distfeeds custom25/johnny-remove-zerotier custom25/johnny-ssh-qos files/usr/libexec/
  printf '%s\n' "${BUILD_ID:-development}" > files/etc/johnnywrt-build
  printf '%s\n' "${RELEASE_TAG:-development}" > files/etc/johnnywrt-release
  printf '%s\n' "${RELEASE_VERSION:-development}" > files/etc/johnnywrt-version
  cp custom25/johnny-update custom25/johnny-meow-action files/usr/libexec/
  cp custom25/johnny-ui-layout.uc files/usr/libexec/
  cp custom25/johnny-dashboard-defaults.uc custom25/johnny-dashboard-defaults.js custom25/johnny-dashboard-worker.js files/usr/libexec/
  chmod 755 files/usr/libexec/johnny-update files/usr/libexec/johnny-meow-action
  mkdir -p files/www/luci-static/resources/johnny files/usr/share/luci/menu.d files/usr/share/rpcd/acl.d
  cp custom25/johnny-update.js files/www/luci-static/resources/johnny/update.js
  cp custom25/johnny-meowx-bridge.js files/www/luci-static/resources/johnny/meowx-bridge.js
  cp custom25/johnny-update-menu.json files/usr/share/luci/menu.d/johnny-update.json
  cp custom25/johnny-update-acl.json files/usr/share/rpcd/acl.d/johnny-update.json
  mkdir -p files/usr/share/rpcd/ucode files/www/luci-static/resources/view/johnny
  cp -R custom25/home files/www/luci-static/resources/johnny/
  install -m 755 custom25/johnny-site-check files/usr/libexec/johnny-site-check
  cp custom25/johnny-dashboard.uc files/usr/share/rpcd/ucode/luci.johnny
  cp custom25/johnny-dashboard-acl.json files/usr/share/rpcd/acl.d/johnny.json
  cp custom25/johnny-theme-acl.json files/usr/share/rpcd/acl.d/johnny-theme.json
  cp custom25/johnny-menu.json files/usr/share/luci/menu.d/johnny.json
  cp custom25/johnny-model.js files/www/luci-static/resources/johnny/model.js
  cp custom25/johnny-appearance.js files/www/luci-static/resources/johnny/appearance.js
  mkdir -p files/usr/bin files/etc/profile.d
  cp custom25/quickstart files/usr/bin/quickstart
  chmod 755 files/usr/bin/quickstart
  printf '[ -t 1 ] && printf "\\nNetwork settings: run quickstart to set the IP address, gateway and DNS.\\n"\n' > files/etc/profile.d/90-johnny-network.sh
  cp custom25/johnny.css custom25/johnny-native.css files/www/luci-static/resources/johnny/
  for view in home network theme; do
    cp "custom25/johnny-$view.js" "files/www/luci-static/resources/view/johnny/$view.js"
  done
  cp custom25/johnnywrt.svg files/www/luci-static/aurora/images/johnnywrt.svg
  chmod 755 files/usr/libexec/johnny-fix-distfeeds files/usr/libexec/johnny-remove-zerotier files/usr/libexec/johnny-ssh-qos files/etc/uci-defaults/99-zzz-johnnywrt
  # The shared defaults rewrite LAN/WAN even after a settings-preserving upgrade.
  printf '#!/bin/sh\nexit 0\n' > files/etc/uci-defaults/99-custom.sh
  # This shell fragment is unnecessary here and is not a valid UCI config.
  rm -f files/etc/config/pppoe-settings
  chmod 755 files/etc/uci-defaults/99-zz-bypass
fi

# 输出调试信息
echo "$(date '+%Y-%m-%d %H:%M:%S') - 开始构建固件..."

# ============= imm仓库内的插件==============
# 定义所需安装的包列表 下列插件你都可以自行删减
PACKAGES=""
PACKAGES="$PACKAGES curl"
PACKAGES="$PACKAGES luci-i18n-diskman-zh-cn"
PACKAGES="$PACKAGES luci-i18n-firewall-zh-cn"
if [ "${CUSTOM_BYPASS:-0}" = "1" ]; then
  # Argon 3 merges the settings app and changes the template used by our layout.
  echo '47d686268721044f271b78f492ce6c8610500636f689a4e7953a0399324cfc15  packages/luci-theme-argon-2.4.3-r20250722.apk' | sha256sum -c -
  echo 'ef369737d32151cf7f4b7c1276dd435422b34a35427eab1fb63227fc987f5d5a  packages/luci-app-argon-config-26.159.10282~bf7abde.apk' | sha256sum -c -
  # Keep pins last: ImageBuilder 25.12.3 reuses pkg_ver on subsequent unversioned names.
  printf '\nBUILD_PACKAGES += luci-theme-argon=2.4.3-r20250722 luci-app-argon-config=26.159.10282~bf7abde\n' >> Makefile
else
  PACKAGES="$PACKAGES luci-theme-argon luci-app-argon-config"
fi
PACKAGES="$PACKAGES luci-i18n-argon-config-zh-cn"
#25.12
PACKAGES="$PACKAGES luci-i18n-package-manager-zh-cn"
PACKAGES="$PACKAGES luci-i18n-ttyd-zh-cn"
PACKAGES="$PACKAGES openssh-sftp-server"

# 文件管理器
PACKAGES="$PACKAGES luci-i18n-filemanager-zh-cn"
# ======== shell/apk-custom-packages.sh =======
# 合并imm仓库以外的第三方插件 暂时注释
PACKAGES="$PACKAGES $CUSTOM_PACKAGES"
if [ "${CUSTOM_BYPASS:-0}" = "1" ]; then
  PACKAGES="$PACKAGES -zerotier -luci-app-zerotier -luci-i18n-zerotier-zh-cn"
fi


# 判断是否需要编译 Docker 插件
if [ "$INCLUDE_DOCKER" = "yes" ]; then
    PACKAGES="$PACKAGES luci-i18n-dockerman-zh-cn"
    echo "Adding package: luci-i18n-dockerman-zh-cn"
fi

# 若构建openclash 则添加内核
if echo "$PACKAGES" | grep -q "luci-app-openclash"; then
    echo "✅ 已选择 luci-app-openclash，添加 openclash core"
    mkdir -p files/etc/openclash/core
    # Download clash_meta
    META_URL="https://raw.githubusercontent.com/vernesong/OpenClash/core/master/meta/clash-linux-amd64-v1.tar.gz"
    wget -qO- $META_URL | tar xOvz > files/etc/openclash/core/clash_meta
    chmod +x files/etc/openclash/core/clash_meta
    # Download GeoIP and GeoSite
    wget -q https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat -O files/etc/openclash/GeoIP.dat
    wget -q https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat -O files/etc/openclash/GeoSite.dat
    # Download latest openclash Client
    URL=$(curl -s https://api.github.com/repos/vernesong/OpenClash/releases/latest \
      | grep "browser_download_url.*apk" \
      | head -n1 \
      | cut -d '"' -f 4)
    echo "OpenClash latest apk: $URL"
    wget "$URL" -P /home/build/immortalwrt/packages/
else
    echo "⚪️ 未选择 luci-app-openclash"
fi

if echo "$PACKAGES" | grep -q "luci-app-ssr-plus"; then
    echo "✅ 已选择 luci-app-ssr-plus，添加 mihomo core"
    mkdir -p files/usr/bin
    # Download mihomo
    MIHOMO_URL="https://github.com/MetaCubeX/mihomo/releases/download/v1.19.24/mihomo-linux-amd64-compatible-v1.19.24.gz"
    mkdir -p files/usr/bin
    wget -qO- "$MIHOMO_URL" | gzip -dc > files/usr/bin/mihomo
    chmod +x files/usr/bin/mihomo
    echo "✅ 已下载 mihomo core"
    ls -lah files/usr/bin
else
    echo "⚪️ 未选择 luci-app-ssr-plus"
fi

# 构建镜像
echo "$(date '+%Y-%m-%d %H:%M:%S') - Building image with the following packages:"
echo "$PACKAGES"

make image PROFILE="generic" PACKAGES="$PACKAGES" FILES="/home/build/immortalwrt/files" ROOTFS_PARTSIZE=$PROFILE

if [ $? -ne 0 ]; then
    echo "$(date '+%Y-%m-%d %H:%M:%S') - Error: Build failed!"
    exit 1
fi

echo "$(date '+%Y-%m-%d %H:%M:%S') - Build completed successfully."
