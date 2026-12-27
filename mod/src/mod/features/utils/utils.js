const YandexApiOnRequestHandlers = [];
const YandexApiOnResponseHandlers = [];
const originalFetch = window.fetch;
const interceptorInstalled = { value: false };

// отключить попытку отправки аналитики. Она и так заблочена, но без этого будет сыпать ошибками в консоль
navigator.sendBeacon = function (...args) {
  return true;
};

(function () {
  const originalAppendChild = document.head.appendChild;

  document.head.appendChild = function (element) {
    // Проверяем, что это script элемент
    if (element instanceof HTMLScriptElement) {
      const src = element.src || "";

      // Проверяем URL
      if (
        src.includes("https://yandex.ru/ads/system/adsdk.js") ||
        src.includes("https://mc.yandex.ru/metrika/tag.js")
      ) {
        console.log("Заблокирована попытка добавить Yandex скрипт:", src);
        return true; // Возвращаем true как указано в требованиях
      }
    }

    // Для всех остальных элементов используем оригинальный метод
    return originalAppendChild.call(this, element);
  };
})();

export function initFetchInterceptor() {
  if (interceptorInstalled.value) return;
  interceptorInstalled.value = true;
  window.fetch = function (...args) {
    var request = [...args][0];
    // fetch(url, init) с первым аргументом-строкой: строим Request, чтобы
    // yandexApiFetch работал одинаково для всех форм вызова.
    if (typeof request === "string") request = new Request(request, args[1]);

    // отключить попытку отправки аналитики. Она и так заблочена, но без этого будет сыпать ошибками в консоль
    if (
      request &&
      request.url &&
      (request.url.includes("log.strm.yandex.ru") ||
        request.url.includes("api.music.yandex.net/dynamic-pages/trigger/polling"))
    ) {
      return new Promise((resolve) => resolve(new Response()));
    }

    if (request && request.url && request.url.startsWith("https://api.music.yandex.net"))
      return yandexApiFetch(request, args[1]);

    try {
      return originalFetch(...args);
    } catch (e) {}
  };
}

const yandexApiFetch = async function (resource, config) {
  console.log(`[YandexApiFetch] new request: ${resource.url}`);

  if (YandexApiOnRequestHandlers.find((x) => resource.url.includes(x.url))) {
    for (var i = 0; i < YandexApiOnRequestHandlers.length; i++) {
      if (!resource.url.includes(YandexApiOnRequestHandlers[i].url)) continue;
      var requestOverride = await YandexApiOnRequestHandlers[i].handler(resource);
      if (!requestOverride) continue;
      if (requestOverride instanceof Response) {
        // Обработчик вернул готовый ответ (например, подделанная подписка):
        // оригинальный fetch не дёргаем, возвращаем ответ как есть.
        return requestOverride;
      }
      resource = requestOverride;
    }
  }

  if (YandexApiOnResponseHandlers.find((x) => resource.url.includes(x.url))) {
  console.log(`[YandexApiFetch] response branch ${resource.url}`);
    const response = await originalFetch(resource, config);
    const clonedResponse = response.clone();
    let data;
    try {
      data = await clonedResponse.json();
    } catch {
      // Не-JSON тело (пустой ответ, ошибка сети): отдаём как есть.
      return response;
    }
    // Обёртка ответа Яндекса {result: ...}: подменяем внутреннее тело.
    const wrapped = data && typeof data === "object" && data.result && typeof data.result === "object";
    const inner = wrapped ? data.result : data;

    let resp = inner;
    console.log(`[YandexApiFetch] handler input for ${resource.url}: ${JSON.stringify(inner).slice(0, 160)}`);

    for (var i = 0; i < YandexApiOnResponseHandlers.length; i++) {
      if (resource.url.includes(YandexApiOnResponseHandlers[i].url)) {
        resp = await YandexApiOnResponseHandlers[i].handler({
          url: resource.url,
          data: resp,
        });
      }
    }

    if (resp) {
      const body = data && typeof data === "object" && data.result ? { ...data, result: resp } : resp;
      console.log(`[YandexApiFetch] patched response: ${resource.url}`);
      const modifiedResponse = new Response(JSON.stringify(body), {
        status: response.status,
        statusText: response.statusText,
        headers: response.headers,
      });
      return modifiedResponse;
    }

    return new Response(JSON.stringify(data), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  }

  return originalFetch(resource, config);
};

export const onYandexApiRequest = function (urlMatch, handler) {
  YandexApiOnRequestHandlers.push({
    url: urlMatch,
    handler: handler,
  });
};

export const onYandexApiResponse = function (urlMatch, handler) {
  YandexApiOnResponseHandlers.push({
    url: urlMatch,
    handler: handler,
  });
};
