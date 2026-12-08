#!/usr/bin/env bash
# Проверка VPN «без своего сервера» на настоящей сети: «Обход блокировок» и Cloudflare WARP.
# Ставит ядра (как в установщике), запускает браузер в виртуальном экране, включает каждый
# вариант, проверяет, что запросы идут через него (для WARP — warp=on у Cloudflare), снимает панель VPN.
#   bash tools/vpn-test.sh <папка движка с интерфейсом NetLoom> <папка для снимков>
set -uo pipefail
APP="$(cd "$1" && pwd)"; OUT="$2"
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN="$APP/netloom"; [ -x "$BIN" ] || BIN="$APP/firefox"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
TMP="$(mktemp -d)"

echo "==> Ядра VPN"
C="$APP/cores"; rm -rf "$C"; mkdir -p "$C/xray" "$C/sing-box" "$C/warp" "$C/rules"
gh release download -R SagerNet/sing-box --pattern 'sing-box-*-linux-amd64.tar.gz' --dir "$TMP" || exit 1
tar -xzf "$TMP"/sing-box-*-linux-amd64.tar.gz -C "$TMP" && cp "$TMP"/sing-box-*-linux-amd64/sing-box "$C/sing-box/"
gh release download -R XTLS/Xray-core --pattern 'Xray-linux-64.zip' --dir "$TMP" || exit 1
unzip -qo "$TMP/Xray-linux-64.zip" -d "$C/xray"
UV="$(sed -n 's/^USQUE_VERSION=//p' "$ROOT/tools/package.sh")"
curl -fsSL --retry 5 -o "$TMP/usque.zip" "https://github.com/Diniboy1123/usque/releases/download/v$UV/usque_${UV}_linux_amd64.zip" || exit 1
unzip -qo "$TMP/usque.zip" -d "$C/warp"
RF=https://raw.githubusercontent.com/runetfreedom/russia-v2ray-rules-dat/release/sing-box/rule-set-geosite
curl -fsSL --retry 5 -o "$C/rules/geosite-ru-blocked.srs" "$RF/geosite-ru-blocked.srs"
curl -fsSL --retry 5 -o "$C/rules/geosite-youtube.srs" "$RF/geosite-youtube.srs"
chmod 755 "$C/sing-box/sing-box" "$C/xray/xray" "$C/warp/usque"
"$C/sing-box/sing-box" version | head -1; "$C/xray/xray" version | head -1; "$C/warp/usque" version 2>&1 | head -1 || true
ls -la "$C/rules"

echo "==> Проверочный модуль"
cat > "$APP/nlui/content/vpntest.sys.mjs" <<'JS'
// Только для проверки: перебирает варианты VPN и пишет итог в файл
import { NetLoom } from "chrome://netloom/content/NetLoomService.sys.mjs";
const { setTimeout, clearTimeout } = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
const OUT = Services.env.get("NETLOOM_VPN_TEST");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = m => { dump("VPNTEST " + m + "\n"); return IOUtils.writeUTF8(OUT + "/result.txt", m + "\n", { mode: "appendOrCreate" }); };
function shot(name) {
  const p = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
  const f = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
  f.initWithPath("/usr/bin/import");
  p.init(f);
  p.run(true, ["-window", "root", OUT + "/" + name + ".png"], 3);
}
async function trace() {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch("https://www.cloudflare.com/cdn-cgi/trace?t=" + Date.now(), { cache: "no-store", signal: ctl.signal });
    const body = await r.text();
    return (body.match(/^(ip|loc|warp)=.*$/gm) || []).join(" ");
  } catch (e) { return "ошибка: " + e; } finally { clearTimeout(t); }
}
async function run(win) {
  await NetLoom.init();
  await log("без VPN: " + await trace());
  let failed = 0;
  for (const id of ["builtin:dpi", "builtin:warp"]) {
    await NetLoom.selectServer(id);
    NetLoom.setVpn(true);
    const start = Date.now();
    while (Date.now() - start < 150000 && !["connected", "error"].includes(NetLoom.vpn.status)) await sleep(500);
    const st = NetLoom.vpn.status;
    await log(id + ": " + st + (NetLoom.vpn.detail ? " · " + NetLoom.vpn.detail : "") + (NetLoom.vpn.error ? " · " + NetLoom.vpn.error : "") +
      " · " + Math.round((Date.now() - start) / 1000) + " с");
    if (st === "connected") {
      const t = await trace();
      await log("  через " + id + ": " + t);
      if (id === "builtin:warp" && !/warp=(on|plus)/.test(t)) failed++;
      if (id === "builtin:dpi" && /ошибка/.test(t)) failed++;
      // страница в браузере тоже открывается
      const tab = win.gBrowser.addTab("https://example.com/", { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() });
      win.gBrowser.selectedTab = tab;
      await sleep(8000);
      await log("  страница: " + tab.linkedBrowser.currentURI.spec + " · «" + tab.label + "»");
      if (!/Example Domain/.test(tab.label)) failed++;
    } else failed++;
    win.document.getElementById("netloom-vpn").click();
    await sleep(2500);
    shot("vpn-" + id.split(":")[1]);
    win.document.getElementById("netloom-vpn-panel").hidePopup();
    await NetLoom.setVpn(false);
    await sleep(1000);
  }
  await log(failed ? "ИТОГ: есть ошибки (" + failed + ")" : "ИТОГ: всё в порядке");
}
Services.obs.addObserver(function obs(win) {
  Services.obs.removeObserver(obs, "browser-delayed-startup-finished");
  setTimeout(() => run(win).catch(e => log("сбой проверки: " + e + "\n" + e.stack)).finally(() => {
    Services.startup.quit(Ci.nsIAppStartup.eForceQuit);
  }), 5000);
}, "browser-delayed-startup-finished");
JS
cp "$APP/netloom.cfg" "$TMP/netloom.cfg.bak"
echo 'try { ChromeUtils.importESModule("chrome://netloom/content/vpntest.sys.mjs"); } catch (e) { Components.utils.reportError(e); }' >> "$APP/netloom.cfg"

echo "==> Браузер"
export DISPLAY=:98
Xvfb :98 -screen 0 1366x860x24 >/dev/null 2>&1 &
XV=$!
sleep 2
PROFILE="$(mktemp -d)"
cat > "$PROFILE/user.js" <<'PREFS'
user_pref("netloom.primaryPassword.prompt", false);
user_pref("browser.dom.window.dump.enabled", true);
PREFS
rm -f "$OUT/result.txt"
NETLOOM_VPN_TEST="$OUT" timeout 600 "$BIN" --profile "$PROFILE" >"$OUT/vpn-console.txt" 2>&1
kill $XV 2>/dev/null
cp "$TMP/netloom.cfg.bak" "$APP/netloom.cfg"; rm -f "$APP/nlui/content/vpntest.sys.mjs"
echo "---- результат ----"
cat "$OUT/result.txt" 2>/dev/null || echo "нет результата"
echo "---- журнал NetLoom ----"
grep -a "NetLoom\|VPNTEST" "$OUT/vpn-console.txt" | tail -40
grep -q "ИТОГ: всё в порядке" "$OUT/result.txt" 2>/dev/null
