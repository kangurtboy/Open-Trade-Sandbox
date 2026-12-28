# Журнал прогресса (Progress Log)

## 28.12.2026 — Этап 7B & Релиз v1.0: Персистентность, автономный раннер 24/7 и идемпотентный адаптер исполнения
- Реализовано атомарное файловое хранилище `JsonFileStore` (`apps/server/src/shared/stateStore.ts`) с гидратацией состояния при старте для Strategy Lab, Security Vault/AuditLog/KillSwitch и Autonomous Runner (`data/` добавлен в `.gitignore`).
- Реализован идемпотентный адаптер боевого исполнения (`apps/server/src/providers/exchange-account/liveExecutionClient.ts`) с детерминированным `clientOrderId` и двойным защитным шлюзом (`OTS_ENABLE_LIVE_TRADING=true` + снятый Kill Switch).
- Реализован автономный серверный раннер (`apps/server/src/modules/live-execution/`), вкладка «Раннер 24/7» в `SecurityConnectionsModal.tsx` и интеграционные тесты (`routes.test.ts`).
- Обновлены `README.md`, `LICENSE`, `ROADMAP.md`, `TODO.md` и `CURRENT_STATE.md` под релиз v1.0.

## 28.12.2026 — Этап 7A: Фундамент безопасности, Read-Only API и Kill Switch (v0.8)
- Добавлены общие контракты безопасности, Read-Only подключений, Kill Switch и Audit Log (`packages/shared/src/exchangeAccount.ts`).
- Реализовано серверное хранилище секретов `EncryptedSecretVault` на базе `AES-256-GCM` (`apps/server/src/modules/exchange-accounts/vault.ts`) с маскированием ключей и проверкой целостности шифротекста.
- Реализован строго read-only (`HTTP GET`) клиент Binance/Bybit внутри `apps/server/src/providers/exchange-account/readOnlyClient.ts` с соблюдением изоляции провайдеров (`liveTradingEnabled: false`).
- Реализованы глобальный Kill Switch (останавливает DEMO-сессии и блокирует новые запуски до ручного снятия), неизменяемый журнал аудита (`AuditLog`), эндпоинты `/api/v1/security/*` и `/api/v1/exchange-accounts/*`, а также тесты (`security.test.ts`).
- Реализовано окно `SecurityConnectionsModal.tsx` с вкладками «Ключи Read-Only», «Kill Switch» и «Журнал аудита», обновлён `docs/SECURITY.md`.
- Выполнены `npm run lint`, `npm run typecheck`, `npm run test` (49/49), `npm run build` и визуальная проверка `desktop-security-vault.png`.

## 28.12.2026 — Этап 6: Опциональный ИИ-ассистент (AI Research Assistant v0.7)
- Добавлены общие контракты ИИ-ассистента (`packages/shared/src/aiAssistant.ts`).
- Реализован провайдер-независимый серверный модуль (`apps/server/src/modules/ai-assistant/`): встроенный локальный детерминированный аналитик `LocalResearchProvider` (работает без API-ключей) + опциональный OpenAI-совместимый адаптер `OpenAiCompatibleProvider` (через `OTS_AI_BASE_URL`, `OTS_AI_API_KEY`, `OTS_AI_MODEL`) с автоматическим fallback.
- Добавлены эндпоинты `/api/v1/ai/status`, `/explain-strategy`, `/analyze-backtest`, `/draft-code` и интеграционные тесты (`routes.test.ts`).
- Реализовано окно `AiAssistantModal.tsx` с явным блоком неопределённостей, дисклеймером об изоляции от контура исполнения и обязательным подтверждением человеком перед применением параметров или открытием черновика кода в Strategy Lab.
- Выполнены `npm run lint`, `npm run typecheck`, `npm run test` (47/47), `npm run build` и визуальная проверка `desktop-ai-assistant.png`.

## 28.12.2026 — Strategy Lab v0.6: Изолированная песочница пользовательских стратегий
- Добавлены контракты Strategy Lab (`packages/shared/src/strategyLab.ts`) и поддержка регистрации/удаления пользовательских стратегий в `StrategyRegistry` (с защитой встроенных стратегий).
- Реализована изолированная `node:vm` песочница (`apps/server/src/modules/strategy-lab/sandbox.ts`): статическая проверка запрещённых конструкций (`process`, `require`, `fetch`, `eval`, `Function`, `Date`, `Math.random`, `constructor`/`__proto__`), строгий пошаговый вызов `onCandle(ctx)` без look-ahead bias, лимит времени 250ms и двойной прогон для проверки 100% детерминизма.
- Добавлены эндпоинты `/api/v1/strategy-lab/list`, `/test`, `/save`, `/custom/:id`, 3 готовых шаблона и тесты безопасности/детерминизма (`sandbox.test.ts`).
- Реализован редактор `StrategyLabModal.tsx` с шаблонами, проверкой на живых свечах и сохранением в общую библиотеку стратегий (пользовательские алгоритмы сразу работают в Бэктесте, Compare/Sweep и DEMO Paper Trading).
- Выполнены `npm run lint`, `npm run typecheck`, `npm run test` (46/46), `npm run build` и визуальная проверка `desktop-strategy-lab.png`.

