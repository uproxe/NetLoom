/* NetLoom для Android — страница настроек */
'use strict';
const $ = function (id) { return document.getElementById(id); };
function send(type, extra) {
  return browser.runtime.sendMessage(Object.assign({ type: type }, extra || {})).then(function (r) {
    if (r && r.error) throw new Error(r.error);
    return r;
  });
}
function el(tag, props, children) {
  const e = document.createElement(tag);
  if (props) for (const k in props) {
    if (k === 'text') e.textContent = props[k];
    else if (k === 'cls') e.className = props[k];
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), props[k]);
    else e.setAttribute(k, props[k]);
  }
  (children || []).forEach(function (c) { if (c) e.append(c); });
  return e;
}
function fmtBytes(n) {
  const u = ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (n >= 10 || i === 0 ? n.toFixed(0) : n.toFixed(1)) + ' ' + u[i];
}
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

let S = null;
const STATUS = {
  off: ['Выключен', ''], connecting: ['Подключение…', 'wait'], connected: ['Подключён', 'on'], error: ['Ошибка', 'err']
};

async function render() {
  S = await send('getState');
  $('vpnOn').checked = S.vpn;
  const st = S.vpn ? (STATUS[S.vpnStatus] || STATUS.off) : STATUS.off;
  $('vpnDot').className = 'dot ' + st[1];
  let text = st[0];
  if (S.vpn && S.vpnStatus === 'connected' && S.activeServerName) text += ' — ' + S.activeServerName + (S.vpnDetail ? ' · ' + S.vpnDetail : '');
  if (S.vpn && S.vpnStatus === 'connecting' && S.vpnNote) text = S.vpnNote;
  if (S.vpn && S.vpnStatus === 'error' && S.vpnError) text = S.vpnError;
  $('vpnStatus').textContent = text;

  // серверы: сначала без своего сервера — Cloudflare WARP и «Обход блокировок»
  const box = $('servers');
  box.textContent = '';
  for (const b of S.builtins) {
    const radio = el('input', { type: 'radio', name: 'srv' });
    radio.checked = b.id === S.activeServerId;
    radio.addEventListener('change', function () { send('selectServer', { id: b.id }).then(render); });
    box.append(el('label', { cls: 'row' }, [
      radio,
      el('div', { cls: 'grow' }, [
        el('div', {}, [document.createTextNode(b.name), el('span', { cls: 'tag', text: b.proto })]),
        el('div', { cls: 'sub', text: b.info })
      ])
    ]));
  }
  if (S.activeServerId === 'builtin:warp') {
    const hint = el('div', { cls: 'row' }, [el('div', { cls: 'grow sub' }, [
      document.createTextNode('Подключаясь, вы принимаете '),
      el('a', { href: S.warpTerms, target: '_blank', text: 'условия Cloudflare' }),
      document.createTextNode('. Сайты видят российский адрес: ChatGPT, Spotify и другие закрытые для России сервисы так не откроются.')
    ])]);
    if (S.warpRegistered) hint.append(el('button', { text: 'Новая регистрация', onclick: function () {
      if (confirm('При следующем подключении WARP зарегистрирует устройство заново. Продолжить?')) send('resetWarp').then(render);
    } }));
    box.append(hint);
  }
  if (S.activeServerId === 'builtin:dpi') {
    box.append(el('div', { cls: 'row' }, [el('div', { cls: 'grow sub', text:
      'Соединения идут напрямую, но начало защищённого соединения с заблокированными сайтами режется на части, чтобы фильтр провайдера не узнал адрес. Не помогает, если сайт заблокирован по IP.' })]));
  }
  if (!S.servers.length) {
    box.append(el('div', { cls: 'row' }, [el('div', { cls: 'grow muted small', text: 'Своих серверов пока нет. Добавьте ссылку на сервер или подписку ниже.' })]));
  }
  for (const s of S.servers) {
    const ping = S.pings[s.id];
    const pingEl = ping === undefined ? null :
      el('span', { cls: 'ping ' + (ping < 0 ? 'bad' : ping < 300 ? 'good' : ''), text: ping < 0 ? 'нет связи' : ping + ' мс' });
    const radio = el('input', { type: 'radio', name: 'srv' });
    radio.checked = s.id === S.activeServerId;
    radio.addEventListener('change', function () { send('selectServer', { id: s.id }).then(render); });
    const sub = s.sub ? S.subs.find(function (x) { return x.id === s.sub; }) : null;
    const row = el('label', { cls: 'row' }, [
      radio,
      el('div', { cls: 'grow' }, [
        el('div', {}, [document.createTextNode(s.name), el('span', { cls: 'tag', text: s.proto })]),
        el('div', { cls: 'sub', text: (s.address || '') + (sub ? ' · ' + sub.name : '') })
      ]),
      pingEl,
      s.sub ? null : el('button', { cls: 'link', text: '✕', 'aria-label': 'Удалить', onclick: function (e) {
        e.preventDefault();
        if (confirm('Удалить сервер «' + s.name + '»?')) send('removeServer', { id: s.id }).then(render);
      } })
    ]);
    box.append(row);
  }

  // подписки
  $('subsBlock').classList.toggle('hidden', !S.subs.length);
  const subs = $('subs');
  subs.textContent = '';
  for (const sub of S.subs) {
    let info = '';
    if (sub.info) {
      const used = (sub.info.upload || 0) + (sub.info.download || 0);
      if (sub.info.total) info = 'Израсходовано ' + fmtBytes(used) + ' из ' + fmtBytes(sub.info.total);
      if (sub.info.expire) info += (info ? ' · ' : '') + 'до ' + new Date(sub.info.expire * 1000).toLocaleDateString('ru-RU');
    }
    if (sub.error) info = 'Ошибка: ' + sub.error;
    const n = S.servers.filter(function (s) { return s.sub === sub.id; }).length;
    subs.append(el('div', { cls: 'row' }, [
      el('div', { cls: 'grow' }, [
        el('div', { text: sub.name + ' · ' + n + ' ' + plural(n, 'сервер', 'сервера', 'серверов') }),
        el('div', { cls: 'sub', text: info || sub.url })
      ]),
      el('button', { text: 'Обновить', onclick: function () {
        this.disabled = true;
        send('updateSub', { id: sub.id }).then(render);
      } }),
      el('button', { cls: 'link', text: '✕', onclick: function () {
        if (confirm('Удалить подписку и её серверы?')) send('removeSub', { id: sub.id }).then(render);
      } })
    ]));
  }

  // правила сайтов
  $('ruDirect').checked = S.ruDirect;
  const rules = $('rules');
  rules.textContent = '';
  for (const r of S.rules) {
    const seg = el('div', { cls: 'seg' }, [
      el('button', { cls: r.mode === 'vpn' ? 'on' : '', text: 'VPN', onclick: function () { send('setRule', { host: r.host, mode: 'vpn' }).then(render); } }),
      el('button', { cls: r.mode === 'direct' ? 'on' : '', text: 'Напрямую', onclick: function () { send('setRule', { host: r.host, mode: 'direct' }).then(render); } }),
      el('button', { text: '✕', onclick: function () { send('setRule', { host: r.host, mode: 'auto' }).then(render); } })
    ]);
    rules.append(el('div', { cls: 'row' }, [el('div', { cls: 'grow', text: r.host }), seg]));
  }

  // реклама и безопасность
  $('adblock').checked = S.adblock;
  if (S.filters) {
    $('filterStats').textContent = 'Базы AdGuard и EasyList: ' + S.filters.network.toLocaleString('ru-RU') + ' правил' +
      (S.blockedTotal ? ' · заблокировано за сеанс: ' + S.blockedTotal.toLocaleString('ru-RU') : '');
  }
  if (document.activeElement !== $('allowlist')) $('allowlist').value = S.allowlist.join('\n');
  $('security').checked = S.security;
  if (S.securityRules) $('secStats').textContent = 'Сайты с вирусами и фишингом: ' + S.securityRules.toLocaleString('ru-RU') + ' адресов. Проверка идёт на телефоне, без Google.';

  // настройки приложения
  const app = S.app || {};
  $('rfp').checked = !!app.rfp;
  $('clearOnExit').checked = !!app.clearOnExit;
  if (app.search) $('search').value = app.search;
  $('ver').textContent = app.version || '';
  $('engine').textContent = app.engine ? 'Движок ' + app.engine : '';
}

