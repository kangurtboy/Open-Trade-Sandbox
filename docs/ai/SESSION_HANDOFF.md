# Передача контекста сессии (Session Handoff)

## Проект
Open Trade Sandbox — терминал для алгоритмической торговли и песочница стратегий с упором на автоматизацию (automation-first).

## Текущее состояние
Реализован и проверен **Этап 1: Terminal Foundation v0.1**:
- Монорепозиторий `npm workspaces` (`packages/shared`, `apps/server`, `apps/web`).
- Бэкенд на Fastify с адаптерами **Binance USDT-M Futures** и **Bybit Linear Futures** (только фьючерсы, публичный REST).
- PWA-терминал на React + Vite + Tailwind CSS + TradingView Lightweight Charts (`Apache-2.0`) с графиком свечей/объёмов, выбором пары, таймфреймами, вотчлистом, настройками, `LocalStorage`/`IndexedDB`, базовой разметкой и обработкой сетевых состояний.
- Все проверки зелёные: `npm run lint`, `npm run typecheck`, `npm run test` (16/16), `npm run build` и живой smoke-тест API против Binance и Bybit Futures.

## Ближайшая задача
Начать **Этап 2: Библиотека стратегий (Strategy Library)** — определить детерминированный контракт стратегий и схему валидации параметров в `packages/shared` и реализовать первые встроенные стратегии (EMA crossover, RSI, MACD, Grid) с визуализацией событий на графике.

## Открытые вопросы
- Реквизиты автора в `LICENSE`.
- Технология безопасной изоляции (песочницы) для пользовательских стратегий на этапе Strategy Lab.

## Контрольный список при завершении сессии
- [x] Обновлены `CURRENT_STATE.md`, `PROGRESS.md`, `TODO.md`, `ROADMAP.md`, `CHANGELOG.md`.
- [x] Проверено соответствие архитектурным записям в `DECISIONS.md`.
- [x] Зафиксированы известные риски и ограничения.
- [x] Сформулирована четкая задача для следующего шага разработки.
