import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

import { UncensoredAudio } from "@ui/components/uncensored-audio";
import { getShell, openSettings, setShell } from "./shell-state";

test("the settings shortcut opens appearance and accepts a direct features destination", () => {
  try {
    openSettings();
    expect(getShell().settings).toBe("appearance");
    openSettings("features");
    expect(getShell().settings).toBe("features");
  } finally {
    setShell({ settings: null });
  }
});

test("uncensored audio settings offer both switches without editing saved replacements", () => {
  const html = renderToStaticMarkup(<UncensoredAudio />);

  expect(html).toContain("Подменять аудио");
  expect(html).toContain("Добавлять архивные треки в Мою волну");
  expect(html.match(/role="switch"/g)).toHaveLength(2);
  expect(html).not.toContain("<form");
  expect(html).not.toContain('data-slot="input"');
});