$('vpnOn').addEventListener('change', function () { send('setVpn', { on: this.checked }).then(render); });
$('ping').addEventListener('click', async function () {
  this.disabled = true; this.textContent = 'Проверяю…';
  try { await send('pingAll'); } finally { this.disabled = false; this.textContent = 'Проверить скорость'; render(); }
});
$('add').addEventListener('click', async function () {
  const text = $('addText').value.trim();
  if (!text) return;
  this.disabled = true;
  $('addMsg').className = 'msg'; $('addMsg').textContent = 'Добавляю…';
  try {
    const r = await send('addInput', { text: text });
    let msg = r.added ? 'Добавлено: ' + r.added : '';
    if (r.errors.length) msg += (msg ? '. ' : '') + r.errors.join('; ');
    $('addMsg').className = 'msg' + (r.errors.length && !r.added ? ' err' : '');
    $('addMsg').textContent = msg;
    if (r.added) $('addText').value = '';
  } catch (e) {
    $('addMsg').className = 'msg err'; $('addMsg').textContent = e.message;
  }
  this.disabled = false;
  render();
});
$('paste').addEventListener('click', async function () {
  try { $('addText').value = await navigator.clipboard.readText(); } catch (e) {
    $('addMsg').className = 'msg'; $('addMsg').textContent = 'Нажмите в поле и выберите «Вставить».';
  }
});
$('ruDirect').addEventListener('change', function () { send('setRuDirect', { on: this.checked }); });
function addRule(mode) {
  send('setRule', { host: $('ruleHost').value, mode: mode }).then(function () {
    $('ruleHost').value = ''; $('ruleMsg').textContent = ''; render();
  }, function (e) { $('ruleMsg').className = 'msg err'; $('ruleMsg').textContent = e.message; });
}
$('ruleVpn').addEventListener('click', function () { addRule('vpn'); });
$('ruleDirect').addEventListener('click', function () { addRule('direct'); });
$('adblock').addEventListener('change', function () { send('setAdblock', { on: this.checked }).then(render); });
$('saveAllow').addEventListener('click', function () {
  send('setAllowlist', { text: $('allowlist').value }).then(function () { $('listMsg').textContent = 'Сохранено'; render(); });
});
$('updateLists').addEventListener('click', async function () {
  this.disabled = true; $('listMsg').textContent = 'Обновляю базы…';
  try {
    const changed = await send('updateLists');
    $('listMsg').textContent = changed ? 'Базы обновлены' : 'Базы уже свежие';
  } catch (e) { $('listMsg').textContent = e.message; }
  this.disabled = false;
  render();
});
$('security').addEventListener('change', function () { send('setSecurity', { on: this.checked }); });
$('rfp').addEventListener('change', function () { send('appSet', { key: 'rfp', value: this.checked }); });
$('clearOnExit').addEventListener('change', function () { send('appSet', { key: 'clearOnExit', value: this.checked }); });
$('search').addEventListener('change', function () { send('appSet', { key: 'search', value: this.value }); });
$('clearNow').addEventListener('click', function () {
  if (confirm('Удалить куки, историю и кэш? Придётся заново входить на сайты.')) send('appAction', { name: 'clearData' });
});
$('makeDefault').addEventListener('click', function () { send('appAction', { name: 'defaultBrowser' }); });

