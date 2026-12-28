import vm from 'node:vm';
import {
  normalizeCandles,
  type Candle,
  type StrategyIntent,
  type StrategyIntentAction,
  type StrategyOverlaySeries,
} from '@ots/shared';

const MAX_CODE_LENGTH = 16_000;
const EXECUTION_TIMEOUT_MS = 250;
const MAX_INTENTS = 2_000;

const FORBIDDEN_PATTERNS: readonly { pattern: RegExp; reason: string }[] = [
  { pattern: /\bprocess\b/, reason: 'Запрещён доступ к process' },
  { pattern: /\brequire\b/, reason: 'Запрещён вызов require()' },
  { pattern: /\bimport\b/, reason: 'Запрещены импорты модулей (import)' },
  { pattern: /\bglobal(This)?\b/, reason: 'Запрещён доступ к global / globalThis' },
  { pattern: /\beval\b/, reason: 'Запрещён вызов eval()' },
  { pattern: /\bFunction\b/, reason: 'Запрещён конструктор Function' },
  { pattern: /\b(fetch|XMLHttpRequest|WebSocket)\b/, reason: 'Стратегия не имеет доступа к сети' },
  { pattern: /\b(child_process|fs|net|http|https|os|vm)\b/, reason: 'Запрещён доступ к системным модулям' },
  { pattern: /\b(__proto__|prototype|constructor)\b/, reason: 'Запрещён доступ к прототипам и конструкторам' },
  { pattern: /\bDate\b/, reason: 'Для 100% детерминизма используйте ctx.candle.time вместо Date' },
  { pattern: /\bMath\.random\b/, reason: 'Для 100% детерминизма запрещён Math.random()' },
];

const VALID_ACTIONS = new Set<StrategyIntentAction>([
  'ENTER_LONG',
  'ENTER_SHORT',
  'EXIT_LONG',
  'EXIT_SHORT',
]);

export interface SandboxValidationResult {
  valid: boolean;
  errors: string[];
}

export function validateCustomStrategyCodeStatic(code: string): SandboxValidationResult {
  const errors: string[] = [];
  if (typeof code !== 'string' || code.trim().length === 0) {
    return { valid: false, errors: ['Код стратегии не может быть пустым'] };
  }
  if (code.length > MAX_CODE_LENGTH) {
    errors.push(`Код стратегии превышает лимит ${MAX_CODE_LENGTH} символов`);
  }
  if (!/function\s+onCandle\s*\(/.test(code)) {
    errors.push('Код должен содержать объявление функции function onCandle(ctx) { ... }');
  }

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.pattern.test(code)) {
      errors.push(rule.reason);
    }
  }

  return { valid: errors.length === 0, errors };
}

export interface SandboxRunOutput {
  valid: boolean;
  errors: string[];
  executionMs: number;
  candlesEvaluated: number;
  intents: StrategyIntent[];
  overlays: StrategyOverlaySeries[];
}

/**
 * Evaluates a user strategy strictly candle-by-candle in an isolated node:vm context.
 * Structurally prevents look-ahead bias because `onCandle(ctx)` only ever sees candles[0..i].
 */
