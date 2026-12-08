#!/usr/bin/env bash
# Проверка NetLoom для Android на эмуляторе: запуск, страница сайта, меню, настройки,
# блокировка опасного сайта. Снимки экрана — в папку shots/.
#   bash tools/android-smoke.sh <apk> <папка снимков>
set -uo pipefail
APK="$1"; SHOTS="$2"
PKG=io.github.uproxe.netloom
mkdir -p "$SHOTS"
shot() { adb exec-out screencap -p > "$SHOTS/$1.png"; echo "снимок $1"; }

# найти элемент на экране по id или тексту и нажать в его центр
tap() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
  adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  python3 - "$1" <<'PY' | { read -r x y && [ -n "$x" ] && adb shell input tap "$x" "$y" && echo "нажато: $1"; } || echo "не найдено: $1"
import re, sys, xml.etree.ElementTree as ET
want = sys.argv[1]
for n in ET.parse("/tmp/ui.xml").iter("node"):
    if n.get("resource-id", "").endswith(":id/" + want) or n.get("text") == want or n.get("content-desc") == want:
        a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds")))
        print((a + c) // 2, (b + d) // 2)
        break
PY
}

adb install -r "$APK" || exit 1
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS 2>/dev/null || true
adb logcat -c
adb shell am start -W -n $PKG/.MainActivity
sleep 25
shot 1-start

adb shell am start -W -a android.intent.action.VIEW -d "https://example.com/" -n $PKG/.MainActivity
sleep 15
shot 2-site

tap menu; sleep 2
shot 3-menu
tap "Настройки и VPN"; sleep 8
shot 4-settings
adb shell input swipe 500 1600 500 400 300; sleep 2
shot 5-settings-2

# опасный сайт из тестового списка (его добавляет проверка) — должна открыться страница предупреждения
adb shell am start -W -a android.intent.action.VIEW -d "https://danger-test.invalid/download/setup.exe" -n $PKG/.MainActivity
sleep 10
shot 6-site-2

tap vpn; sleep 4
shot 7-vpn
tap vpn; sleep 3   # выключить обратно

# страница ошибки: самоподписанный сертификат — своя страница с кнопкой «Всё равно открыть»
adb shell am start -W -a android.intent.action.VIEW -d "https://self-signed.badssl.com/" -n $PKG/.MainActivity
sleep 12
shot 8-cert-error
tap "Всё равно открыть"; sleep 2
shot 9-cert-confirm
tap "OK" ; tap "ОК"; sleep 10
shot 10-cert-opened

# сайт не найден
adb shell am start -W -a android.intent.action.VIEW -d "https://no-such-host.netloom.invalid/" -n $PKG/.MainActivity
sleep 10
shot 11-not-found

# загрузка файла: ход и готовый файл в меню «Загрузки»
adb shell am start -W -a android.intent.action.VIEW -d "https://github.com/Diniboy1123/usque/releases/download/v4.2.1/checksums.txt" -n $PKG/.MainActivity
sleep 15
tap menu; sleep 2
tap "Загрузки"; sleep 2
shot 12-downloads
adb shell input keyevent KEYCODE_BACK; sleep 1
adb shell ls -la /sdcard/Download/ 2>/dev/null | grep -i checksums && echo "файл в папке «Загрузки» — есть" || echo "::warning::файла в папке «Загрузки» нет"

# Cloudflare WARP: выбрать в настройках и включить VPN кнопкой на панели
tap menu; sleep 2
tap "Настройки и VPN"; sleep 8
tap "Cloudflare WARP"; sleep 2
# координаты элементов страницы от движка бывают сдвинуты на строку — проверяем, какой пункт выбран,
# и при промахе нажимаем на строку выше
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
python3 - <<'PY' | { read -r x y && [ -n "$x" ] && adb shell input tap "$x" "$y" && echo "повторное нажатие: $x $y"; } || true
import re, sys, xml.etree.ElementTree as ET
nodes = list(ET.parse("/tmp/ui.xml").iter("node"))
def box(n): return list(map(int, re.findall(r"\d+", n.get("bounds"))))
lab = {k: next((n for n in nodes if (n.get("text") or "").startswith(k)), None) for k in ("Cloudflare WARP", "Обход блокировок")}
radios = [n for n in nodes if n.get("checkable") == "true" and "Radio" in (n.get("class") or "")]
for n in radios: print("радио", n.get("bounds"), n.get("checked"), file=sys.stderr)
for k, n in lab.items(): print("пункт", k, n.get("bounds") if n is not None else None, file=sys.stderr)
w, d = lab["Cloudflare WARP"], lab["Обход блокировок"]
checked = [n for n in radios if n.get("checked") == "true"]
if w is not None and d is not None and checked:
    wy, dy = (box(w)[1] + box(w)[3]) // 2, (box(d)[1] + box(d)[3]) // 2
    cy = (box(checked[0])[1] + box(checked[0])[3]) // 2
    if abs(cy - dy) < abs(cy - wy):
        # элементы страницы движок отдаёт со сдвигом на верх своего окна (под панелью адреса)
        gv = next((n for n in nodes if "GeckoView" in (n.get("class") or "")), None)
        top = box(gv)[1] if gv is not None else 0
        print("окно движка", gv.get("bounds") if gv is not None else None, file=sys.stderr)
        x = (box(w)[0] + box(w)[2]) // 2
        print(x, wy - top if wy - top > top else wy - (dy - wy))
PY
sleep 2
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
python3 - <<'PY'
import xml.etree.ElementTree as ET
r = [n.get("checked") for n in ET.parse("/tmp/ui.xml").iter("node") if n.get("checkable") == "true" and "Radio" in (n.get("class") or "")]
print("выбран WARP" if r[:1] == ["true"] else "::warning::WARP не выбран: " + str(r))
PY
shot 13-warp-selected
adb shell input keyevent KEYCODE_BACK; sleep 2
tap vpn; sleep 45
tap menu; sleep 2
tap "Настройки и VPN"; sleep 8
shot 14-warp-status
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
grep -o 'text="[^"]*\(Подключ\|WARP\|Ошибка\)[^"]*"' /tmp/ui.xml | head -5 || true

echo "── журнал приложения ──"
adb logcat -d | grep -E "NetLoom|GeckoConsole|JavaScript Error|E GeckoView|AndroidRuntime|FATAL" | grep -v "^--" | tail -80
adb shell pidof $PKG >/dev/null && echo "приложение работает" || { echo "::error::приложение закрылось"; exit 1; }
