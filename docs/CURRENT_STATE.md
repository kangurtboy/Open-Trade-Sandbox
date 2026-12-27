# Текущий статус проекта (Current State)

Последнее обновление: 27.12.2026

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
- Заполнение реквизитов правообладателя в `LICENSE`.
- Технология безопасной изоляции (песочницы) для пользовательского кода на этапе Strategy Lab.

## Текущая задача
Реализованы и проверены **Этап 1 (Terminal Foundation v0.1)**, **Этап 2 (Библиотека стратегий v0.2: EMA, RSI, MACD, Grid)** и **Этап 3 (Движок бэктестинга v0.3 с депозитом $100 по умолчанию, реальными комиссиями и историческим фандингом с Binance/Bybit Futures, Risk Manager, Equity Curve и таблицей сделок)**. Следующий этап — **Этап 4: Демо-счет и виртуальная торговля (Paper Trading)**.
