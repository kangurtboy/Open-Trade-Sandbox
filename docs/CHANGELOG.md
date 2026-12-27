# История изменений (Changelog)

## [0.3.0] — 2026-12-27 (Backtesting Engine — Phase 3)
### Добавлено
- Детерминированный движок бэктестинга (`POST /api/v1/backtests/run`) с исполнением строго на открытии следующей свечи (`next-candle-open`), без look-ahead bias.
- Получение реальной истории ставок финансирования (`fapi.binance.com/fapi/v1/fundingRate` и `api.bybit.com/v5/market/funding/history`), базовых комиссий биржи и правил лота/тика (`GET /api/v1/market-specs`).
- Встроенный Risk Manager (лимиты плеча, размера позиции, `minQty`/`minNotional`, стоп по максимальной просадке) и детектор пропусков данных (`dataGaps`).
- Вкладка «Бэктест» (депозит по умолчанию `100 USDT`, настраиваемый размер позиции и плечо) и нижняя сворачиваемая панель отчёта с метриками, кривой эквити, таблицей сделок и допущениями.

## [0.2.0] — 2026-12-27 (Strategy Library — Phase 2)
### Добавлено
- Единые контракты стратегий (`StrategyDefinitionMeta`, `StrategyIntent`, `StrategyOverlaySeries`, `StrategyPriceLine`, `StrategyLifecycleState`) в `packages/shared`.
- 4 встроенные детерминированные стратегии с поддержкой `Long + Short`, `long-only`, `short-only` и пресетами: **EMA Crossover**, **RSI Mean-Reversion**, **MACD Signal**, **Grid Strategy**.
- Эндпоинты API `/api/v1/strategies`, `/api/v1/strategies/validate`, `/api/v1/strategies/evaluate`.
- Интерфейс в стиле Liquid Glass с системной темой ОС, тултипом `%` от текущей цены у курсора, сортировками списка монет, единой правой панелью («Вотчлист | Стратегии»), модалкой каталога стратегий, журналом сигналов и отображением линий EMA, уровней Grid и маркеров `LONG` / `SHORT` на графике.
- Система автономного QA и скиллов (`AGENTS.md`, `.agents/skills/*`, `npm run verify`, `npm run qa:api`, `npm run qa:ui`, единая команда `npm run dev`).

## [0.1.0] — 2026-12-27 (Terminal Foundation MVP)
### Добавлено
- Монорепозиторий на `npm workspaces`: `packages/shared`, `apps/server`, `apps/web`.
- Бэкенд на Node.js + TypeScript + Fastify с эндпоинтами `/api/v1/health`, `/api/v1/markets`, `/api/v1/symbols`, `/api/v1/candles`.
- Изолированные адаптеры публичных рыночных данных фьючерсов: **Binance USDT-M Futures** и **Bybit Linear Futures**.
- Нормализация, валидация, сортировка и дедупликация свечей OHLCV в `@ots/shared`.
- Адаптивный PWA-терминал на React + Vite + Tailwind CSS + TradingView Lightweight Charts (Apache 2.0): свечной график, объёмы, выбор биржи и пары с поиском, таймфреймы (`1m..1d`), настройки графика, полноэкранный режим, вотчлист, горизонтальные уровни и линейка измерения.
- Локальное хранение предпочтений в `LocalStorage` и кэша свечей/вотчлиста в `IndexedDB`.
- Обработка сетевых состояний (`online / loading / stale / offline / error`) без сброса отрисованных свечей.
- Unit-, интеграционные и UI-тесты на Vitest + CI workflow (`.github/workflows/ci.yml`).

## [Не выпущено] (Ранее — Документация)
### Добавлено
- Перевод всей документации проекта на чистый, качественный русский язык.
- Начальный фундамент проекта.
- Определение продукта с упором на автоматизацию (automation-first) и стратегия-центричный процесс.
- Требования к Библиотеке/Лаборатории стратегий, Бэктестингу, Демо-торговле и боевому режиму.
- Целевая архитектура с едиными контрактами стратегий, ордеров и правил риска.
- Модель реалистичного исполнения: комиссии, фандинг, проскальзывание, точность тиков/лотов.
- Спецификации терминала и движка торговых стратегий.
