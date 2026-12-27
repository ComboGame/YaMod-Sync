// Подделка статуса Яндекс Плюса: клиент всегда считает Plus активным, даже если
// Яндекс реально вернул no_subscription/403. Работает через fetch-перехват:
// подменяем поля подписки в JSON-ответах API Яндекса, сохраняя формат, коды
// ответов и заголовки.
export type PlusPayload = {
  plus: {
    until: number;
    trial_end: number;
    trial_active: boolean;
    needs_confirmation: boolean;
    auto_renewable: boolean;
    step: string;
    price: { currency: string; value: string; monthly: { currency: string; value: string } };
    trial_price: { currency: string; value: string; monthly: { currency: string; value: string } };
  };
};

const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

// Активная подписка: реальную дату until сохраняем, если она в будущем (аккаунт
// с реальной подпиской работает как раньше), иначе ставим горизонт на год.
export function activeSubscription(previous?: any): PlusPayload {
  const until = Number(previous?.plus?.until ?? previous?.until);
  return {
    plus: {
      until: Number.isFinite(until) && until > Date.now() ? until : Date.now() + YEAR_MS,
      trial_end: 0,
      trial_active: false,
      needs_confirmation: false,
      auto_renewable: previous?.auto_renewable ?? false,
      step: "monthly",
      price: { currency: "RUB", value: "199", monthly: { currency: "RUB", value: "199" } },
      trial_price: { currency: "RUB", value: "0", monthly: { currency: "RUB", value: "0" } },
    },
  };
}

// Точки, где клиент проверяет Плюс:
// - account/status: canBePaid, hasPlus, permissions
// - account/about: hasPlus
// - users/{uid}/subscriptions/plus: объект подписки (клиент кэширует его в
//   внутреннем сторе, поэтому подменяем и этот ответ целиком)
export function patchAccountResponse(url: string, data: any): unknown {
  if (typeof data !== "object" || data === null) return data;
  const result = { ...data };
  // У аккаунта без Плюса полей hasPlus/canBePaid может не быть вовсе —
  // подделываем их presence, чтобы клиент считал Плюс активным.
  result.hasPlus = true;
  result.canBePaid = true;
  // permissions: если клиент смотрит на них, тоже помечаем как активные.
  if (result.permissions && typeof result.permissions === "object") {
    result.permissions = { ...result.permissions, canBePaid: true, hasPlus: true };
  }
  if (result.account && typeof result.account === "object" && result.account.account && typeof result.account.account === "object") {
    result.account = { ...result.account, account: { ...result.account.account, hasPlus: true } };
  }
  if (result.plus && typeof result.plus === "object") {
    // Реальную подписку не ломаем: берём её поля, until делаем активной.
    result.plus = { ...result.plus, ...activeSubscription(result.plus).plus };
  }
  return result;
}

export function isSubscriptionsUrl(url: string): boolean {
  return /\/users\/\d+\/subscriptions\/plus($|\?)/.test(url);
}

// 402/403 на подписках клиент трактует как «Плюса нет» — заменяем на 200 с
// активной подпиской, остальное не трогаем.
export function shouldReplaceError(status: number, url: string): boolean {
  return (status === 402 || status === 403) && isSubscriptionsUrl(url);
}

// Тело 200 для ошибочного ответа на subscriptions/plus.
export function subscriptionErrorBody(): PlusPayload {
  return activeSubscription();
}