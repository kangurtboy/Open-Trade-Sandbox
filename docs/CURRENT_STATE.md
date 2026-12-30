# Текущий статус проекта (Current State)

Последнее обновление: 30.12.2026

## Утвержденное направление
- **Название:** Open Trade Sandbox.
- **Суть продукта:** платформа для алгоритмической торговли и лаборатория стратегий с упором на автоматизацию (automation-first).
- **Основной рабочий процесс:** выбор, настройка, тестирование и запуск алгоритмов. Ручное выставление заявок не является ключевым сценарием.
- **Клиент:** PWA (React + TypeScript + Vite + Tailwind CSS + TradingView Lightweight Charts).
- **Сервер:** Node.js + TypeScript + Fastify (модульный монолит).
- **Провайдеры данных v0.1:** Binance USDT-M Futures (`binance-futures`) и Bybit Linear Futures (`bybit-futures`) — публичные REST API фьючерсов.
- **Лицензия:** MIT (Lightweight Charts `4.2.x` подтверждена под `Apache-2.0`).

## Реализованный фундамент (Terminal Foundation v0.1)
- Создан монорепозиторий на `npm workspaces`: `packages/shared`, `apps/server`, `apps/web`.
- Настроены TypeScript `strict` mode, ESLint, Prettier, Vitest и GitHub Actions CI (`.github/workflows/ci.yml`).
- Реализован бэкенд Fastify с эндпоинтами `/api/v1/health`, `/api/v1/markets`, `/api/v1/symbols`, `/api/v1/candles`, валидацией query-параметров, таймаутами, экспоненциальным backoff и кэшированием списка контрактов.
- Реализованы изолированные адаптеры для **Binance USDT-M Futures** и **Bybit Linear Futures** с нормализацией и валидацией свечей OHLCV.
- Реализован адаптивный PWA-терминал: свечной график + гистограмма объёмов, выбор биржи/пары с debounce-поиском, переключатель таймфреймов (`1m..1d`), настройки графика (тема, цвета, сетка, шкала, объёмы, полноэкранный режим), вотчлист, локальное хранение (`LocalStorage` + `IndexedDB`), базовые инструменты разметки (горизонтальные уровни, линейка), обработка `online / loading / stale / offline / error` без потери отрисованных свечей.
- Проведены проверки: `lint`, `typecheck`, `build` (включая PWA Service Worker), 16 unit/интеграционных/UI тестов и живой smoke-тест API против Binance и Bybit Futures.

## Вопросы, открытые для следующих этапов
- Все ключевые этапы дорожной карты (Этапы 0–7) реализованы.

## Текущая задача
Реализован релиз **v1.0 (Этапы 1–7)** + завершены критические правки торгового ядра (Maker TP, изолированная ликвидация, защита от фантомного SL на свече входа, `trailingActivationPct`, фикс `EMA(200) EXIT`, зонная логика `Grid`, пагинация до 5 000 свечей, встроенный Walk-Forward 70/30 IS/OOS и живой WebSocket-стрим с кэшированием).

Подготовлены аудит, спецификация и эталонная документация для **Этапа 8 — AI Strategy Research Lab** (`docs/RESEARCH_LAB_AUDIT_AND_SPEC.md`, `docs/TRADING_METRICS.md`, обновлены `docs/ROADMAP.md` и `docs/TODO.md`). Ожидается утверждение архитектурных решений пользователем перед стартом реализации Фазы 8A.
