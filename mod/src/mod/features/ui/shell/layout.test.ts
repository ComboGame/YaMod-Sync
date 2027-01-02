import { expect, test } from "bun:test";
import { panelLayout, wheelOpen } from "./layout";

test("Панель оставляет место для плеера и переходит поверх него на узком экране", () => {
  for (const viewport of [360, 640, 959, 960, 1024, 1400, 2560, 3840]) {
    const { width, drawer } = panelLayout(viewport, false, 640);
    expect(drawer).toBe(viewport < 960);
    expect(width).toBeLessThanOrEqual(drawer ? viewport : viewport - 600);
    expect(panelLayout(viewport, true, 12).width).toBe(320);
  }
});

test("Сброс ширины возвращает выбранный ранее вариант", () => {
  expect(panelLayout(1440, true).width).toBe(547);
  expect(panelLayout(1440, false).width).toBe(446);
  expect(panelLayout(1440, true, 400).width).toBe(400);
});

test("Авто учитывает комнату и ширину, ручное раскрытие доступно при любом режиме", () => {
  expect(wheelOpen("auto", false, false, false)).toBe(true);
  expect(wheelOpen("auto", true, true, false)).toBe(false);
  expect(wheelOpen("auto", true, false, true)).toBe(false);
  expect(wheelOpen("remember", false, false, false)).toBe(false);
  expect(wheelOpen("show", false, true, true)).toBe(true);
  for (const mode of ["hide", "auto", "show", "remember"] as const) {
    expect(wheelOpen(mode, false, true, true, true)).toBe(true);
  }
});
