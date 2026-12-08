/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/. */

package io.github.uproxe.netloom;

import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import org.mozilla.geckoview.WebRequestError;

/**
 * Страница ошибки загрузки. Движок показывает её вместо сайта, если onLoadError вернул её адрес
 * (без этого загрузка просто останавливалась и оставалась прежняя страница).
 * Страница — data:, движок считает её страницей ошибки этого адреса, поэтому ей доступны
 * document.addCertException (открыть сайт с непроверенным сертификатом) и
 * document.reloadWithHttpsOnlyException (открыть сайт без шифрования).
 */
final class ErrorPage {
  private ErrorPage() {}

  /** Что делать на странице: кроме «Повторить» и «Назад» */
  private enum Action { NONE, CERT, HTTP }

  static String build(String uri, WebRequestError error) {
    final String url = uri == null ? "" : uri;
    String host = "";
    try {
      host = android.net.Uri.parse(url).getHost();
      if (host == null) host = "";
    } catch (Exception ignored) {
      // адрес без сайта
    }
    String title = "Страница не открылась";
    String text = "Не удалось загрузить страницу. Попробуйте ещё раз немного позже.";
    Action action = Action.NONE;
    final int code = error.code;
    switch (error.category) {
      case WebRequestError.ERROR_CATEGORY_SECURITY:
        if (code == WebRequestError.ERROR_SECURITY_BAD_CERT) {
          title = "Сертификат сайта не прошёл проверку";
          text = "Сайт представился сертификатом, которому NetLoom не доверяет: самоподписанным, просроченным или выданным другому адресу. "
              + "Так бывает у своих серверов и панелей управления, но так же выглядит и подмена сайта. "
              + "Открывайте, только если это ваш сайт или вы ему доверяете.";
          action = Action.CERT;
        } else if (code == WebRequestError.ERROR_BAD_HSTS_CERT) {
          title = "Сертификат сайта не прошёл проверку";
          text = "Этот сайт требует строгой проверки сертификата, поэтому открыть его в обход нельзя. Возможно, соединение кто-то подменяет.";
        } else if (code == WebRequestError.ERROR_HTTPS_ONLY) {
          title = "Сайт не поддерживает защищённое соединение";
          text = "NetLoom открывает сайты только по HTTPS, а этот сайт работает без шифрования. "
              + "Всё, что вы на нём вводите, могут увидеть посторонние.";
          action = Action.HTTP;
        } else {
          title = "Не удалось установить защищённое соединение";
          text = "Соединение оборвалось, пока устанавливалось шифрование. Часто так выглядит блокировка сайта провайдером — включите VPN.";
        }
        break;
      case WebRequestError.ERROR_CATEGORY_NETWORK:
        if (code == WebRequestError.ERROR_OFFLINE) {
          title = "Нет подключения к интернету";
          text = "Проверьте Wi-Fi или мобильный интернет.";
        } else if (code == WebRequestError.ERROR_CONNECTION_REFUSED) {
          title = "Сайт не принимает подключения";
          text = "Сервер " + host + " отказал в соединении. Возможно, он выключен или адрес и порт указаны неверно.";
        } else if (code == WebRequestError.ERROR_NET_TIMEOUT) {
          title = "Сайт не отвечает";
          text = "Сервер " + host + " слишком долго не отвечает. Возможно, он перегружен или заблокирован — попробуйте включить VPN.";
        } else if (code == WebRequestError.ERROR_REDIRECT_LOOP) {
          title = "Сайт зациклил перенаправления";
          text = "Страница бесконечно перенаправляет сама на себя. Иногда помогает очистка данных сайтов в настройках.";
        } else if (code == WebRequestError.ERROR_PORT_BLOCKED) {
          title = "Этот порт закрыт";
          text = "Браузеры не открывают сайты на этом порту ради безопасности.";
        } else {
          title = "Соединение прервано";
          text = "Связь с сайтом " + host + " оборвалась. Часто так выглядит блокировка провайдером — включите VPN.";
        }
        break;
      case WebRequestError.ERROR_CATEGORY_URI:
        if (code == WebRequestError.ERROR_UNKNOWN_HOST) {
          title = "Сайт не найден";
          text = "Не удалось найти " + host + ". Проверьте адрес. Если он верный — возможно, нет интернета или сайт заблокирован.";
        } else if (code == WebRequestError.ERROR_FILE_NOT_FOUND) {
          title = "Файл не найден";
          text = "Такого файла нет.";
        } else {
          title = "Неверный адрес";
          text = "Этот адрес не получается открыть. Проверьте, правильно ли он написан.";
        }
        break;
      case WebRequestError.ERROR_CATEGORY_PROXY:
        title = "Нет связи через VPN";
        text = "VPN включён, но ещё не подключился или его сервер недоступен. Страница не открыта, чтобы не раскрыть ваш настоящий адрес. "
            + "Проверьте VPN в настройках или выключите его.";
        break;
      case WebRequestError.ERROR_CATEGORY_CONTENT:
        if (code == WebRequestError.ERROR_CONTENT_CRASHED) {
          title = "Страница закрылась из-за сбоя";
          text = "Попробуйте открыть её ещё раз.";
        } else {
          title = "Сайт прислал повреждённые данные";
          text = "Страницу нельзя показать, потому что данные пришли с ошибкой.";
        }
        break;
      default:
        break;
    }

    final StringBuilder h = new StringBuilder(4096);
    h.append("<!DOCTYPE html><html lang=\"ru\"><head><meta charset=\"utf-8\">")
        .append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">")
        .append("<title>").append(esc(title)).append("</title><style>")
        .append(":root{color-scheme:dark}html,body{margin:0;background:#0B1220;color:#E5E7EB;font:16px/1.5 system-ui,Roboto,sans-serif}")
        .append("main{max-width:560px;margin:0 auto;padding:56px 22px 40px}")
        .append(".icon{width:52px;height:52px;border-radius:14px;background:#111A2E;border:1px solid #1E2A44;display:flex;align-items:center;justify-content:center;color:#FBBF24;font-size:28px;font-weight:700;margin-bottom:22px}")
        .append("h1{font-size:22px;line-height:1.3;margin:0 0 12px;font-weight:600}p{margin:0 0 14px;color:#C7CED9}")
        .append(".url{color:#8B95A7;font-size:13px;word-break:break-all}.code{color:#5B6578;font-size:12px;margin-top:22px}")
        .append(".btns{display:flex;flex-wrap:wrap;gap:10px;margin-top:22px}")
        .append("button{font:inherit;border-radius:10px;border:1px solid #1E2A44;background:#17223A;color:#E5E7EB;padding:10px 16px}")
        .append("button.primary{background:#38BDF8;border-color:#38BDF8;color:#0B1220;font-weight:600}")
        .append("button.warn{color:#FBBF24}#msg{color:#F87171;font-size:14px;margin-top:12px}")
        .append("</style></head><body><main>")
        .append("<div class=\"icon\">!</div>")
        .append("<h1>").append(esc(title)).append("</h1>")
        .append("<p>").append(esc(text)).append("</p>")
        .append("<p class=\"url\">").append(esc(url)).append("</p>")
        .append("<div class=\"btns\"><button class=\"primary\" id=\"retry\">Повторить</button><button id=\"back\">Назад</button>");
    if (action == Action.CERT) h.append("<button class=\"warn\" id=\"cert\">Всё равно открыть</button>");
    if (action == Action.HTTP) h.append("<button class=\"warn\" id=\"http\">Открыть без шифрования</button>");
    h.append("</div><div id=\"msg\"></div>")
        .append("<div class=\"code\">Код ошибки: ")
        .append(String.format(Locale.ROOT, "%d/0x%x", error.category, code))
        .append("</div></main><script>")
        .append("var U=").append(jsString(url)).append(",H=").append(jsString(host.isEmpty() ? "сайт" : host)).append(";")
        .append("function $(i){return document.getElementById(i)}")
        .append("$('retry').onclick=function(){location.href=U};")
        .append("$('back').onclick=function(){history.back()};")
        .append("function fail(e){$('msg').textContent='Не получилось: '+e}")
        .append("if($('cert'))$('cert').onclick=function(){")
        .append("if(!confirm('Открыть '+H+' без проверки сертификата? Разрешение действует до закрытия NetLoom.'))return;")
        .append("try{document.addCertException(true).then(function(){location.href=U},fail)}catch(e){fail(e)}};")
        .append("if($('http'))$('http').onclick=function(){")
        .append("try{document.reloadWithHttpsOnlyException()}catch(e){fail(e)}};")
        .append("</script></body></html>");
    return "data:text/html;charset=utf-8;base64," + Base64.encodeToString(h.toString().getBytes(StandardCharsets.UTF_8), Base64.NO_WRAP);
  }

  private static String esc(String s) {
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;").replace("'", "&#39;");
  }

  /** Строка для JavaScript: безопасна и внутри &lt;script&gt; */
  private static String jsString(String s) {
    final StringBuilder b = new StringBuilder("\"");
    for (char c : s.toCharArray()) {
      if (c == '"' || c == '\\') b.append('\\').append(c);
      else if (c < 0x20 || c == '<' || c == '>' || c == '&' || c == 0x2028 || c == 0x2029) b.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
      else b.append(c);
    }
    return b.append('"').toString();
  }
}
