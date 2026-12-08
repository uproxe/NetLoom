#!/usr/bin/env node
/* Файл переноса «как с компьютера» для проверки загрузки на Android:
 *   node tools/backup-sample.js <файл> [пароль]
 * Пароль по умолчанию — netloom-test. */
'use strict';
const fs = require('fs');
const path = require('path');
const NCBackup = require(path.join(__dirname, '..', 'ui', 'nlui', 'content', 'lib', 'backup.js'));

const now = Date.now();
const payload = {
  bookmarks: [
    { root: 'toolbar', children: [
      { title: 'Example', url: 'https://example.com/' },
      { title: 'Работа', children: [
        { title: 'NetLoom', url: 'https://github.com/uproxe/NetLoom' },
        { title: 'Хабр', url: 'https://habr.com/ru/' }
      ] }
    ] },
    { root: 'menu', children: [{ title: 'Википедия', url: 'https://ru.wikipedia.org/' }] }
  ],
  history: [
    { url: 'https://example.com/', title: 'Example', last: now - 3600e3, count: 3 },
    { url: 'https://habr.com/ru/', title: 'Хабр', last: now - 7200e3, count: 1 }
  ],
  logins: [
    { origin: 'https://example.com', formActionOrigin: 'https://example.com', httpRealm: null, username: 'test',
      password: 'секрет-123', usernameField: 'user', passwordField: 'pass', timeCreated: now, timePasswordChanged: now,
      timeLastUsed: now, timesUsed: 1 }
  ],
  netloom: {
    adblock: true, security: true, ruDirect: true,
    rules: [{ host: 'chatgpt.com', mode: 'vpn' }],
    allowlist: ['example.org'],
    servers: [{ id: 'sdesk1', name: 'Сервер с компьютера', proto: 'VLESS', address: '203.0.113.5', port: 443,
      link: 'vless://0b5a3c1e-1111-4222-8333-944455556666@203.0.113.5:443?security=tls&type=tcp#%D0%A1%D0%B5%D1%80%D0%B2%D0%B5%D1%80' }],
    subs: [],
    activeServerId: 'sdesk1'
  },
  prefs: { search: 'yandex', searchName: 'Яндекс', startup: 3, clearCookies: false, rfp: false }
};

(async function () {
  const out = process.argv[2];
  if (!out) { console.error('Укажите файл'); process.exit(2); }
  const text = await NCBackup.seal(payload, process.argv[3] || 'netloom-test', { app: 'NetLoom 1.1.0', platform: 'linux' });
  fs.writeFileSync(out, text);
  console.log('файл переноса: ' + out + ', ' + text.length + ' байт');
})().catch(function (e) { console.error(e); process.exit(1); });
