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
  python3 - "$1" <<'PY' | { read -r x y && [ -n "$x" ] && adb shell input tap "$x" "$y" && echo "нажато: $1"; } || { echo "не найдено: $1"; return 1; }
import re, sys, xml.etree.ElementTree as ET
want = sys.argv[1]
for n in ET.parse("/tmp/ui.xml").iter("node"):
    if n.get("resource-id", "").endswith(":id/" + want) or n.get("text") == want or n.get("content-desc") == want:
        a, b, c, d = map(int, re.findall(r"\d+", n.get("bounds")))
        print((a + c) // 2, (b + d) // 2)
        break
PY
}

# нажать на элемент страницы (текст начинается с данного): координаты элементов страницы движок
# отдаёт со сдвигом на верх своего окна, а страница может ещё не отрисоваться — пробуем несколько раз
webtap() {
  for attempt in 1 2 3 4 5; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
    xy="$(python3 - "$1" <<'PY'
import re, sys, xml.etree.ElementTree as ET
want = sys.argv[1]
nodes = list(ET.parse("/tmp/ui.xml").iter("node"))
def box(n): return list(map(int, re.findall(r"\d+", n.get("bounds"))))
w = next((n for n in nodes if (n.get("text") or n.get("content-desc") or "").startswith(want)), None)
if w is not None:
    gv = next((n for n in nodes if (n.get("resource-id") or "").endswith(":id/gecko")), None)
    tb = next((n for n in nodes if (n.get("resource-id") or "").endswith(":id/toolbar")), None)
    top = box(gv)[1] if gv is not None else box(tb)[3] if tb is not None else 0
    b = box(w)
    y = (b[1] + b[3]) // 2
    print((b[0] + b[2]) // 2, y - top if y - top > top else y)
PY
)"
    if [ -n "$xy" ]; then adb shell input tap $xy; echo "нажато: $1 ($xy)"; return 0; fi
    sleep 2
  done
  echo "не найдено: $1"; return 1
}
# текст на экране (для журнала проверки)
screen_text() {
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  grep -o "text=\"[^\"]*\($1\)[^\"]*\"" /tmp/ui.xml | head -5 || true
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
tap "Добавить в закладки"; sleep 2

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

# перенос NetLoom: сохранить всё в файл, затем загрузить файл «с компьютера»
node tools/backup-sample.js /tmp/desktop.netloom && adb push /tmp/desktop.netloom /sdcard/Download/NetLoom-desktop-test.netloom
tap menu; sleep 2
tap "Настройки и VPN"; sleep 8
for i in 1 2 3 4 5 6 7; do adb shell input swipe 500 1800 500 300 200; sleep 1; done
webtap "Сохранить в файл"; sleep 3
adb shell input text "netloom-test"; adb shell input keyevent KEYCODE_TAB
adb shell input text "netloom-test"; adb shell input keyevent KEYCODE_ENTER
sleep 12
shot 13-transfer-export
screen_text "Сохранено\|Пароль\|Ошибка"
adb shell ls /sdcard/Download/ | grep -i "netloom" && echo "файл переноса в «Загрузках» — есть" || echo "::warning::файла переноса в «Загрузках» нет"
webtap "Готово"; sleep 2
webtap "Загрузить из файла"; sleep 5
shot 14-transfer-picker
tap "NetLoom-desktop-test.netloom" || { tap "Show roots"; sleep 2; tap "Downloads"; sleep 3; tap "NetLoom-desktop-test.netloom"; }
sleep 5
adb shell input text "netloom-test"; adb shell input keyevent KEYCODE_ENTER
sleep 8
shot 15-transfer-file
screen_text "Не переносятся\|Закладки\|Неверный"
webtap "Перенести"; sleep 5
shot 16-transfer-done
screen_text "Перенесено\|Нового"
adb shell input keyevent KEYCODE_BACK; sleep 2
tap menu; sleep 2
tap "Закладки"; sleep 2
shot 17-bookmarks
screen_text "Хабр\|Википедия\|NetLoom"
adb shell input keyevent KEYCODE_BACK; sleep 1

# Cloudflare WARP: выбрать в настройках и включить VPN кнопкой на панели
tap menu; sleep 2
tap "Настройки и VPN"; sleep 8
# выбрать WARP: координаты элементов страницы движок отдаёт со сдвигом на верх своего окна,
# а страница настроек может ещё не отрисоваться — пробуем несколько раз
for attempt in 1 2 3 4 5 6; do
  adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
  act="$(python3 - <<'PY'
import re, xml.etree.ElementTree as ET
nodes = list(ET.parse("/tmp/ui.xml").iter("node"))
def box(n): return list(map(int, re.findall(r"\d+", n.get("bounds"))))
w = next((n for n in nodes if (n.get("text") or "").startswith("Cloudflare WARP") and "Бесплатно" in (n.get("text") or "")), None)
radios = [n for n in nodes if n.get("checkable") == "true" and "Radio" in (n.get("class") or "")]
if w is None or not radios:
    print("wait")
elif radios[0].get("checked") == "true":
    print("ok")
else:
    gv = next((n for n in nodes if (n.get("resource-id") or "").endswith(":id/gecko")), None)
    tb = next((n for n in nodes if (n.get("resource-id") or "").endswith(":id/toolbar")), None)
    top = box(gv)[1] if gv is not None else box(tb)[3] if tb is not None else 0
    b = box(w)
    y = (b[1] + b[3]) // 2
    print("tap", (b[0] + b[2]) // 2, y - top if y - top > top else y)
PY
)"
  echo "попытка $attempt: $act"
  case "$act" in
    ok) echo "выбран WARP"; break ;;
    tap*) set -- $act; adb shell input tap "$2" "$3"; sleep 2 ;;
    *) sleep 3 ;;
  esac
done
shot 18-warp-selected
adb shell input keyevent KEYCODE_BACK; sleep 2
tap vpn; sleep 45
tap menu; sleep 2
tap "Настройки и VPN"; sleep 8
shot 19-warp-status
adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb pull /sdcard/ui.xml /tmp/ui.xml >/dev/null 2>&1
grep -o 'text="[^"]*\(Подключ\|WARP\|Ошибка\)[^"]*"' /tmp/ui.xml | head -5 || true

echo "── журнал приложения ──"
adb logcat -d | grep -E "NetLoom|GeckoConsole|JavaScript Error|E GeckoView|AndroidRuntime|FATAL" | grep -v "^--" | tail -80
adb shell pidof $PKG >/dev/null && echo "приложение работает" || { echo "::error::приложение закрылось"; exit 1; }
