# Текущий статус проекта (Current State)

Последнее обновление: 28.12.2026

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
Реализован релиз **v1.0 (Этапы 1–7)**: терминал PWA, библиотека стратегий, бэктестинг + Compare/Sweep, DEMO Paper Trading, индикаторы и 1×2 мульти-график, алерты, экспорт/импорт, изолированная Strategy Lab (`node:vm`), опциональный ИИ-ассистент, серверное `AES-256-GCM` хранилище, Read-Only API, Kill Switch, Audit Log, персистентное файловое хранилище (`JsonFileStore`), идемпотентный адаптер исполнения и автономный серверный раннер 24/7 (`OTS_ENABLE_LIVE_TRADING=false` по умолчанию).