export function evaluateCustomStrategyInSandbox(params: {
  strategyId: string;
  strategyVersion: string;
  code: string;
  candles: readonly Candle[];
}): SandboxRunOutput {
  const startedAt = performance.now();
  const staticCheck = validateCustomStrategyCodeStatic(params.code);
  if (!staticCheck.valid) {
    return {
      valid: false,
      errors: staticCheck.errors,
      executionMs: Number((performance.now() - startedAt).toFixed(2)),
      candlesEvaluated: 0,
      intents: [],
      overlays: [],
    };
  }

  const candles = normalizeCandles(params.candles);
  const intents: StrategyIntent[] = [];
  const plotMap = new Map<string, { label: string; color: string; points: { time: number; value: number }[] }>();

  // Pre-compute deterministic EMA caches lazily per period (only up to current index i)
  const emaCache = new Map<number, number[]>();
  const getEmaSeries = (period: number): number[] => {
    const p = Math.max(1, Math.min(200, Math.floor(period)));
    const cached = emaCache.get(p);
    if (cached) return cached;
    const k = 2 / (p + 1);
    const arr = new Array<number>(candles.length);
    for (let j = 0; j < candles.length; j++) {
      arr[j] = j === 0 ? candles[j]!.close : candles[j]!.close * k + arr[j - 1]! * (1 - k);
    }
    emaCache.set(p, arr);
    return arr;
  };

  let currentIndex = 0;
  let position: 'FLAT' | 'LONG' | 'SHORT' = 'FLAT';

  const ctxApi = {
    get index() {
      return currentIndex;
    },
    get position() {
      return position;
    },
    get candle() {
      const c = candles[currentIndex]!;
      return {
        time: c.time,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      };
    },
    sma(period: number): number | null {
      const p = Math.floor(period);
      if (!Number.isFinite(p) || p < 1 || currentIndex < p - 1) return null;
      let sum = 0;
      for (let j = currentIndex - p + 1; j <= currentIndex; j++) {
        sum += candles[j]!.close;
      }
      return sum / p;
    },
    ema(period: number): number | null {
      const p = Math.floor(period);
      if (!Number.isFinite(p) || p < 1 || currentIndex < p - 1) return null;
      return getEmaSeries(p)[currentIndex] ?? null;
    },
    stdDev(period: number): number | null {
      const p = Math.floor(period);
      if (!Number.isFinite(p) || p < 2 || currentIndex < p - 1) return null;
      let sum = 0;
      for (let j = currentIndex - p + 1; j <= currentIndex; j++) sum += candles[j]!.close;
      const mean = sum / p;
      let variance = 0;
      for (let j = currentIndex - p + 1; j <= currentIndex; j++) {
        const diff = candles[j]!.close - mean;
        variance += diff * diff;
      }
      return Math.sqrt(variance / p);
    },
    avgVolume(period: number): number | null {
      const p = Math.floor(period);
      if (!Number.isFinite(p) || p < 1 || currentIndex < p - 1) return null;
      let sum = 0;
      for (let j = currentIndex - p + 1; j <= currentIndex; j++) {
        sum += candles[j]!.volume;
      }
      return sum / p;
    },
    rsi(period: number): number | null {
      const p = Math.floor(period);
      if (!Number.isFinite(p) || p < 2 || currentIndex < p) return null;
      let gains = 0;
      let losses = 0;
      for (let j = currentIndex - p + 1; j <= currentIndex; j++) {
        const diff = candles[j]!.close - candles[j - 1]!.close;
        if (diff > 0) gains += diff;
        else losses += Math.abs(diff);
      }
      const avgGain = gains / p;
      const avgLoss = losses / p;
      if (avgLoss === 0) return 100;
      const rs = avgGain / avgLoss;
      return 100 - 100 / (1 + rs);
    },
    emit(action: string, reason?: string): void {
      if (intents.length >= MAX_INTENTS) return;
      if (!VALID_ACTIONS.has(action as StrategyIntentAction)) return;
      const typedAction = action as StrategyIntentAction;
      const c = candles[currentIndex]!;
      const side =
        typedAction === 'ENTER_LONG' || typedAction === 'EXIT_LONG' ? 'LONG' : 'SHORT';

      intents.push({
        id: `${params.strategyId}-${c.time}-${intents.length + 1}`,
        strategyId: params.strategyId,
        strategyVersion: params.strategyVersion,
        candleTime: c.time,
        price: c.close,
        action: typedAction,
        side,
        reason: typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 160) : typedAction,
      });

      if (typedAction === 'ENTER_LONG') position = 'LONG';
      else if (typedAction === 'ENTER_SHORT') position = 'SHORT';
      else if (
        (typedAction === 'EXIT_LONG' && position === 'LONG') ||
        (typedAction === 'EXIT_SHORT' && position === 'SHORT')
      ) {
        position = 'FLAT';
      }
    },
    plot(label: string, value: number, color = '#38bdf8'): void {
      if (typeof label !== 'string' || !Number.isFinite(value)) return;
      const key = label.slice(0, 32);
      let entry = plotMap.get(key);
      if (!entry) {
        if (plotMap.size >= 6) return;
        entry = {
          label: key,
          color: typeof color === 'string' ? color : '#38bdf8',
          points: [],
        };
        plotMap.set(key, entry);
      }
      entry.points.push({ time: candles[currentIndex]!.time, value });
    },
  };

  try {
    const sandboxGlobal = Object.create(null) as Record<string, unknown>;
    sandboxGlobal.Math = {
      abs: Math.abs,
      min: Math.min,
      max: Math.max,
      sqrt: Math.sqrt,
      pow: Math.pow,
      round: Math.round,
      floor: Math.floor,
      ceil: Math.ceil,
      log: Math.log,
      sign: Math.sign,
    };
    sandboxGlobal.Number = Number;
    sandboxGlobal.Boolean = Boolean;
    sandboxGlobal.String = String;
    sandboxGlobal.__otsCtx = ctxApi;
    sandboxGlobal.__otsCount = candles.length;
    sandboxGlobal.__otsSetIdx = (i: number) => {
      currentIndex = i;
    };

    const vmContext = vm.createContext(sandboxGlobal, {
      codeGeneration: { strings: false, wasm: false },
    });

    const wrappedSource = `
      "use strict";
      ${params.code}
      if (typeof onCandle !== 'function') {
        throw new Error('Функция onCandle(ctx) не найдена');
      }
      for (let __i = 0; __i < __otsCount; __i++) {
        __otsSetIdx(__i);
        onCandle(__otsCtx);
      }
    `;

    const script = new vm.Script(wrappedSource, { filename: 'custom-strategy.js' });
    script.runInContext(vmContext, { timeout: EXECUTION_TIMEOUT_MS });

    const overlays: StrategyOverlaySeries[] = Array.from(plotMap.entries()).map(
      ([id, entry], idx) => ({
        id: `custom-${idx}-${id}`,
        label: entry.label,
        color: entry.color,
        lineWidth: 2,
        points: entry.points,
      }),
    );

    return {
      valid: true,
      errors: [],
      executionMs: Number((performance.now() - startedAt).toFixed(2)),
      candlesEvaluated: candles.length,
      intents,
      overlays,
    };
  } catch (error) {
    const rawMsg =
      error instanceof Error
        ? error.message
        : typeof (error as { message?: unknown } | null)?.message === 'string'
          ? String((error as { message: string }).message)
          : '';
    const message = rawMsg || 'Ошибка выполнения стратегии в песочнице';
    return {
      valid: false,
      errors: [message],
      executionMs: Number((performance.now() - startedAt).toFixed(2)),
      candlesEvaluated: candles.length,
      intents: [],
      overlays: [],
    };
  }
}
