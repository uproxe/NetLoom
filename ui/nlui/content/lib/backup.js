/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

/*
 * NetLoom — перенос всех данных одним файлом (.netloom).
 *
 * Файл — JSON: открытая «шапка» (что это за файл, когда и откуда сохранён) и зашифрованное
 * содержимое. Ключ получается из пароля (PBKDF2-SHA256, 600 000 повторов, своя соль у каждого файла),
 * шифр — AES-256-GCM; шапка входит в проверку подлинности, подменить её незаметно нельзя.
 * Перед шифрованием содержимое сжимается (gzip).
 *
 * Содержимое (version 1):
 *   bookmarks: [{ root: 'toolbar'|'menu'|'unfiled'|'mobile', children: [узел] }]
 *              узел — { title, url } или { title, children: [узел] }
 *   history:   [{ url, title, last (мс), count }]
 *   logins:    [{ origin, formActionOrigin, httpRealm, username, password, usernameField, passwordField,
 *                 timeCreated, timePasswordChanged, timeLastUsed, timesUsed }]
 *   netloom:   настройки NetLoom: VPN-серверы, подписки, правила сайтов, блокировка рекламы и т. п.
 *   prefs:     { search: 'google'|'yandex'|имя, searchName, startup: 1|3, clearCookies, rfp }
 * Общая для компьютера и Android.
 */