// ───────── перенос NetLoom одним файлом ─────────
const bkPanel = $('bkPanel');
function bkShow(nodes) {
  bkPanel.textContent = '';
  bkPanel.className = 'bk';
  nodes.forEach(function (n) { if (n) bkPanel.append(n); });
  $('bkButtons').classList.add('hidden');
}
function bkHide() {
  bkPanel.textContent = '';
  bkPanel.className = 'hidden';
  $('bkButtons').classList.remove('hidden');
}
function bkMsg(text, kind) {
  const m = $('bkMsg');
  if (!m) return;
  m.className = 'msg' + (kind ? ' ' + kind : '');
  m.textContent = text;
}
function bkCheck(key, label, count, on) {
  const box = el('input', { type: 'checkbox' });
  box.dataset.key = key;
  box.checked = on !== false;
  box.disabled = on === false;
  return el('label', { cls: 'check' + (on === false ? ' muted' : '') }, [box, el('span', { text: label }),
    count === null || count === undefined ? null : el('span', { cls: 'muted small', text: String(count) })]);
}
function bkWhat() {
  const w = {};
  bkPanel.querySelectorAll('input[type=checkbox]').forEach(function (b) { if (b.checked && !b.disabled) w[b.dataset.key] = true; });
  return w;
}
function bkOnEnter(input, button) {
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); button.click(); } });
}
function bkAddedText(r) {
  const parts = [];
  if (r.bookmarks) parts.push(r.bookmarks + ' ' + plural(r.bookmarks, 'закладка', 'закладки', 'закладок'));
  if (r.added) {
    if (r.added.servers) parts.push('VPN-серверов: ' + r.added.servers);
    if (r.added.subs) parts.push('подписок: ' + r.added.subs);
    if (r.added.rules) parts.push('правил сайтов: ' + r.added.rules);
  }
  if (r.settings) parts.push('настройки');
  return parts.length ? 'Перенесено: ' + parts.join(', ') + '.' : 'Нового в файле не нашлось — всё уже есть.';
}

