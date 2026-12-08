/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */
"use strict";

const { NetLoom } = ChromeUtils.importESModule("chrome://netloom/content/NetLoomService.sys.mjs");
const lazy = {};
ChromeUtils.defineESModuleGetters(lazy, {
  AppConstants: "resource://gre/modules/AppConstants.sys.mjs",
  BookmarkHTMLUtils: "resource://gre/modules/BookmarkHTMLUtils.sys.mjs",
  LoginHelper: "resource://gre/modules/LoginHelper.sys.mjs",
  MigrationUtils: "resource:///modules/MigrationUtils.sys.mjs",
  PlacesUtils: "resource://gre/modules/PlacesUtils.sys.mjs",
});
ChromeUtils.defineLazyGetter(lazy, "ShellService", () => {
  try {
    return ChromeUtils.importESModule("moz-src:///browser/components/shell/ShellService.sys.mjs").ShellService;
  } catch (e) {
    return ChromeUtils.importESModule("resource:///modules/ShellService.sys.mjs").ShellService;
  }
});
/** Служба поиска движка (в новых версиях — отдельный модуль) */
function searchService() {
  try {
    return ChromeUtils.importESModule("moz-src:///toolkit/components/search/SearchService.sys.mjs").SearchService;
  } catch (e) {
    return typeof Services !== "undefined" ? Services.search : null;
  }
}


const $ = id => document.getElementById(id);
const topWin = () => window.browsingContext.topChromeWindow;

function el(tag, attrs = {}, children = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") e.textContent = v;
    else if (k === "class") e.className = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  children.forEach(c => c && e.append(c));
  return e;
}

const prefs = {
  bool(name, def = false) { return Services.prefs.getBoolPref(name, def); },
  setBool(name, v) { Services.prefs.setBoolPref(name, v); },
  int(name, def = 0) { return Services.prefs.getIntPref(name, def); },
};