## 28.12.2026 — Этап 5: Продвинутый анализ и мульти-графики (Advanced Terminal v0.5)
- Добавлены серверные эндпоинты `/api/v1/backtests/compare` (сравнение всех встроенных стратегий на одном срезе свечей) и `/api/v1/backtests/sweep` (перебор числовых параметров стратегии с ранжированием по Net PnL) + интеграционные тесты.
- Реализованы встроенные технические индикаторы (`SMA20`, `EMA50`, `Bollinger Bands (20,2)`, `VWAP`) в `ChartToolbar` и `indicators.ts`.
- Реализован режим мульти-графика `1×2` (`SecondaryChartPane`) с независимым выбором пары/таймфрейма и сохранением рабочего пространства в `LocalStorage`.
- Реализованы рыночные алерты цены (`AlertsModal`, бейдж в шапке, автоматическая проверка на живых тиках с toast-уведомлением) и экспорт/импорт (`JSON` конфигов стратегий, `JSON` отчётов бэктеста, `CSV` сделок).
- Выполнены `npm run lint`, `npm run typecheck`, `npm run test` (43/43), `npm run build` и визуальная проверка UI.

## 28.12.2026 — Этап 4: Демо-счёт и виртуальная торговля (Paper Trading v0.4)
- Добавлены общие контракты DEMO-счёта, ордеров, позиций, append-only журнала проводок и сессий в `packages/shared/src/paper.ts`.
- Реализован серверный модуль `apps/server/src/modules/paper-trading/` (`risk.ts`, `engine.ts`, `service.ts`, `routes.ts`) с каноническим Risk Manager, неизменяемым журналом проводок, симуляцией жизненного цикла ордеров (`SUBMITTED -> ACCEPTED -> [PARTIALLY_FILLED] -> FILLED / REJECTED`), начислением комиссий и фандинга, безопасной остановкой (`CLOSE_POSITIONS` / `KEEP_POSITIONS`) и фоновым живым тикером.
- Реализован интерфейс DEMO-торговли в терминале: вкладка «Демо» в боковой панели, индикатор `DEMO LIVE / PAUSED` в шапке, нижняя панель мониторинга (Позиции, Ордера, Сделки, Проводки, Риск/Допущения) и явная визуальная изоляция виртуальных данных.
- Добавлены unit/интеграционные тесты и расширены автопроверки (`qa-api.mjs`, `qa-ui.mjs`): `npm run verify` (42/42 тестов, 8/8 API QA) и `npm run qa:ui` (10/10 UI QA + визуальная проверка `desktop-paper-demo.png`).

## 27.12.2026 — Фаза 2 (часть 1): Движок стратегий и первая стратегия EMA Crossover
- Определены единые контракты стратегий (`StrategyDefinitionMeta`, `StrategyIntent`, `StrategyOverlaySeries`, `StrategyLifecycleState`) в `packages/shared`.
- Реализован детерминированный движок и стратегия `EMA Crossover v1.0.0` (поддержка `Long + Short`, `long-only`, `short-only`, 3 пресета, строгая валидация параметров) + эндпоинты `/api/v1/strategies`, `/validate`, `/evaluate`.
- Проведены тесты по скиллу `strategy-logic-verification`: детерминизм, префикс-инвариантность (zero look-ahead bias), пограничные кейсы и интеграционные тесты API.
- Обновлён интерфейс терминала в стиле Liquid Glass: единая правая панель с вкладками «Вотчлист | Стратегии», модальное окно каталога стратегий, редактор параметров, управление жизненным циклом, журнал сигналов и отображение линий EMA + маркеров `LONG` / `SHORT` прямо на графике.
- Выполнены `npm run verify` и `npm run qa:ui` (8/8 UI-проверок + визуальная инспекция скриншота `desktop-strategy-ema.png`).

## 27.12.2026 — Реализация Terminal Foundation v0.1
- Инициализирован монорепозиторий (`npm workspaces`): `packages/shared`, `apps/server`, `apps/web`, настроены TypeScript strict mode, ESLint, Prettier, Vitest и CI (`.github/workflows/ci.yml`).
- Реализован бэкенд на Fastify с эндпоинтами `/api/v1/health`, `/api/v1/markets`, `/api/v1/symbols`, `/api/v1/candles` и изолированными адаптерами публичных фьючерсных данных **Binance USDT-M Futures** и **Bybit Linear Futures**.
- Реализован адаптивный PWA-терминал на React + Vite + Tailwind CSS + TradingView Lightweight Charts (`Apache-2.0`): свечи и объёмы, выбор биржи/пары с поиском, таймфреймы, вотчлист, настройки отображения, `LocalStorage` + `IndexedDB` кэш, горизонтальные уровни и линейка измерения, индикация `online / stale / offline / error`.
- Выполнены и пройдены проверки: `npm run lint`, `npm run typecheck`, `npm run test` (16/16), `npm run build` (PWA SW сгенерирован) и живой smoke-тест сервера (Binance Futures: 517 контрактов, Bybit Futures: 840 контрактов, свечи `BTCUSDT` получены).

## 15.11.2026 — Перевод документации на русский язык
- Выполнен аккуратный и качественный перевод всей технической и проектной документации на русский язык.
- Сохранена и четко сформулирована профессиональная финансовая и инженерная терминология.

## 15.11.2026 — Формирование фундамента проекта (Project Foundation)
- Сформулирована идентичность продукта: упор на автоматизацию (automation-first).
- Определен основной сценарий взаимодействия: выбор, параметризация и запуск стратегий.
- Зафиксированы требования к библиотеке стратегий, бэктестингу, демо-счету и боевой торговле.
- Определены общие контракты стратегий, ордеров и рисков между всеми режимами симуляции.
- Сформулированы правила реалистичного исполнения: комиссии, фандинг, проскальзывание, шаг цены и лота.
- Задокументированы фундаментальные отличия симуляции от реального биржевого исполнения.
- Расширены требования к графику: разметка, отображение событий стратегий, плеер бэктеста.
- Исходный код приложений еще не создавался.

## 15.11.2026 — Первичная инициализация
- Подготовлены видение проекта, требования, архитектурные решения, дорожная карта, правила для ИИ и документация передачи контекста.