$('bkExport').addEventListener('click', async function () {
  let c = {};
  try { c = await send('backupCounts'); } catch (e) { /* без чисел */ }
  const pass = el('input', { type: 'password', placeholder: 'Пароль для файла — не короче ' + NCBackup.MIN_PASSWORD + ' символов', autocomplete: 'new-password' });
  const pass2 = el('input', { type: 'password', placeholder: 'Пароль ещё раз', autocomplete: 'new-password' });
  const go = el('button', { cls: 'primary', text: 'Сохранить' });
  const vpnCount = (c.servers || 0) + (c.subs || 0);
  bkShow([
    el('div', { cls: 'sub', text: 'Что сохранить' }),
    bkCheck('bookmarks', 'Закладки', c.bookmarks),
    bkCheck('settings', 'VPN и настройки', vpnCount ? 'серверов ' + (c.servers || 0) + ', подписок ' + (c.subs || 0) : null),
    pass, pass2,
    el('div', { cls: 'sub', text: 'Без этого пароля файл не открыть — запомните его. В файле ключи ваших VPN-серверов, поэтому храните его в надёжном месте.' }),
    el('div', { cls: 'actions' }, [go, el('button', { text: 'Отмена', onclick: bkHide })]),
    el('div', { cls: 'msg', id: 'bkMsg' })
  ]);
  bkOnEnter(pass2, go);
  go.addEventListener('click', async function () {
    if (go.dataset.done) return bkHide();
    const what = bkWhat();
    if (!what.bookmarks && !what.settings) return bkMsg('Отметьте, что сохранить', 'err');
    if (pass.value.length < NCBackup.MIN_PASSWORD) return bkMsg('Пароль для файла — не короче ' + NCBackup.MIN_PASSWORD + ' символов', 'err');
    if (pass.value !== pass2.value) return bkMsg('Пароли не совпадают', 'err');
    go.disabled = true;
    bkMsg('Шифрую…');
    try {
      const data = await send('backupData', { what: what });
      const app = (S && S.app) || {};
      const text = await NCBackup.seal(data, pass.value, { app: 'NetLoom ' + (app.version || ''), platform: 'android' });
      const r = await send('backupSave', { name: NCBackup.fileName(), text: text });
      pass.value = pass2.value = '';
      const sum = NCBackup.summary(data);
      const parts = [];
      if (sum.bookmarks) parts.push(sum.bookmarks + ' ' + plural(sum.bookmarks, 'закладка', 'закладки', 'закладок'));
      if (data.netloom) parts.push('VPN и настройки');
      bkMsg('Сохранено в «Загрузки» (' + r.name + '): ' + (parts.join(', ') || 'настройки') +
        '. Чтобы перенести, откройте этот файл в настройках NetLoom на другом устройстве.', 'ok');
      go.textContent = 'Готово';
      go.dataset.done = '1';
    } catch (e) {
      bkMsg(e.message, 'err');
    }
    go.disabled = false;
  });
  pass.focus();
});

