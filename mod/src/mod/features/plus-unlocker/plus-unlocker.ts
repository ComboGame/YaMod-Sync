// Plus-анлокер: клиент всегда видит активную подписку Яндекс Плюса.
// Перехватывает ответы API Яндекса (fetch) и подменяет статус подписки,
// сохраняя формат, коды ответов и заголовки. Токены и данные аккаунта не логирует.
import { onYandexApiResponse, onYandexApiRequest } from "~/mod/features/utils/utils";
import { initFetchInterceptor } from "~/mod/features/utils/utils";
import {
  activeSubscription,
  patchAccountResponse,
  shouldReplaceError,
  subscriptionErrorBody,
} from "./plus-status";

// Хендлеры регистрируются до навязывания fetch-обёртки: если модуль подхвачен
// после инициализации utils, обёртка ставится здесь же, иначе перехват не живёт.
initFetchInterceptor();

// account/status — единственный источник статуса Плюса, но клиент тянет его не
// через window.fetch (видимо, из воркера/другого контекста). Подменяем и XHR:
// перехватываем open/send на уровне прототипа и правим ответ /account/status
// тем же patchAccountResponse.
patchAccountStatusXhr();

function patchAccountStatusXhr(): void {
  const originalOpen = XMLHttpRequest.prototype.open;
  const originalSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method: string, url: string | URL, ...rest: any[]): void {
    (this as any).__ymsyncUrl = typeof url === "string" ? url : url.toString();
    return originalOpen.apply(this, [method, url, ...rest] as any);
  };
  XMLHttpRequest.prototype.send = function (...args: any[]): void {
    const url: string = (this as any).__ymsyncUrl || "";
    if (url.includes("/account/status") || url.includes("/account/about")) {
      this.addEventListener("load", function () {
        try {
          const text = this.responseText;
          if (!text) return;
          const data = JSON.parse(text);
          const patched = patchAccountResponse(url, data);
          if (patched && patched !== data) {
            Object.defineProperty(this, "responseText", { value: JSON.stringify(patched), configurable: true });
            Object.defineProperty(this, "response", { value: JSON.stringify(patched), configurable: true });
          }
        } catch {
          // не JSON — не трогаем
        }
      });
    }
    return originalSend.apply(this, args as any);
  };
}

// Ошибки 402/403 на users/{uid}/subscriptions/plus (no_subscription) заменяем на
// 200 с активной подпиской, чтобы клиент не кэшировал «Плюса нет».
onYandexApiRequest("/subscriptions/plus", async function (request: any) {
  const response = await fetch(request);
  if (!shouldReplaceError(response.status, request.url)) return response;
  return new Response(JSON.stringify(subscriptionErrorBody()), {
    status: 200,
    statusText: "OK",
    headers: response.headers,
  });
});

// account/status и account/about: подменяем hasPlus/canBePaid/plus.
onYandexApiResponse("/account/status", function (response: any) {
  return patchAccountResponse(response.url, response.data);
});

onYandexApiResponse("/account/about", function (response: any) {
  return patchAccountResponse(response.url, response.data);
});

// users/{uid}/subscriptions/plus в теле 200 (подписка уже есть или пришёл
// пустой объект) — тоже делаем активной.
onYandexApiResponse("/subscriptions/plus", function (response: any) {
  const data = response.data;
  if (data && typeof data === "object" && data.plus) return patchAccountResponse(response.url, data);
  return activeSubscription();
});

// Не смущать пользователя экраном «нужен Плюс»: жмём кнопку входа.
setInterval(function (): void {
  const loginButton: HTMLButtonElement | null = window.document.querySelector(
    'button[class*="WelcomePage_loginButton__"]',
  ) as HTMLButtonElement | null;
  if (loginButton) loginButton.click();
}, 500);

// Подпись текстов lyrics через android-ключ, чтобы клиент не отдавал 403 на
// тексты без Плюса.
onYandexApiRequest("/lyrics?", async function (request: any) {
  request.headers.set("x-yandex-music-client", "YandexMusicAndroid/24023621");
  var url = new URL(request.url);
  var pathSegments = url.pathname.split("/");
  var trackId = pathSegments[2];
  var timestamp = url.searchParams.get("timeStamp");
  var newSign = await getLyricsSign(`${trackId}${timestamp}`);
  url.searchParams.set("sign", newSign);

  const newRequest = new Request(url.toString(), {
    method: request.method,
    headers: request.headers,
    body: request.body,
    mode: request.mode,
    credentials: request.credentials,
    cache: request.cache,
    redirect: request.redirect,
    referrer: request.referrer,
    referrerPolicy: request.referrerPolicy,
    integrity: request.integrity,
    keepalive: request.keepalive,
    signal: request.signal,
  });
  return newRequest;
});

async function getLyricsSign(a: string): Promise<string> {
  let t = "p93jhgh689SBReK6ghtw62"; // секретный ключ android-приложений
  let n = new TextEncoder();
  let i = n.encode(t);
  const key = await crypto.subtle.importKey("raw", i, { name: "HMAC", hash: { name: "SHA-256" } }, false, [
    "sign",
    "verify",
  ]);
  const signature = await crypto.subtle.sign("HMAC", key, n.encode(a));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}