(function (root) {
  'use strict';

  const FORMAT = 'netloom-backup';
  const VERSION = 1;
  const ITERATIONS = 600000;
  const ROOTS = ['toolbar', 'menu', 'unfiled', 'mobile'];
  const MIN_PASSWORD = 8;
  // настройки NetLoom, которые не переносятся: VPN включается на новом месте сам по себе,
  // а учётная запись WARP — своя у каждого устройства
  const SKIP_SETTINGS = ['vpn', 'warp'];

  function cryptoApi() {
    const c = root.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (!c || !c.subtle) throw new Error('Шифрование недоступно');
    return c;
  }

  // ───────── байты ─────────
  function utf8(s) { return new TextEncoder().encode(s); }
  function fromUtf8(b) { return new TextDecoder().decode(b); }
  function b64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(s) {
    const bin = atob(String(s || ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  async function pipe(bytes, stream) {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  }
  const canZip = typeof CompressionStream !== 'undefined' && typeof Response !== 'undefined' && typeof Blob !== 'undefined';

  async function deriveKey(password, salt, iterations) {
    const c = cryptoApi();
    const base = await c.subtle.importKey('raw', utf8(String(password).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return c.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: iterations },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  /** Открытая часть файла: по ней же проверяется подлинность */
  function headerOf(env) {
    return JSON.stringify({ format: env.format, version: env.version, created: env.created, from: env.from });
  }

  /** Зашифровать содержимое паролем: строка — содержимое файла .netloom */
  async function seal(payload, password, from) {
    if (String(password || '').length < MIN_PASSWORD) throw new Error('Пароль для файла — не короче ' + MIN_PASSWORD + ' символов');
    const c = cryptoApi();
    const salt = c.getRandomValues(new Uint8Array(16));
    const iv = c.getRandomValues(new Uint8Array(12));
    const env = { format: FORMAT, version: VERSION, created: new Date().toISOString(), from: from || {} };
    let data = utf8(JSON.stringify(Object.assign({ format: FORMAT, version: VERSION }, payload)));
    const zip = canZip ? 'gzip' : 'none';
    if (zip === 'gzip') data = await pipe(data, new CompressionStream('gzip'));
    const key = await deriveKey(password, salt, ITERATIONS);
    const ct = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: utf8(headerOf(env)) }, key, data));
    return JSON.stringify(Object.assign(env, {
      kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: b64(salt) },
      cipher: { name: 'AES-GCM', iv: b64(iv) },
      zip: zip,
      data: b64(ct)
    }));
  }

  /** Прочитать шапку файла без пароля: когда и откуда сохранён */
  function peek(text) {
    let env;
    try { env = JSON.parse(text); } catch (e) { env = null; }
    if (!env || env.format !== FORMAT || !env.data) throw new Error('Это не файл переноса NetLoom');
    if (env.version > VERSION) throw new Error('Файл сохранён более новой версией NetLoom — обновите браузер');
    return env;
  }

  /** Расшифровать файл паролем */
  async function unseal(text, password) {
    const env = peek(text);
    if (!env.kdf || env.kdf.name !== 'PBKDF2' || !env.cipher || env.cipher.name !== 'AES-GCM') throw new Error('Неизвестный способ шифрования');
    const key = await deriveKey(password, unb64(env.kdf.salt), env.kdf.iterations || ITERATIONS);
    let data;
    try {
      data = new Uint8Array(await cryptoApi().subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.cipher.iv), additionalData: utf8(headerOf(env)) },
        key, unb64(env.data)));
    } catch (e) {
      throw new Error('Неверный пароль или файл повреждён');
    }
    if (env.zip === 'gzip') {
      if (typeof DecompressionStream === 'undefined') throw new Error('Не получается распаковать файл');
      data = await pipe(data, new DecompressionStream('gzip'));
    }
    const payload = JSON.parse(fromUtf8(data));
    if (!payload || payload.format !== FORMAT) throw new Error('Это не файл переноса NetLoom');
    return payload;
  }

  // ───────── содержимое ─────────

  function countBookmarks(nodes) {
    let n = 0;
    (nodes || []).forEach(function (x) {
      if (x.url) n++;
      if (x.children) n += countBookmarks(x.children);
    });
    return n;
  }

  /** Сколько чего в файле */
  function summary(p) {
    const s = p.netloom || {};
    return {
      bookmarks: countBookmarks(p.bookmarks),
      history: (p.history || []).length,
      logins: (p.logins || []).length,
      servers: (s.servers || []).filter(function (x) { return !x.sub; }).length,
      subs: (s.subs || []).length,
      rules: (s.rules || []).length,
      settings: !!(p.netloom || p.prefs)
    };
  }

  /** Все закладки списком без папок (Android хранит закладки так) */
  function flattenBookmarks(roots) {
    const out = [];
    const seen = new Set();
    (function walk(nodes) {
      (nodes || []).forEach(function (x) {
        if (x.url && !seen.has(x.url)) { seen.add(x.url); out.push({ url: x.url, title: x.title || x.url }); }
        if (x.children) walk(x.children);
      });
    })(roots);
    return out;
  }

  /**
   * Объединить настройки NetLoom: свои серверы, подписки и правила добавляются к имеющимся
   * (без повторов), переключатели берутся из файла. Возвращает { settings, added }.
   */
  function mergeSettings(current, incoming) {
    const cur = JSON.parse(JSON.stringify(current || {}));
    const inc = incoming || {};
    const added = { servers: 0, subs: 0, rules: 0 };
    cur.servers = cur.servers || [];
    cur.subs = cur.subs || [];
    cur.rules = cur.rules || [];
    cur.allowlist = cur.allowlist || [];

    // подписки: такие же (по адресу) не дублируем — их серверы придут при обновлении подписки
    const subByUrl = new Map(cur.subs.map(function (s) { return [s.url, s]; }));
    const skipSub = new Set();
    (inc.subs || []).forEach(function (s) {
      if (!s || !s.url) return;
      if (subByUrl.has(s.url)) { skipSub.add(s.id); return; }
      cur.subs.push(s);
      subByUrl.set(s.url, s);
      added.subs++;
    });
    // серверы: по ссылке; у серверов подписок — только из новых подписок
    const links = new Set(cur.servers.map(function (s) { return s.link; }));
    const ids = new Set(cur.servers.map(function (s) { return s.id; }));
    const idMap = {};
    (inc.servers || []).forEach(function (s) {
      if (!s || !s.link || (s.sub && skipSub.has(s.sub))) return;
      const same = cur.servers.find(function (x) { return x.link === s.link; });
      if (same) { idMap[s.id] = same.id; return; }
      if (links.has(s.link)) return;
      const srv = Object.assign({}, s);
      if (ids.has(srv.id)) srv.id = srv.id + '-' + Math.random().toString(36).slice(2, 8);
      idMap[s.id] = srv.id;
      cur.servers.push(srv);
      links.add(srv.link);
      ids.add(srv.id);
      if (!srv.sub) added.servers++;
    });
    // правила сайтов: из файла главнее
    const rules = new Map(cur.rules.map(function (r) { return [r.host, r]; }));
    (inc.rules || []).forEach(function (r) {
      if (!r || !r.host) return;
      const before = rules.get(r.host);
      if (!before || before.mode !== r.mode) added.rules++;
      rules.set(r.host, { host: r.host, mode: r.mode });
    });
    cur.rules = Array.from(rules.values());
    cur.allowlist = Array.from(new Set(cur.allowlist.concat(inc.allowlist || [])));
    ['adblock', 'security', 'ruDirect'].forEach(function (k) {
      if (typeof inc[k] === 'boolean') cur[k] = inc[k];
    });
    // выбранный сервер — если здесь ещё не выбран
    if (!cur.activeServerId && inc.activeServerId) {
      const id = idMap[inc.activeServerId] || inc.activeServerId;
      if (/^builtin:/.test(id) || cur.servers.some(function (s) { return s.id === id; })) cur.activeServerId = id;
    }
    return { settings: cur, added: added };
  }

  /** Настройки NetLoom для файла: без того, что не переносится */
  function exportSettings(settings) {
    const out = JSON.parse(JSON.stringify(settings || {}));
    SKIP_SETTINGS.forEach(function (k) { delete out[k]; });
    return out;
  }

  /** Имя файла: NetLoom-перенос-2026-12-08.netloom */
  function fileName(date) {
    const d = date || new Date();
    const p = function (n) { return String(n).padStart(2, '0'); };
    return 'NetLoom-перенос-' + d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + '.netloom';
  }

  /** Подпись «откуда» для шапки файла */
  function platformName(id) {
    return { win: 'Windows', windows: 'Windows', macosx: 'macOS', mac: 'macOS', linux: 'Linux', android: 'Android' }[id] || id || '';
  }

  const api = {
    FORMAT: FORMAT, VERSION: VERSION, ITERATIONS: ITERATIONS, ROOTS: ROOTS, MIN_PASSWORD: MIN_PASSWORD,
    seal: seal, peek: peek, unseal: unseal, summary: summary, flattenBookmarks: flattenBookmarks,
    mergeSettings: mergeSettings, exportSettings: exportSettings, fileName: fileName, platformName: platformName
  };
  root.NCBackup = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
