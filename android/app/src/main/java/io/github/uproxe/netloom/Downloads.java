/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package io.github.uproxe.netloom;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.text.TextUtils;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.json.JSONArray;
import org.json.JSONObject;
import org.mozilla.geckoview.WebResponse;

/**
 * Загрузки: файл пишется в папку «Загрузки», ход виден в меню «Загрузки» и в уведомлении,
 * готовый файл открывается оттуда же. Список готовых загрузок хранится между запусками.
 */
final class Downloads {
  static final int RUNNING = 0, DONE = 1, FAILED = 2;
  private static final String CHANNEL = "downloads";
  private static final int MAX_KEPT = 50;

  static final class Item {
    long id;
    String name;
    String mime;
    String uri; // content:// для открытия
    String path; // где лежит, для подписи
    long total = -1;
    volatile long done;
    volatile int state = RUNNING;
    String error;
    long time;
    boolean quiet; // файл сохранил сам NetLoom — без уведомлений
  }

  interface Listener {
    void onDownloadsChanged();
  }

  private static Downloads sInstance;

  static synchronized Downloads get(Context c) {
    if (sInstance == null) sInstance = new Downloads(c.getApplicationContext());
    return sInstance;
  }

  private final Context context;
  private final SharedPreferences prefs;
  private final NotificationManager nm;
  private final Handler main = new Handler(Looper.getMainLooper());
  private final List<Item> items = new ArrayList<>();
  private Listener listener;

