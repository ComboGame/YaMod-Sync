import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

// Bun doesn't return CSS text for Vite's ?inline imports.
mock.module("../index.css?inline", () => ({ default: "" }));
mock.module("sonner/dist/styles.css?inline", () => ({ default: "" }));
const { DiscordRPC } = await import("./discord-rpc");

test("Discord settings include separate toggles for both public links and a labelled short status", () => {
  const html = renderToStaticMarkup(<DiscordRPC />);
  expect(html).toContain("Кнопка «Открыть трек»");
  expect(html).toContain("Кнопка «Яндекс Музыка Sync»");
  expect(html).toContain("Короткий статус");
  expect(html).toContain("Только другие пользователи Discord видят кнопки");
  expect(html.match(/role="switch"/g)).toHaveLength(3);
  expect(html).toContain("role=\"combobox\"");
});