$('bkImport').addEventListener('click', function () {
  $('bkFile').value = '';
  $('bkFile').click();
});
$('bkFile').addEventListener('change', async function () {
  const f = this.files && this.files[0];
  if (!f) return;
  let text, env;
  try {
    if (f.size > 64 * 1024 * 1024) throw new Error('Это не файл переноса NetLoom');
    text = await f.text();
    env = NCBackup.peek(text);
  } catch (e) {
    bkShow([el('div', { cls: 'title', text: f.name }), el('div', { cls: 'msg err', id: 'bkMsg', text: e.message }),
      el('div', { cls: 'actions' }, [el('button', { text: 'Закрыть', onclick: bkHide })])]);
    return;
  }
  const from = [env.from && env.from.app, env.from && NCBackup.platformName(env.from.platform)].filter(Boolean).join(', ');
  const created = new Date(env.created);
  const when = isNaN(created) ? '' : created.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const pass = el('input', { type: 'password', placeholder: 'Пароль от файла', autocomplete: 'off' });
  const open = el('button', { cls: 'primary', text: 'Открыть' });
  bkShow([
    el('div', { cls: 'title', text: f.name }),
    el('div', { cls: 'sub', text: (when ? 'Сохранён ' + when : '') + (from ? ' · ' + from : '') }),
    pass,
    el('div', { cls: 'actions' }, [open, el('button', { text: 'Отмена', onclick: bkHide })]),
    el('div', { cls: 'msg', id: 'bkMsg' })
  ]);
  bkOnEnter(pass, open);
  pass.focus();
  open.addEventListener('click', async function () {
    open.disabled = true;
    bkMsg('Расшифровываю…');
    let payload;
    try {
      payload = await NCBackup.unseal(text, pass.value);
    } catch (e) {
      open.disabled = false;
      bkMsg(e.message, 'err');
      return;
    }
    pass.value = '';
    const sum = NCBackup.summary(payload);
    const vpn = [];
    if (sum.servers) vpn.push('серверов ' + sum.servers);
    if (sum.subs) vpn.push('подписок ' + sum.subs);
    if (sum.rules) vpn.push('правил ' + sum.rules);
    const go = el('button', { cls: 'primary', text: 'Перенести' });
    const skipped = [];
    if (sum.history) skipped.push('история (' + sum.history + ')');
    if (sum.logins) skipped.push('пароли (' + sum.logins + ')');
    bkShow([
      el('div', { cls: 'title', text: f.name }),
      el('div', { cls: 'sub', text: 'Что перенести' }),
      bkCheck('bookmarks', 'Закладки', sum.bookmarks, sum.bookmarks > 0),
      bkCheck('settings', 'VPN и настройки', vpn.join(', ') || null, sum.settings),
      skipped.length ? el('div', { cls: 'sub', text: 'Не переносятся: ' + skipped.join(', ') +
        ' — NetLoom для Android их не хранит. Откройте файл в NetLoom на компьютере, чтобы перенести их туда.' }) : null,
      el('div', { cls: 'sub', text: 'Закладки и серверы добавятся к вашим, повторы пропускаются. Свой WARP у телефона остаётся.' }),
      el('div', { cls: 'actions' }, [go, el('button', { text: 'Отмена', onclick: bkHide })]),
      el('div', { cls: 'msg', id: 'bkMsg' })
    ]);
    go.addEventListener('click', async function () {
      if (go.dataset.done) return bkHide();
      const what = bkWhat();
      if (!what.bookmarks && !what.settings) return bkMsg('Отметьте, что перенести', 'err');
      go.disabled = true;
      bkMsg('Переношу…');
      try {
        const r = await send('backupImport', { what: what,
          payload: { bookmarks: payload.bookmarks, netloom: payload.netloom, prefs: payload.prefs } });
        bkMsg(bkAddedText(r), 'ok');
        go.textContent = 'Готово';
        go.dataset.done = '1';
        go.disabled = false;
        render();
      } catch (e) {
        go.disabled = false;
        bkMsg(e.message, 'err');
      }
    });
  });
});

browser.runtime.onMessage.addListener(function (m) { if (m && m.type === 'stateChanged') render(); });
render().then(function () {
  if (location.hash) { const t = document.querySelector(location.hash); if (t) t.scrollIntoView(); }
});