  private Downloads(Context context) {
    this.context = context;
    prefs = context.getSharedPreferences("downloads", Context.MODE_PRIVATE);
    nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm != null) {
      final NotificationChannel ch = new NotificationChannel(CHANNEL, "Загрузки", NotificationManager.IMPORTANCE_LOW);
      ch.setShowBadge(false);
      nm.createNotificationChannel(ch);
    }
    load();
  }

  void setListener(Listener l) {
    listener = l;
  }

  synchronized List<Item> list() {
    return new ArrayList<>(items);
  }

  synchronized void remove(Item it) {
    items.remove(it);
    if (nm != null) nm.cancel((int) it.id);
    save();
  }

  // ───────── скачивание ─────────

  /** Заголовок ответа без учёта регистра (HTTP/2 присылает их строчными буквами) */
  static String header(WebResponse r, String name) {
    if (r.headers == null) return null;
    for (Map.Entry<String, String> e : r.headers.entrySet()) {
      if (e.getKey() != null && e.getKey().equalsIgnoreCase(name)) return e.getValue();
    }
    return null;
  }

  static String fileName(WebResponse r) {
    String name = null;
    final String cd = header(r, "Content-Disposition");
    if (cd != null) {
      final java.util.regex.Matcher m = java.util.regex.Pattern.compile("filename\\*?=(?:UTF-8'')?\"?([^\";]+)").matcher(cd);
      if (m.find()) name = Uri.decode(m.group(1));
    }
    if (TextUtils.isEmpty(name)) name = Uri.parse(r.uri).getLastPathSegment();
    if (TextUtils.isEmpty(name)) name = "download";
    return name.replaceAll("[\\\\/:*?\"<>|]", "_");
  }

  /** Начать загрузку ответа сайта; возвращает запись для списка */
  Item start(WebResponse response) {
    final Item it = new Item();
    it.id = System.currentTimeMillis();
    it.time = it.id;
    it.name = fileName(response);
    String mime = header(response, "Content-Type");
    if (mime != null) mime = mime.split(";")[0].trim();
    it.mime = TextUtils.isEmpty(mime) ? "application/octet-stream" : mime;
    try {
      final String len = header(response, "Content-Length");
      if (len != null) it.total = Long.parseLong(len.trim());
    } catch (NumberFormatException ignored) {
      // размер неизвестен
    }
    synchronized (this) {
      items.add(0, it);
    }
    changed();
    progressNotification(it);
    new Thread(() -> run(it, response.body), "netloom-download").start();
    return it;
  }

  /**
   * Сохранить готовые данные в «Загрузки» (файл переноса NetLoom) и показать в списке загрузок.
   * Работает в вызывающем потоке, возвращает запись после окончания записи.
   */
  Item save(String name, String mime, byte[] data) throws Exception {
    final Item it = new Item();
    it.id = System.currentTimeMillis();
    it.time = it.id;
    it.name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
    it.mime = mime;
    it.total = data.length;
    it.quiet = true;
    synchronized (this) {
      items.add(0, it);
    }
    run(it, new java.io.ByteArrayInputStream(data));
    if (it.state != DONE) throw new Exception("Не получилось сохранить файл: " + it.error);
    return it;
  }

  private void run(Item it, InputStream body) {
    try {
      if (body == null) throw new Exception("сайт не отдал файл");
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        final ContentResolver cr = context.getContentResolver();
        final ContentValues v = new ContentValues();
        v.put(MediaStore.MediaColumns.DISPLAY_NAME, it.name);
        v.put(MediaStore.MediaColumns.MIME_TYPE, it.mime);
        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        v.put(MediaStore.MediaColumns.IS_PENDING, 1);
        final Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
        if (uri == null) throw new Exception("нет доступа к папке «Загрузки»");
        try (InputStream in = body;
            OutputStream out = cr.openOutputStream(uri)) {
          copy(it, in, out);
        } catch (Exception e) {
          cr.delete(uri, null, null);
          throw e;
        }
        v.clear();
        v.put(MediaStore.MediaColumns.IS_PENDING, 0);
        cr.update(uri, v, null, null);
        it.uri = uri.toString();
        it.path = "Загрузки";
      } else {
        final File dir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) throw new Exception("нет доступа к памяти");
        dir.mkdirs();
        final File f = new File(dir, it.name);
        try (InputStream in = body;
            OutputStream out = new FileOutputStream(f)) {
          copy(it, in, out);
        }
        it.path = f.getAbsolutePath();
        // ссылка content:// для открытия другим приложением
        MediaScannerConnection.scanFile(context, new String[] {f.getAbsolutePath()}, new String[] {it.mime},
            (p, u) -> {
              if (u != null) {
                it.uri = u.toString();
                save();
              }
            });
      }
      it.state = DONE;
    } catch (Exception e) {
      it.state = FAILED;
      it.error = e.getMessage() == null ? e.toString() : e.getMessage();
    }
    save();
    main.post(
        () -> {
          finishedNotification(it);
          changed();
        });
  }

  private void copy(Item it, InputStream in, OutputStream out) throws Exception {
    if (out == null) throw new Exception("нет доступа к файлу");
    final byte[] buf = new byte[65536];
    int n;
    long lastUi = 0;
    while ((n = in.read(buf)) != -1) {
      out.write(buf, 0, n);
      it.done += n;
      final long now = System.currentTimeMillis();
      if (now - lastUi > 500) {
        lastUi = now;
        main.post(
            () -> {
              progressNotification(it);
              changed();
            });
      }
    }
    if (it.total < 0) it.total = it.done;
  }

  private void changed() {
    final Listener l = listener;
    if (l != null) l.onDownloadsChanged();
  }

  // ───────── открыть ─────────

  Intent openIntent(Item it) {
    if (it.uri == null) return null;
    final Intent i = new Intent(Intent.ACTION_VIEW);
    i.setDataAndType(Uri.parse(it.uri), it.mime);
    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
    return i;
  }

  /** Строка состояния для списка */
  static String status(Item it) {
    switch (it.state) {
      case DONE:
        return "Готово · " + size(it.done) + (it.path != null ? " · " + it.path : "");
      case FAILED:
        return "Ошибка: " + it.error;
      default:
        if (it.total > 0) {
          final int pct = (int) Math.min(100, it.done * 100 / it.total);
          return pct + "% · " + size(it.done) + " из " + size(it.total);
        }
        return "Скачивается · " + size(it.done);
    }
  }

  static String size(long n) {
    final String[] u = {"Б", "КБ", "МБ", "ГБ"};
    double v = n;
    int i = 0;
    while (v >= 1024 && i < u.length - 1) {
      v /= 1024;
      i++;
    }
    return (v >= 10 || i == 0 ? String.format(Locale.ROOT, "%.0f", v) : String.format(Locale.ROOT, "%.1f", v).replace('.', ','))
        + " " + u[i];
  }

  // ───────── уведомления ─────────

  private Notification.Builder builder() {
    final Notification.Builder b =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? new Notification.Builder(context, CHANNEL) : new Notification.Builder(context);
    b.setSmallIcon(android.R.drawable.stat_sys_download);
    return b;
  }

  private void progressNotification(Item it) {
    if (nm == null || it.quiet || it.state != RUNNING) return;
    final Notification.Builder b = builder().setContentTitle(it.name).setContentText(status(it)).setOngoing(true).setOnlyAlertOnce(true);
    if (it.total > 0) b.setProgress(100, (int) Math.min(100, it.done * 100 / it.total), false);
    else b.setProgress(0, 0, true);
    b.setContentIntent(listIntent((int) it.id));
    try {
      nm.notify((int) it.id, b.build());
    } catch (SecurityException ignored) {
      // уведомления запрещены — ход виден в меню «Загрузки»
    }
  }

  private void finishedNotification(Item it) {
    if (nm == null || it.quiet) return;
    final Notification.Builder b = builder().setAutoCancel(true).setContentTitle(it.name);
    if (it.state == DONE) {
      b.setSmallIcon(android.R.drawable.stat_sys_download_done).setContentText("Скачано · " + size(it.done) + " · нажмите, чтобы открыть");
      final Intent open = openIntent(it);
      b.setContentIntent(
          open != null
              ? PendingIntent.getActivity(context, (int) it.id, Intent.createChooser(open, it.name).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                  PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT)
              : listIntent((int) it.id));
    } else {
      b.setSmallIcon(android.R.drawable.stat_notify_error).setContentText("Не скачалось: " + it.error).setContentIntent(listIntent((int) it.id));
    }
    try {
      nm.notify((int) it.id, b.build());
    } catch (SecurityException ignored) {
      // уведомления запрещены
    }
  }

  /** Нажатие на уведомление во время загрузки — открыть NetLoom со списком загрузок */
  private PendingIntent listIntent(int code) {
    final Intent i = new Intent(context, MainActivity.class).setAction(MainActivity.ACTION_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    return PendingIntent.getActivity(context, code, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }

  // ───────── хранение списка ─────────

  private void load() {
    try {
      final JSONArray a = new JSONArray(prefs.getString("items", "[]"));
      for (int k = 0; k < a.length(); k++) {
        final JSONObject o = a.getJSONObject(k);
        final Item it = new Item();
        it.id = o.getLong("id");
        it.time = o.optLong("time", it.id);
        it.name = o.getString("name");
        it.mime = o.optString("mime", "application/octet-stream");
        it.uri = o.has("uri") ? o.getString("uri") : null;
        it.path = o.has("path") ? o.getString("path") : null;
        it.done = o.optLong("size");
        it.total = it.done;
        it.state = o.optBoolean("ok") ? DONE : FAILED;
        it.error = o.optString("error", "загрузка прервалась");
        items.add(it);
      }
    } catch (Exception ignored) {
      // список повреждён — начинаем заново
    }
  }

  private synchronized void save() {
    final JSONArray a = new JSONArray();
    int kept = 0;
    for (Item it : items) {
      if (it.state == RUNNING) continue;
      if (kept++ >= MAX_KEPT) break;
      try {
        final JSONObject o = new JSONObject().put("id", it.id).put("time", it.time).put("name", it.name).put("mime", it.mime)
            .put("size", it.done).put("ok", it.state == DONE);
        if (it.uri != null) o.put("uri", it.uri);
        if (it.path != null) o.put("path", it.path);
        if (it.error != null) o.put("error", it.error);
        a.put(o);
      } catch (Exception ignored) {
        // не бывает
      }
    }
    prefs.edit().putString("items", a.toString()).apply();
  }
}
