# YaMod Sync · инструкции для Codex

Отвечай кратко по-русски. Основной продукт — Windows-клиент Яндекс Музыки с совместным прослушиванием. Android вне текущего объёма.

## Как начать

1. Выполни `git status -sb`. Сохрани чужие правки и локальные файлы. В коммит включай только файлы своей задачи.
2. Для продолжения работы прочти [PROGRESS.md](PROGRESS.md). [PLAN.md](PLAN.md) открывай при выборе следующего шага. Идеи в [отдельном списке](docs/FEATURES.md) требуют выбора пользователя.
3. Применяй подходящие навыки, MCP и плагины самостоятельно. Проверь доступность инструмента и прочти его `SKILL.md`, если он есть. Подключай только то, что нужно сейчас.

## Инструменты и расход контекста

- **ponytail full** по умолчанию для кода и ревью. Используй существующие решения, исправляй причину, проверяй затронутые сценарии. Возвращай итог и важные ограничения. Из длинных логов бери ошибки и итоговые строки.
- **graphify** для связей и навигации. Из корня начни с `graphify def ИМЯ` или `graphify callers ИМЯ`. Для обзора — `graphify query RoomPlaybackLoads --depth 1 --budget 250` с нужным символом либо MCP `graphify` (`get_node`, `query_graph`, `affected`). Бюджет приблизительный. Сверяй вывод с кодом. Строки, настройки, IPC и пропущенные вызовы ищи через `rg`.
- Если граф отсутствует или устарел после изменения кода, выполни `graphify update .` из корня. Проверь `graphify hook status` перед ручным обновлением после коммита. Индекс локальный, без LLM. Не загружай целиком граф, отчёт, `CLAUDE.md` или старые планы. В `CLAUDE.md` полезны отдельные разделы о Sonata и синхроне.
- **context7-mcp** и MCP Context7 — для вопросов о версиях API из манифестов и lock-файлов. Запасной источник — официальная документация. Не отправляй приватный код, ключи или логи.
- **frontend-design** для нового интерфейса, **vercel-react-best-practices** для React, **web-design-guidelines** для ревью доступности. **playwright** или браузерный плагин — для веб-страниц. Electron проверяй через CDP на отдельном тестовом профиле с локальным релеем. Проверь автоподключение до запуска.
- **Superpowers** при наличии — `systematic-debugging` для воспроизведения ошибки, `test-driven-development` для регрессий, `verification-before-completion` для итоговой проверки. Если навыки недоступны, выполни эти шаги штатными средствами. `.superpowers/` содержит черновики, `.playwright-mcp/` — журналы. Проверяй подключение через список инструментов текущей сессии.
- **security-threat-model** при изменении границ доверия IPC, WebSocket, загрузки обновлений. Для GitHub Actions и Releases используй доступный GitHub-плагин/MCP или `gh`. Список MCP у Claude в `.mcp.json` не подтверждает их наличие в Codex. Не копируй оттуда ключи.

## Где менять

| Задача | Точки входа |
|---|---|
| Комната, очередь, часы | `crates/proto/src/{message,sync}.rs`, `crates/relay/src/lib.rs`, `crates/core/src/{engine,session,station}.rs` |
| Плеер и мост | `mod/src/mod/features/yandex-sync/{sonata,controller}.ts` → `preload.ts` → `main/yandex-sync.ts` → `crates/bridge/src/{protocol,remote}.rs` |
| Окно | `mod/src/mod/features/ui/{shell,components/sync}`, `ui/lib/shadow.tsx` |
| Личное прослушивание | `mod/src/mod/features/{transitions,uncensored-audio}` |
| Сборка и обновления | `mod/src/types/AppBuild.ts`, `mod/src/patcher/`, `mod/src/mod/main/{updater,update-download}.ts` |

Релей управляет очередью и временем. Громкость остаётся локальной. При смене протокола сверяй `PROTOCOL_VERSION` в Rust и `main/yandex-sync.ts`, совместимость со старым релеем, JSON по stdio и IPC. Не пиши служебные логи в stdout моста.

Строгий TypeScript, `import type`, русские тексты. В UI сохрани токены `--ms-*` и Shadow DOM, порталы Radix размещай через `usePortalContainer()`. Не правь сгенерированные файлы в `.versions` и `dist`. Защищай токены, пароли комнат и данные профиля.

## Проверки и завершение

- Rust из PowerShell в корне — `cargo test --locked --workspace`. Для быстрой проверки моста добавь `-p ymsync-bridge` вместо `--workspace`. Требуется Rust 1.90+.
- В `mod/` — `bun test`, `node node_modules/typescript/bin/tsc -p tsconfig.check.json`, для UI ещё `bun run ui:build`. Проверяй число найденных тестов. Конфигурация охватывает точки входа, зависимости и тесты. Для упаковки см. [README](README.md).
- Переходы Sonata — после `bun run dev` в `mod/` запусти `node scripts/check-transitions.cjs`. Нужны доступный Node модуль `playwright-core` и Chromium (путь можно задать в `CHROMIUM_PATH`). Сценарии используют синтетические дорожки и фрагменты собранной Sonata.
- Логика релиза — `node --test .github/scripts/windows-release.test.mjs` из корня. После изменений поведения дополнительно проверь соответствующий сценарий в клиенте, отделяй результаты симуляции от живых.
- Проверенные изменения Windows-клиента по договорённости с владельцем коммить и отправляй в `main`. Дождись `release.yml`, сверь тег, установщик, `SHA256SUMS.txt` и видимость версии во встроенном обновляторе. Версию назначает CI. Для документации отдельный релиз не нужен.
- После существенной задачи обнови краткий снимок в `PROGRESS.md` и измени `PLAN.md`, если поменялись приоритеты. Укажи, что проверено и что осталось. Не накапливай протокол каждого шага.