function fmtBytes(n) {
  const u = ["Б", "КБ", "МБ", "ГБ", "ТБ"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (n >= 10 || i === 0 ? n.toFixed(0) : n.toFixed(1)) + " " + u[i];
}

// ═════════ Основное ═════════
async function renderGeneral() {
  try {
    const isDefault = lazy.ShellService.isDefaultBrowser(false, false);
    $("makeDefault").hidden = isDefault;
    $("defaultHint").textContent = isDefault ? "NetLoom — браузер по умолчанию" : "Ссылки из других программ будут открываться здесь";
  } catch (e) {
    $("defaultHint").textContent = "Недоступно в этой версии";
    $("makeDefault").disabled = true;
  }

  const search = searchService();
  const engines = await search.getVisibleEngines();
  const current = await search.getDefault();
  const sel = $("engine");
  sel.textContent = "";
  for (const e of engines) {
    const o = el("option", { value: e.name, text: e.name });
    o.selected = e.name === current?.name;
    sel.append(o);
  }
  $("startup").value = String(prefs.int("browser.startup.page", 3) === 3 ? 3 : 1);
}

$("makeDefault").addEventListener("click", async () => {
  try {
    await lazy.ShellService.setDefaultBrowser(false);
    setTimeout(renderGeneral, 1500);
  } catch (e) {
    if (Services.appinfo.OS === "WINNT") {
      // откроем системные настройки: там NetLoom можно выбрать браузером по умолчанию
      try {
        const exe = Services.dirsvc.get("WinD", Ci.nsIFile);
        exe.append("explorer.exe");
        const proc = Cc["@mozilla.org/process/util;1"].createInstance(Ci.nsIProcess);
        proc.init(exe);
        proc.run(false, ["ms-settings:defaultapps?registeredAppUser=NetLoom"], 1);
        $("defaultHint").textContent = "В открывшемся окне Windows выберите NetLoom.";
        return;
      } catch (e2) { /* ниже — подсказка */ }
      $("defaultHint").textContent = "Откройте «Параметры Windows → Приложения → Приложения по умолчанию» и выберите NetLoom.";
    } else if (Services.appinfo.OS === "Darwin") {
      $("defaultHint").textContent = "Откройте «Системные настройки → Рабочий стол и Dock → Веб-браузер по умолчанию» и выберите NetLoom.";
    } else {
      $("defaultHint").textContent = "Не получилось. Выберите NetLoom в настройках системы: «Приложения по умолчанию → Веб-браузер».";
    }
  }
});
$("engine").addEventListener("change", async e => {
  const search = searchService();
  const engine = search.getEngineByName(e.target.value);
  const reason = search.CHANGE_REASON?.USER ?? Ci.nsISearchService?.CHANGE_REASON_USER;
  if (engine) await search.setDefault(engine, reason);
});
$("startup").addEventListener("change", e => Services.prefs.setIntPref("browser.startup.page", +e.target.value));

// ═════════ Приватность ═════════
const CLEAR_ON = {
  "privacy.sanitize.sanitizeOnShutdown": true,
  "privacy.clearOnShutdown_v2.cookiesAndStorage": true,
  "privacy.clearOnShutdown.cookies": true,
  "privacy.clearOnShutdown.offlineApps": true,
  "privacy.clearOnShutdown.sessions": true,
  // историю и загрузки не трогаем
  "privacy.clearOnShutdown_v2.historyFormDataAndDownloads": false,
  "privacy.clearOnShutdown_v2.browsingHistoryAndDownloads": false,
  "privacy.clearOnShutdown_v2.formdata": false,
  "privacy.clearOnShutdown_v2.siteSettings": false,
  "privacy.clearOnShutdown.history": false,
  "privacy.clearOnShutdown.downloads": false,
  "privacy.clearOnShutdown.formdata": false,
  "privacy.clearOnShutdown.siteSettings": false,
};

function primaryPasswordSet() {
  try {
    return lazy.LoginHelper.isPrimaryPasswordSet();
  } catch (e) {
    console.error("NetLoom: мастер-пароль", e);
    return false;
  }
}

function renderPrivacy() {
  const pp = primaryPasswordSet();
  $("ppStatus").textContent = pp ? "Включён" : "Не задан";
  $("ppStatus").className = "status-text " + (pp ? "on" : "off");
  $("ppChange").textContent = pp ? "Изменить" : "Задать";
  $("adblock").checked = !!NetLoom.settings?.adblock;
  $("clearCookies").checked = prefs.bool("privacy.sanitize.sanitizeOnShutdown") && prefs.bool("privacy.clearOnShutdown_v2.cookiesAndStorage", prefs.bool("privacy.clearOnShutdown.cookies"));
  $("rfp").checked = prefs.bool("privacy.resistFingerprinting");
  $("safebrowsing").checked = NetLoom.settings?.security !== false;
}

$("ppChange").addEventListener("click", async () => {
  try {
    await topWin().NetLoomUI.changePrimaryPassword();
  } catch (e) {
    console.error("NetLoom: мастер-пароль", e);
  }
  renderPrivacy();
});
$("adblock").addEventListener("change", e => NetLoom.setAdblock(e.target.checked));
function setClearCookies(on) {
  if (on) for (const [k, v] of Object.entries(CLEAR_ON)) prefs.setBool(k, v);
  else prefs.setBool("privacy.sanitize.sanitizeOnShutdown", false);
}
$("clearCookies").addEventListener("change", e => setClearCookies(e.target.checked));
$("rfp").addEventListener("change", e => prefs.setBool("privacy.resistFingerprinting", e.target.checked));
$("safebrowsing").addEventListener("change", e => NetLoom.setSecurity(e.target.checked));

// ═════════ VPN и прокси ═════════
function renderVpn() {
  const s = NetLoom.settings;
  if (!s) return;

  const sl = $("serverList");
  sl.textContent = "";
  // без своего сервера: Cloudflare WARP и «Обход блокировок»
  for (const b of Object.values(NetLoom.builtins)) {
    sl.append(el("div", { class: "item" + (b.id === s.activeServerId ? " active" : "") }, [
      el("span", { class: "tag", text: b.proto }),
      el("span", { class: "name", text: b.name }),
      el("span", { class: "muted", text: b.info }),
      b.id === s.activeServerId ? null : el("button", { class: "btn", text: "Выбрать", onclick: () => NetLoom.selectServer(b.id) }),
      b.id === "builtin:warp" && s.warp && (s.warp.masque || s.warp.wg)
        ? el("button", { class: "btn", text: "Новая регистрация", title: "При следующем подключении WARP зарегистрирует устройство заново", onclick: () => NetLoom.resetWarp() })
        : null,
    ]));
  }
  if (!s.servers.length) sl.append(el("div", { class: "empty", text: "Своих серверов пока нет" }));
  for (const srv of s.servers) {
    const sub = srv.sub ? s.subs.find(x => x.id === srv.sub) : null;
    const ping = NetLoom.pings[srv.id];
    sl.append(el("div", { class: "item" + (srv.id === s.activeServerId ? " active" : "") }, [
      el("span", { class: "tag", text: srv.proto }),
      el("span", { class: "name", text: srv.name, title: srv.address + ":" + srv.port }),
      el("span", { class: "muted", text: [ping === undefined ? "" : ping < 0 ? "нет ответа" : ping + " мс", sub ? sub.name : ""].filter(Boolean).join(" · ") }),
      srv.id === s.activeServerId ? null : el("button", { class: "btn", text: "Выбрать", onclick: () => NetLoom.selectServer(srv.id) }),
      srv.sub ? null : el("button", { class: "icon-x", text: "×", "aria-label": "Удалить сервер " + srv.name, onclick: () => NetLoom.removeServer(srv.id) }),
    ]));
  }

  const ul = $("subList");
  ul.textContent = "";
  if (!s.subs.length) ul.append(el("div", { class: "empty", text: "Подписок пока нет" }));
  for (const sub of s.subs) {
    const meta = [s.servers.filter(x => x.sub === sub.id).length + " серв."];
    if (sub.info?.total) meta.push(fmtBytes(sub.info.upload + sub.info.download) + " из " + fmtBytes(sub.info.total));
    if (sub.info?.expire) meta.push("до " + new Date(sub.info.expire * 1000).toLocaleDateString("ru-RU"));
    if (sub.error) meta.push("ошибка: " + sub.error);
    ul.append(el("div", { class: "item" }, [
      el("span", { class: "name", text: sub.name, title: sub.url }),
      el("span", { class: sub.error ? "err" : "muted", text: meta.join(" · ") }),
      el("button", { class: "btn", text: "Обновить", onclick: ev => { ev.target.disabled = true; NetLoom.refreshSub(sub); } }),
      el("button", { class: "icon-x", text: "×", "aria-label": "Удалить подписку " + sub.name, onclick: () => NetLoom.removeSub(sub.id) }),
    ]));
  }

  $("ruDirect").checked = s.ruDirect;

  const rl = $("ruleList");
  rl.textContent = "";
  for (const r of s.rules) {
    rl.append(el("div", { class: "item" }, [
      el("span", { class: "name", text: r.host }),
      el("span", { class: "mode " + r.mode, text: r.mode === "vpn" ? "Через VPN" : "Напрямую" }),
      el("button", { class: "icon-x", text: "×", "aria-label": "Удалить правило " + r.host, onclick: () => NetLoom.setRule(r.host, "auto") }),
    ]));
  }
}

$("addBtn").addEventListener("click", async () => {
  const text = $("addText").value.trim();
  if (!text) return;
  $("addBtn").disabled = true;
  $("addResult").textContent = "Добавляю…";
  try {
    const r = await NetLoom.addInput(text);
    $("addResult").textContent = [r.added ? "Добавлено: " + r.added : "", r.errors.join("; ")].filter(Boolean).join(". ");
    if (r.added && !r.errors.length) $("addText").value = "";
  } finally {
    $("addBtn").disabled = false;
  }
});
$("pingBtn").addEventListener("click", async () => {
  $("pingBtn").disabled = true;
  try { await NetLoom.pingAll(); } finally { $("pingBtn").disabled = false; }
});
$("ruDirect").addEventListener("change", e => NetLoom.setRuDirect(e.target.checked));
$("ruleAdd").addEventListener("click", () => {
  $("ruleErr").textContent = "";
  try {
    NetLoom.setRule($("ruleHost").value, $("ruleMode").value);
    $("ruleHost").value = "";
  } catch (e) {
    $("ruleErr").textContent = e.message;
  }
});
$("ruleHost").addEventListener("keydown", e => { if (e.key === "Enter") $("ruleAdd").click(); });

// ═════════ Импорт и экспорт ═════════
function showWizard() {
  lazy.MigrationUtils.showMigrationWizard(topWin(), {
    entrypoint: lazy.MigrationUtils.MIGRATION_ENTRYPOINTS?.PREFERENCES,
  });
}
document.querySelectorAll("[data-wizard]").forEach(b => b.addEventListener("click", showWizard));

/** Закладки Яндекс Браузера (Chromium-формат) */
/** Папки профилей Яндекс Браузера на Windows, macOS и Linux */
function yandexUserDataDirs() {
  const home = Services.dirsvc.get("Home", Ci.nsIFile).path;
  switch (Services.appinfo.OS) {
    case "WINNT":
      return [PathUtils.join(Services.dirsvc.get("LocalAppData", Ci.nsIFile).path, "Yandex", "YandexBrowser", "User Data")];
    case "Darwin":
      return [PathUtils.join(home, "Library", "Application Support", "Yandex", "YandexBrowser")];
    default:
      return [PathUtils.join(home, ".config", "yandex-browser"), PathUtils.join(home, ".config", "yandex-browser-beta")];
  }
}

async function importYandex() {
  let file = null;
  for (const userData of yandexUserDataDirs()) {
    for (const name of ["Default", "Profile 1", "Profile 2"]) {
      const p = PathUtils.join(userData, name, "Bookmarks");
      if (await IOUtils.exists(p)) { file = p; break; }
    }
    if (file) break;
  }
  if (!file) throw new Error("Яндекс Браузер не найден на этом компьютере");
  const data = await IOUtils.readJSON(file);
  const { PlacesUtils } = lazy;
  let count = 0;
  const convert = node => {
    if (node.type === "url") {
      if (!/^(https?|ftp|file):/i.test(node.url || "")) return null;
      count++;
      return { url: node.url, title: node.name || node.url };
    }
    if (node.type === "folder") {
      return { type: PlacesUtils.bookmarks.TYPE_FOLDER, title: node.name || "Папка", children: (node.children || []).map(convert).filter(Boolean) };
    }
    return null;
  };
  const roots = data.roots || {};
  const children = [];
  for (const [key, title] of [["bookmark_bar", "Панель закладок"], ["other", "Другие закладки"], ["synced", "Мобильные"]]) {
    if (roots[key]?.children?.length) {
      children.push({ type: PlacesUtils.bookmarks.TYPE_FOLDER, title, children: roots[key].children.map(convert).filter(Boolean) });
    }
  }
  if (!count) throw new Error("В Яндекс Браузере нет закладок");
  await PlacesUtils.bookmarks.insertTree({
    guid: PlacesUtils.bookmarks.menuGuid,
    children: [{ type: PlacesUtils.bookmarks.TYPE_FOLDER, title: "Из Яндекс Браузера", children }],
  });
  return count;
}

$("impYandex").addEventListener("click", async () => {
  $("impResult").textContent = "Переношу закладки…";
  try {
    const n = await importYandex();
    $("impResult").textContent = "Перенесено закладок: " + n + " (папка «Из Яндекс Браузера» в меню закладок). Пароли из Яндекс Браузера пока переносятся через файл CSV.";
  } catch (e) {
    $("impResult").textContent = e.message;
  }
});

$("expBookmarks").addEventListener("click", async () => {
  const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  fp.init(window.browsingContext, "Экспорт закладок", Ci.nsIFilePicker.modeSave);
  fp.appendFilters(Ci.nsIFilePicker.filterHTML);
  fp.defaultString = "закладки-netloom.html";
  const res = await new Promise(r => fp.open(r));
  if (res === Ci.nsIFilePicker.returnOK || res === Ci.nsIFilePicker.returnReplace) {
    await lazy.BookmarkHTMLUtils.exportToFile(fp.file.path);
    $("impResult").textContent = "Закладки сохранены: " + fp.file.path;
  }
});
$("expPasswords").addEventListener("click", () => {
  lazy.LoginHelper.openPasswordManager(topWin(), { entryPoint: "preferences" });
  $("impResult").textContent = "В открывшемся окне паролей: меню «⋯» → «Экспорт паролей».";
});

// ═════════ Перенос NetLoom целиком (файл .netloom под паролем) ═════════
const BK_ROOTS = { toolbar: "toolbar_____", menu: "menu________", unfiled: "unfiled_____", mobile: "mobile______" };
const BK_WHAT = [
  ["bookmarks", "Закладки"],
  ["history", "История"],
  ["logins", "Пароли"],
  ["settings", "VPN и настройки"],
];
const bkPanel = $("bkPanel");
const validUrl = u => {
  try {
    return /^(https?|ftp|file):$/.test(new URL(u).protocol);
  } catch (e) {
    return false;
  }
};
/** Версия NetLoom (кладётся при сборке в version.txt) */
let nlVersionCache = null;
async function nlVersion() {
  if (nlVersionCache === null) {
    try {
      nlVersionCache = (await (await fetch("chrome://netloom/content/version.txt")).text()).trim();
    } catch (e) {
      nlVersionCache = "";
    }
  }
  return nlVersionCache;
}
const plural = (n, one, few, many) => n + " " + (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);

function bkShow(children) {
  bkPanel.textContent = "";
  children.forEach(c => c && bkPanel.append(c));
  bkPanel.hidden = false;
}
function bkMsg(text, ok) {
  const m = $("bkMsg");
  if (m) {
    m.textContent = text;
    m.className = "note " + (ok ? "done" : "err");
  }
}
function bkChecks(counts) {
  return el("div", { class: "what" }, BK_WHAT.map(([k, title]) => {
    const n = counts[k];
    const box = el("input", { type: "checkbox", "data-what": k });
    box.checked = n !== 0;
    box.disabled = n === 0;
    return el("label", { class: n === 0 ? "off" : "" }, [box, el("span", { text: title }), typeof n === "number" ? el("span", { class: "n", text: String(n) }) : null]);
  }));
}
function bkSelected() {
  const what = {};
  bkPanel.querySelectorAll("[data-what]").forEach(b => (what[b.dataset.what] = b.checked && !b.disabled));
  return what;
}
async function bkPick(mode) {
  const fp = Cc["@mozilla.org/filepicker;1"].createInstance(Ci.nsIFilePicker);
  fp.init(window.browsingContext, mode === "save" ? "Сохранить перенос NetLoom" : "Файл переноса NetLoom", mode === "save" ? Ci.nsIFilePicker.modeSave : Ci.nsIFilePicker.modeOpen);
  fp.appendFilter("Перенос NetLoom", "*.netloom");
  fp.appendFilters(Ci.nsIFilePicker.filterAll);
  if (mode === "save") fp.defaultString = NCBackup.fileName();
  const res = await new Promise(r => fp.open(r));
  return res === Ci.nsIFilePicker.returnOK || res === Ci.nsIFilePicker.returnReplace ? fp.file.path : null;
}

/** Сколько чего есть в этом браузере */
async function bkCounts() {
  const P = lazy.PlacesUtils;
  const db = await P.promiseDBConnection();
  const one = async sql => (await db.execute(sql))[0].getResultByIndex(0);
  return {
    bookmarks: await one("SELECT count(*) FROM moz_bookmarks b JOIN moz_places h ON h.id = b.fk WHERE b.type = 1 AND substr(h.url, 1, 6) <> 'place:'"),
    history: await one("SELECT count(*) FROM moz_places WHERE visit_count > 0 AND hidden = 0 AND last_visit_date NOT NULL"),
    logins: await Services.logins.countLoginsAsync("", "", ""),
    settings: undefined,
  };
}

/** Собрать данные для файла */
async function bkCollect(what) {
  const P = lazy.PlacesUtils;
  const out = {};
  if (what.logins && primaryPasswordSet()) {
    // выгрузить пароли можно, только введя мастер-пароль ещё раз (как при показе паролей)
    const token = Cc["@mozilla.org/security/internalkeytoken;1"].createInstance(Ci.nsIPKCS11Token);
    token.logout();
    try {
      token.login();
    } catch (e) {
      // отказ от ввода
    }
    if (!token.isLoggedIn) throw new Error("Чтобы сохранить пароли, введите мастер-пароль NetLoom");
  }
  if (what.bookmarks) {
    const tree = await P.promiseBookmarksTree(P.bookmarks.rootGuid);
    const conv = nodes =>
      (nodes || [])
        .map(n => {
          if (n.type === P.TYPE_X_MOZ_PLACE_CONTAINER) return { title: n.title || "", children: conv(n.children) };
          if (n.type === P.TYPE_X_MOZ_PLACE && n.uri && validUrl(n.uri)) return { title: n.title || "", url: n.uri };
          return null;
        })
        .filter(Boolean);
    out.bookmarks = Object.entries(BK_ROOTS)
      .map(([root, guid]) => ({ root, children: conv((tree.children || []).find(c => c.guid === guid)?.children) }))
      .filter(r => r.children.length);
  }
  if (what.history) {
    const db = await P.promiseDBConnection();
    const rows = await db.execute(
      "SELECT url, title, last_visit_date, visit_count FROM moz_places WHERE visit_count > 0 AND hidden = 0 " +
        "AND last_visit_date NOT NULL ORDER BY last_visit_date DESC LIMIT 50000"
    );
    out.history = rows
      .map(r => ({
        url: r.getResultByName("url"),
        title: r.getResultByName("title") || "",
        last: Math.floor(r.getResultByName("last_visit_date") / 1000),
        count: r.getResultByName("visit_count"),
      }))
      .filter(h => validUrl(h.url));
  }
  if (what.logins) {
    out.logins = (await Services.logins.getAllLogins()).map(l => {
      l.QueryInterface(Ci.nsILoginMetaInfo);
      return {
        origin: l.origin, formActionOrigin: l.formActionOrigin, httpRealm: l.httpRealm,
        username: l.username, password: l.password, usernameField: l.usernameField, passwordField: l.passwordField,
        timeCreated: l.timeCreated, timePasswordChanged: l.timePasswordChanged, timeLastUsed: l.timeLastUsed, timesUsed: l.timesUsed,
      };
    });
  }
  if (what.settings) {
    out.netloom = NetLoom.exportSettings();
    const engine = await searchService().getDefault();
    const name = engine?.name || "";
    out.prefs = {
      search: /яндекс|yandex/i.test(name) ? "yandex" : /google/i.test(name) ? "google" : /duckduckgo/i.test(name) ? "duckduckgo" : "",
      searchName: name,
      startup: prefs.int("browser.startup.page", 3) === 3 ? 3 : 1,
      clearCookies: $("clearCookies").checked,
      rfp: prefs.bool("privacy.resistFingerprinting"),
    };
  }
  return out;
}

async function bkImportBookmarks(roots) {
  const P = lazy.PlacesUtils;
  let added = 0;
  const build = n => ({
    type: P.bookmarks.TYPE_FOLDER,
    title: String(n.title || "Папка"),
    children: (n.children || [])
      .map(c => (c.children ? build(c) : c.url && validUrl(c.url) ? (added++, { url: c.url, title: String(c.title || "") }) : null))
      .filter(Boolean),
  });
  // папки с тем же названием объединяются, закладки с тем же адресом в папке не повторяются
  async function merge(parentGuid, nodes) {
    const tree = await P.promiseBookmarksTree(parentGuid).catch(() => null);
    const existing = tree?.children || [];
    const urls = new Set(existing.filter(n => n.uri).map(n => n.uri));
    const folders = new Map(existing.filter(n => n.type === P.TYPE_X_MOZ_PLACE_CONTAINER).map(n => [n.title || "", n.guid]));
    const fresh = [];
    for (const n of nodes || []) {
      if (n.children) {
        const guid = folders.get(n.title || "");
        if (guid) await merge(guid, n.children);
        else fresh.push(build(n));
      } else if (n.url && validUrl(n.url) && !urls.has(n.url)) {
        urls.add(n.url);
        fresh.push({ url: n.url, title: String(n.title || "") });
        added++;
      }
    }
    if (fresh.length) await P.bookmarks.insertTree({ guid: parentGuid, children: fresh });
  }
  for (const r of roots || []) {
    if (BK_ROOTS[r.root]) await merge(BK_ROOTS[r.root], r.children);
  }
  return added;
}

async function bkImportHistory(list) {
  const P = lazy.PlacesUtils;
  // уже посещённые здесь адреса не трогаем — повторная загрузка ничего не удвоит
  const db = await P.promiseDBConnection();
  const known = new Set((await db.execute("SELECT url FROM moz_places WHERE visit_count > 0")).map(r => r.getResultByIndex(0)));
  const items = (list || [])
    .filter(h => h.url && validUrl(h.url) && !known.has(h.url))
    .map(h => ({ url: h.url, title: h.title || undefined, visits: [{ date: new Date(h.last || Date.now()), transition: P.history.TRANSITIONS.LINK }] }));
  let added = 0;
  for (let i = 0; i < items.length; i += 500) {
    const chunk = items.slice(i, i + 500);
    try {
      await P.history.insertMany(chunk);
      added += chunk.length;
    } catch (e) {
      console.error("NetLoom: история", e);
    }
  }
  return added;
}

async function bkImportLogins(list) {
  const data = (list || [])
    .filter(l => l.origin && l.password)
    .map(l => ({
      origin: l.origin, formActionOrigin: l.formActionOrigin ?? null, httpRealm: l.httpRealm ?? null,
      username: l.username || "", password: l.password, usernameElement: l.usernameField || "", passwordElement: l.passwordField || "",
      timeCreated: l.timeCreated, timePasswordChanged: l.timePasswordChanged, timeLastUsed: l.timeLastUsed, timesUsed: l.timesUsed,
    }));
  if (!data.length) return { added: 0, modified: 0 };
  const summary = await lazy.LoginHelper.maybeImportLogins(data);
  return {
    added: summary.filter(x => x.result === "added").length,
    modified: summary.filter(x => x.result === "modified").length,
  };
}

async function bkImportPrefs(p) {
  if (!p) return;
  const search = searchService();
  if (p.searchName || p.search) {
    const engines = await search.getVisibleEngines();
    const e =
      engines.find(x => x.name === p.searchName) ||
      engines.find(x => ({ yandex: /яндекс|yandex/i, google: /google/i, duckduckgo: /duckduckgo/i })[p.search]?.test(x.name));
    const reason = search.CHANGE_REASON?.USER ?? Ci.nsISearchService?.CHANGE_REASON_USER;
    if (e) await search.setDefault(e, reason);
  }
  if (p.startup === 1 || p.startup === 3) Services.prefs.setIntPref("browser.startup.page", p.startup);
  if (typeof p.clearCookies === "boolean") setClearCookies(p.clearCookies);
  if (typeof p.rfp === "boolean") prefs.setBool("privacy.resistFingerprinting", p.rfp);
}

// сохранить в файл
$("bkExport").addEventListener("click", async () => {
  const counts = await bkCounts().catch(() => ({}));
  const pass = el("input", { type: "password", placeholder: "Пароль для файла — не короче " + NCBackup.MIN_PASSWORD + " символов", autocomplete: "new-password" });
  const pass2 = el("input", { type: "password", placeholder: "Пароль ещё раз", autocomplete: "new-password" });
  const go = el("button", { class: "btn primary", text: "Сохранить…" });
  bkShow([
    el("div", { class: "sub-title", text: "Что сохранить" }),
    bkChecks(counts),
    el("div", { class: "fields" }, [pass, pass2]),
    el("div", { class: "muted note", text: "Без этого пароля файл не открыть — запомните его. Храните файл в надёжном месте: в нём ваши пароли и ключи VPN." }),
    el("div", { class: "row tight" }, [go, el("button", { class: "btn", text: "Отмена", onclick: () => (bkPanel.hidden = true) })]),
    el("div", { id: "bkMsg", class: "note" }),
  ]);
  pass.focus();
  go.addEventListener("click", async () => {
    const what = bkSelected();
    if (!Object.values(what).some(Boolean)) return bkMsg("Отметьте, что сохранить");
    if (pass.value.length < NCBackup.MIN_PASSWORD) return bkMsg("Пароль для файла — не короче " + NCBackup.MIN_PASSWORD + " символов");
    if (pass.value !== pass2.value) return bkMsg("Пароли не совпадают");
    go.disabled = true;
    try {
      bkMsg("Собираю данные…", true);
      const payload = await bkCollect(what);
      const path = await bkPick("save");
      if (!path) return bkMsg("");
      bkMsg("Шифрую…", true);
      const text = await NCBackup.seal(payload, pass.value, {
        app: ("NetLoom " + (await nlVersion())).trim(),
        platform: lazy.AppConstants.platform,
      });
      await IOUtils.writeUTF8(path.endsWith(".netloom") ? path : path + ".netloom", text);
      const s = NCBackup.summary(payload);
      bkMsg(
        "Сохранено: " + [
          what.bookmarks && plural(s.bookmarks, "закладка", "закладки", "закладок"),
          what.history && plural(s.history, "запись истории", "записи истории", "записей истории"),
          what.logins && plural(s.logins, "пароль", "пароля", "паролей"),
          what.settings && "VPN и настройки",
        ].filter(Boolean).join(", ") + ". Чтобы перенести, откройте этот файл в настройках NetLoom на другом устройстве.",
        true
      );
      pass.value = pass2.value = "";
    } catch (e) {
      bkMsg(e.message);
    } finally {
      go.disabled = false;
    }
  });
});

// загрузить из файла
$("bkImport").addEventListener("click", async () => {
  const path = await bkPick("open");
  if (!path) return;
  let text, env;
  try {
    text = await IOUtils.readUTF8(path);
    env = NCBackup.peek(text);
  } catch (e) {
    bkShow([el("div", { class: "err note", text: e.name === "NotFoundError" ? "Файл не найден" : e.message })]);
    return;
  }
  const when = new Date(env.created).toLocaleString("ru-RU", { dateStyle: "long", timeStyle: "short" });
  const from = [env.from?.app, NCBackup.platformName(env.from?.platform)].filter(Boolean).join(", ");
  const pass = el("input", { type: "password", placeholder: "Пароль от файла", autocomplete: "off" });
  const open = el("button", { class: "btn primary", text: "Открыть" });
  bkShow([
    el("div", { class: "sub-title", text: "Файл сохранён " + when + (from ? " · " + from : "") }),
    el("div", { class: "row tight" }, [pass, open, el("button", { class: "btn", text: "Отмена", onclick: () => (bkPanel.hidden = true) })]),
    el("div", { id: "bkMsg", class: "note" }),
  ]);
  pass.focus();
  pass.addEventListener("keydown", e => e.key === "Enter" && open.click());
  open.addEventListener("click", async () => {
    open.disabled = true;
    let payload;
    try {
      bkMsg("Расшифровываю…", true);
      payload = await NCBackup.unseal(text, pass.value);
    } catch (e) {
      open.disabled = false;
      return bkMsg(e.message);
    }
    const s = NCBackup.summary(payload);
    const counts = { bookmarks: s.bookmarks, history: s.history, logins: s.logins, settings: s.settings ? undefined : 0 };
    const go = el("button", { class: "btn primary", text: "Перенести" });
    bkShow([
      el("div", { class: "sub-title", text: "Что перенести из файла" }),
      bkChecks(counts),
      el("div", { class: "muted note", text: "Ничего не удаляется: закладки, пароли и серверы добавляются к тем, что уже есть, повторы пропускаются. Настройки и правила сайтов берутся из файла." }),
      el("div", { class: "row tight" }, [go, el("button", { class: "btn", text: "Отмена", onclick: () => (bkPanel.hidden = true) })]),
      el("div", { id: "bkMsg", class: "note" }),
    ]);
    go.addEventListener("click", async () => {
      const what = bkSelected();
      if (!Object.values(what).some(Boolean)) return bkMsg("Отметьте, что перенести");
      go.disabled = true;
      const done = [];
      try {
        if (what.bookmarks) {
          bkMsg("Переношу закладки…", true);
          done.push(plural(await bkImportBookmarks(payload.bookmarks), "закладка", "закладки", "закладок"));
        }
        if (what.history) {
          bkMsg("Переношу историю…", true);
          done.push(plural(await bkImportHistory(payload.history), "запись истории", "записи истории", "записей истории"));
        }
        if (what.logins) {
          bkMsg("Переношу пароли…", true);
          const r = await bkImportLogins(payload.logins);
          done.push(plural(r.added, "пароль", "пароля", "паролей") + (r.modified ? " (ещё " + r.modified + " обновлено)" : ""));
        }
        if (what.settings) {
          const a = await NetLoom.importSettings(payload.netloom || {});
          await bkImportPrefs(payload.prefs);
          done.push(
            "VPN-серверов: " + a.servers + (a.subs ? ", подписок: " + a.subs : "") + (a.rules ? ", правил сайтов: " + a.rules : "") + ", настройки"
          );
        }
        bkMsg("Перенесено: " + done.join("; ") + ".", true);
        renderAll();
        renderGeneral();
      } catch (e) {
        bkMsg((done.length ? "Перенесено: " + done.join("; ") + ". " : "") + "Ошибка: " + e.message);
      } finally {
        go.disabled = false;
      }
    });
  });
});

// ═════════ Фильтры ═════════
function renderFilters() {
  const st = NetLoom.engineStats;
  if (st) {
    $("filterStats").textContent = "Сетевых правил: " + st.network.toLocaleString("ru-RU") +
      " · скрытие элементов: " + (st.cosmeticGeneric + st.cosmeticSpecific).toLocaleString("ru-RU");
  }
  const al = $("allowList");
  al.textContent = "";
  const allow = NetLoom.settings?.allowlist || [];
  for (const host of allow) {
    al.append(el("div", { class: "item" }, [
      el("span", { class: "name", text: host }),
      el("button", { class: "icon-x", text: "×", "aria-label": "Снова блокировать на " + host, onclick: () => NetLoom.setSiteAllowed(host, false) }),
    ]));
  }
}
$("allowAdd").addEventListener("click", async () => {
  const host = $("allowHost").value.trim();
  if (!host) return;
  await NetLoom.setSiteAllowed(host, true);
  $("allowHost").value = "";
});
$("allowHost").addEventListener("keydown", e => { if (e.key === "Enter") $("allowAdd").click(); });
$("listsUpdate").addEventListener("click", async e => {
  e.target.disabled = true;
  e.target.textContent = "Загружаю…";
  try {
    const changed = await NetLoom.updateLists(true);
    e.target.textContent = changed ? "Обновлено" : "Не удалось скачать";
  } finally {
    setTimeout(() => { e.target.disabled = false; e.target.textContent = "Обновить списки"; }, 2000);
  }
});

nlVersion().then(v => ($("version").textContent = (v ? v + " " : "") + "· движок " + Services.appinfo.version));
$("repoLink").addEventListener("click", e => {
  e.preventDefault();
  topWin().openTrustedLinkIn(e.target.href, "tab");
});

// ═════════ Обновление ═════════
function renderAll() {
  renderPrivacy();
  renderVpn();
  renderFilters();
}
const observer = { observe: renderAll, QueryInterface: ChromeUtils.generateQI(["nsIObserver"]) };
Services.obs.addObserver(observer, "netloom-state");
window.addEventListener("unload", () => Services.obs.removeObserver(observer, "netloom-state"));
window.addEventListener("focus", renderPrivacy);

NetLoom.init().then(() => {
  renderGeneral().catch(e => console.error(e));
  renderAll();
  if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
});
