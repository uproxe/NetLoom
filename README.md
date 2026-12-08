# Проверка NetLoom

Коммит 50aecd6, 2026-12-08 12:32 UTC.

## Скорость (8 сайтов, Linux, одинаковые условия)

| Вариант | Запуск и загрузка 8 сайтов, сек процессора | Простой 30 с, % процессора | Память (PSS), МБ | Процессов |
|---|---|---|---|---|
| движок-без-NetLoom | 50.1 | 14 | 1669 | 23 |
| NetLoom | 27.3 | 7 | 1511 | 17 |

## VPN без своего сервера

```
без VPN: ip=3.42.157.52 loc=US warp=off
builtin:dpi: connected · 1 с
  через builtin:dpi: ip=3.42.157.52 loc=US warp=off
  страница: https://example.com/ · «Example Domain»
builtin:warp: connected · MASQUE (HTTP/2) · 15 с
  через builtin:warp: ip=2a09:bac5:b1bc:4aa::77:ae loc=US warp=on
  страница: https://example.com/ · «Example Domain»
ИТОГ: всё в порядке
```

## Компьютер

![](desktop/1-okno.png)
![](desktop/2-sait.png)
![](desktop/3-menu.png)
![](desktop/4-vpn.png)
![](desktop/5-privatnoe.png)
![](desktop/6-nastroiki.png)
![](desktop/7-nastroiki-niz.png)
![](desktop/8-opasnyi-sait.png)
![](desktop/vpn-dpi.png)
![](desktop/vpn-warp.png)

## Android

<img src="android/1-start.png" width="240">
<img src="android/10-cert-opened.png" width="240">
<img src="android/11-not-found.png" width="240">
<img src="android/12-downloads.png" width="240">
<img src="android/13-transfer-export.png" width="240">
<img src="android/14-transfer-picker.png" width="240">
<img src="android/15-transfer-file.png" width="240">
<img src="android/16-transfer-done.png" width="240">
<img src="android/17-bookmarks.png" width="240">
<img src="android/18-warp-selected.png" width="240">
<img src="android/19-warp-status.png" width="240">
<img src="android/2-site.png" width="240">
<img src="android/3-menu.png" width="240">
<img src="android/4-settings.png" width="240">
<img src="android/5-settings-2.png" width="240">
<img src="android/6-site-2.png" width="240">
<img src="android/7-vpn.png" width="240">
<img src="android/8-cert-error.png" width="240">
<img src="android/9-cert-confirm.png" width="240">
