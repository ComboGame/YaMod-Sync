import { describe, expect, test } from "bun:test";
import { activeSubscription, patchAccountResponse, shouldReplaceError, subscriptionErrorBody } from "./plus-status";

describe("patchAccountResponse", () => {
  test("account/status без Плюса получает canBePaid/hasPlus на верхнем уровне и в permissions", () => {
    const raw = {
      account: { now: "2026-12-22T09:00:00+03:00", region: 225, regionCode: "ru", serviceAvailable: true },
      permissions: {
        until: "2026-12-22T06:00:00+00:00",
        values: ["landing-play", "feed-play", "mix-play"],
        default: ["landing-play", "feed-play", "mix-play"],
      },
    };
    const patched = patchAccountResponse("https://api.music.yandex.net/account/status", raw) as any;
    expect(patched.hasPlus).toBe(true);
    expect(patched.canBePaid).toBe(true);
    expect(patched.permissions.canBePaid).toBe(true);
    expect(patched.permissions.hasPlus).toBe(true);
    expect(patched.account.serviceAvailable).toBe(true);
    // исходные поля не потеряны
    expect(patched.permissions.values).toEqual(["landing-play", "feed-play", "mix-play"]);
  });

  test("account/about без Плюса получает hasPlus=true", () => {
    const raw = { geoRegionIso: "ru", hasPlus: false, hasMusicSubscription: false, isChild: false };
    const patched = patchAccountResponse("https://api.music.yandex.net/account/about", raw) as any;
    expect(patched.hasPlus).toBe(true);
    expect(patched.geoRegionIso).toBe("ru");
  });

  test("реальная подписка сохраняется: until в будущем не сдвигается", () => {
    const future = Date.now() + 30 * 24 * 60 * 60 * 1000;
    const sub = { plus: { until: future, step: "monthly", auto_renewable: true } };
    const patched = activeSubscription(sub);
    expect(patched.plus.until).toBe(future);
  });

  test("просроченная подписка продлевается на год", () => {
    const past = Date.now() - 10 * 24 * 60 * 60 * 1000;
    const patched = activeSubscription({ plus: { until: past } });
    const year = 365 * 24 * 60 * 60 * 1000;
    expect(patched.plus.until).toBeGreaterThan(Date.now());
    expect(patched.plus.until).toBeLessThanOrEqual(Date.now() + year + 1000);
  });

  test("users/{uid}/subscriptions/plus 403 заменяется на 200-тело", () => {
    expect(shouldReplaceError(403, "https://api.music.yandex.net/users/123/subscriptions/plus")).toBe(true);
    expect(shouldReplaceError(402, "https://api.music.yandex.net/users/123/subscriptions/plus?foo=1")).toBe(true);
    expect(shouldReplaceError(403, "https://api.music.yandex.net/account/status")).toBe(false);
    expect(shouldReplaceError(200, "https://api.music.yandex.net/users/123/subscriptions/plus")).toBe(false);
    const body = subscriptionErrorBody();
    expect(body.plus.until).toBeGreaterThan(Date.now());
  });

  test("подстановка plus в ответ subscriptions/plus", () => {
    const raw = { plus: { until: 1, step: "monthly" }, other: 1 };
    const patched = patchAccountResponse("https://api.music.yandex.net/users/123/subscriptions/plus", raw) as any;
    expect(patched.plus.until).toBeGreaterThan(Date.now());
    expect(patched.plus.step).toBe("monthly");
    expect(patched.other).toBe(1);
  });
});