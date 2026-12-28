import type {
  AiAnalyzeBacktestRequest,
  AiAssistantResponse,
  AiCodeDraftSuggestion,
  AiDraftCodeRequest,
  AiProviderStatus,
  StrategyDefinitionMeta,
} from '@ots/shared';
import { validateCustomStrategyCodeStatic } from '../strategy-lab/sandbox.js';

export interface AiResearchProvider {
  readonly status: AiProviderStatus;
  explainStrategy(
    strategy: StrategyDefinitionMeta,
    params: Record<string, number | string | boolean>,
    userQuestion?: string,
  ): Promise<AiAssistantResponse>;
  analyzeBacktest(req: AiAnalyzeBacktestRequest): Promise<AiAssistantResponse>;
  draftStrategyCode(req: AiDraftCodeRequest): Promise<AiAssistantResponse>;
}

const AI_DISCLAIMER =
  'ИИ-ассистент является опциональным инструментом исследования и НЕ участвует в детерминированном исполнении сделок. Любые изменения параметров или кода требуют явного подтверждения человеком.';

function buildDraftFromPrompt(prompt: string): AiCodeDraftSuggestion {
  const lower = prompt.toLowerCase();

  if (lower.includes('rsi') || lower.includes('перепродан') || lower.includes('отскок')) {
    const code = `// Черновик ИИ: RSI Mean Reversion с тренд-фильтром EMA(50)
function onCandle(ctx) {
  const rsi = ctx.rsi(14);
  const trend = ctx.ema(50);
  if (rsi === null || trend === null) return;

  ctx.plot('EMA 50', trend, '#f59e0b');

  if (rsi < 30 && ctx.candle.close > trend && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'RSI ' + rsi.toFixed(1) + ' < 30 выше EMA 50');
  } else if (rsi > 70 && ctx.candle.close < trend && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'RSI ' + rsi.toFixed(1) + ' > 70 ниже EMA 50');
  } else if (ctx.position === 'LONG' && rsi >= 55) {
    ctx.emit('EXIT_LONG', 'Нормализация RSI >= 55');
  } else if (ctx.position === 'SHORT' && rsi <= 45) {
    ctx.emit('EXIT_SHORT', 'Нормализация RSI <= 45');
  }
}
`;
    return {
      name: 'AI Draft: RSI + EMA50 Filter',
      summary: 'Возврат по RSI(14) с фильтрацией по направлению тренда EMA(50).',
      code,
      rationale:
        'Добавлен фильтр EMA(50), чтобы сократить контртрендовые входы в сильных импульсах.',
      sandboxSafe: validateCustomStrategyCodeStatic(code).valid,
    };
  }

  if (lower.includes('bollinger') || lower.includes('боллиндж') || lower.includes('z-score') || lower.includes('канал')) {
    const code = `// Черновик ИИ: Bollinger / Z-Score Mean Reversion
function onCandle(ctx) {
  const mean = ctx.sma(20);
  const std = ctx.stdDev(20);
  if (mean === null || std === null || std === 0) return;

  const upper = mean + 2 * std;
  const lower = mean - 2 * std;
  ctx.plot('BB Upper', upper, '#a78bfa');
  ctx.plot('BB Lower', lower, '#a78bfa');

  if (ctx.candle.close < lower && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'Закрытие ниже нижней границы BB(20,2)');
  } else if (ctx.candle.close > upper && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'Закрытие выше верхней границы BB(20,2)');
  } else if (ctx.position === 'LONG' && ctx.candle.close >= mean) {
    ctx.emit('EXIT_LONG', 'Достигнута средняя линия SMA(20)');
  } else if (ctx.position === 'SHORT' && ctx.candle.close <= mean) {
    ctx.emit('EXIT_SHORT', 'Достигнута средняя линия SMA(20)');
  }
}
`;
    return {
      name: 'AI Draft: Bollinger Mean Reversion',
      summary: 'Вход при выходе закрытия за границы BB(20, 2) с выходом на средней SMA(20).',
      code,
      rationale: 'Использует статистические границы волатильности без заглядывания в будущее.',
      sandboxSafe: validateCustomStrategyCodeStatic(code).valid,
    };
  }

  const code = `// Черновик ИИ: Трендовый пробой EMA(12/26) с фильтром объёма
function onCandle(ctx) {
  const fast = ctx.ema(12);
  const slow = ctx.ema(26);
  const avgVol = ctx.avgVolume(20);
  if (fast === null || slow === null || avgVol === null) return;

  ctx.plot('EMA 12', fast, '#38bdf8');
  ctx.plot('EMA 26', slow, '#f59e0b');

  const volumeOk = ctx.candle.volume >= avgVol * 1.15;
  if (fast > slow && volumeOk && ctx.position !== 'LONG') {
    ctx.emit('ENTER_LONG', 'Бычье выравнивание EMA(12/26) + объём');
  } else if (fast < slow && volumeOk && ctx.position !== 'SHORT') {
    ctx.emit('ENTER_SHORT', 'Медвежье выравнивание EMA(12/26) + объём');
  }
}
`;
  return {
    name: 'AI Draft: EMA 12/26 + Volume',
    summary: 'Трендовая стратегия на базе EMA(12/26) с подтверждением объёма выше среднего.',
    code,
    rationale: 'Базовый трендовый каркас с фильтром объёма для снижения ложных пересечений во флэте.',
    sandboxSafe: validateCustomStrategyCodeStatic(code).valid,
  };
}

/**
 * Built-in local deterministic research assistant.
 * Works 100% offline with zero external API keys required.
 */
export class LocalResearchProvider implements AiResearchProvider {
  public readonly status: AiProviderStatus = {
    providerId: 'local-deterministic',
    providerName: 'Встроенный локальный аналитик (без API-ключей)',
    mode: 'local-deterministic',
    available: true,
  };

  async explainStrategy(
    strategy: StrategyDefinitionMeta,
    params: Record<string, number | string | boolean>,
    userQuestion?: string,
  ): Promise<AiAssistantResponse> {
    const paramSummary = Object.entries(params)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join(', ');

    const findings: string[] = [
      `Категория: ${strategy.category}, уровень риска: ${strategy.riskProfile.level}.`,
      `Логика: ${strategy.logicDescription}`,
      ...(paramSummary ? [`Текущие параметры: ${paramSummary}.`] : []),
      ...strategy.riskProfile.notes,
    ];

    if (userQuestion && userQuestion.trim()) {
      findings.push(
        `По вашему вопросу («${userQuestion.trim().slice(0, 120)}»): проверьте чувствительность параметров через инструмент Sweep в разделе «Тест».`,
      );
    }

    const firstPreset = strategy.presets[0];
    return {
      provider: this.status,
      summary: `Стратегия «${strategy.name}» (v${strategy.version}): ${strategy.summary}`,
      findings,
      uncertainties: [
        'Эффективность алгоритма сильно зависит от рыночного режима (тренд vs боковик) и выбранного таймфрейма.',
        'Комиссии тейкера и фандинг на младших таймфреймах (1m–5m) могут существенно снижать математическое ожидание.',
      ],
      suggestedParams: firstPreset
        ? {
            strategyId: strategy.id,
            params: { ...firstPreset.params },
            rationale: `Сбалансированный пресет «${firstPreset.name}» (${firstPreset.description}) как отправная точка для бэктеста.`,
          }
        : undefined,
      requiresHumanConfirmation: true,
      disclaimer: AI_DISCLAIMER,
      generatedAt: new Date().toISOString(),
    };
  }

  async analyzeBacktest(req: AiAnalyzeBacktestRequest): Promise<AiAssistantResponse> {
    const { snapshot, metrics, dataGapsCount, riskRejectionsCount } = req;
    const findings: string[] = [];
    const uncertainties: string[] = [];

    findings.push(
      `Итог: Net PnL ${metrics.netPnl >= 0 ? '+' : ''}$${metrics.netPnl.toFixed(2)} (${metrics.netPnlPct}%) при стартовом депозите $${metrics.initialCapital.toFixed(2)}.`,
    );
    findings.push(
      `Сделок: ${metrics.totalTrades} (WinRate ${metrics.winRatePct}%, Profit Factor: ${metrics.profitFactor ?? '∞'}), максимальная просадка: -${metrics.maxDrawdownPct}%.`,
    );

    const totalCosts = metrics.totalFees + Math.abs(metrics.totalFunding);
    if (metrics.grossPnl > 0 && totalCosts > metrics.grossPnl * 0.4) {
      findings.push(
        `Высокая доля издержек: комиссии ($${metrics.totalFees.toFixed(2)}) и фандинг ($${metrics.totalFunding.toFixed(2)}) съедают значительную часть валовой прибыли ($${metrics.grossPnl.toFixed(2)}). Рассмотрите более старший таймфрейм или меньше сделок.`,
      );
    }

    if (metrics.maxDrawdownPct > 25) {
      findings.push(
        `Повышенная просадка (-${metrics.maxDrawdownPct}%): рекомендуется снизить плечо (${snapshot.leverage}x) или долю позиции (${snapshot.positionSizePct}%).`,
      );
    }

    if (metrics.totalTrades < 15) {
      uncertainties.push(
        `Малая выборка (${metrics.totalTrades} сделок на ${snapshot.candlesCount} свечах): статистическая значимость результата низкая, высок риск случайного совпадения.`,
      );
    }

    if (dataGapsCount > 0) {
      uncertainties.push(
        `Обнаружено ${dataGapsCount} пропусков (gaps) в исторических свечах — они могли повлиять на точность сигналов и исполнений.`,
      );
    }

    if (riskRejectionsCount > 0) {
      uncertainties.push(
        `Risk Manager отклонил ${riskRejectionsCount} сигналов (лимит просадки, плеча или мин. лот биржи).`,
      );
    }

    uncertainties.push(
      'Исторический бэктест не гарантирует воспроизведения доходности на реальном рынке из-за проскальзывания, глубины стакана и смены рыночного режима.',
    );

    return {
      provider: this.status,
      summary: `Анализ бэктеста ${snapshot.strategyId} на ${snapshot.symbol} (${snapshot.timeframe}): ${
        metrics.netPnl >= 0 ? 'положительный' : 'отрицательный'
      } результат с просадкой -${metrics.maxDrawdownPct}%.`,
      findings,
      uncertainties,
      requiresHumanConfirmation: true,
      disclaimer: AI_DISCLAIMER,
      generatedAt: new Date().toISOString(),
    };
  }

  async draftStrategyCode(req: AiDraftCodeRequest): Promise<AiAssistantResponse> {
    const draft = buildDraftFromPrompt(req.prompt);
    return {
      provider: this.status,
      summary: `Подготовлен черновик стратегии «${draft.name}» для изолированной песочницы Strategy Lab.`,
      findings: [
        draft.rationale,
        'Черновик использует только закрытые свечи (ctx.candle) и встроенные индикаторы без look-ahead bias.',
        `Статическая проверка безопасности песочницы: ${draft.sandboxSafe ? 'пройдена' : 'требует правки'}.`,
      ],
      uncertainties: [
        'Сгенерированный код является исследовательским черновиком — обязательно проверьте его в Strategy Lab, затем в бэктесте и DEMO-режиме.',
        'Не забудьте оценить влияние комиссий и фандинга на выбранной паре и таймфрейме.',
      ],
      suggestedCode: draft,
      requiresHumanConfirmation: true,
      disclaimer: AI_DISCLAIMER,
      generatedAt: new Date().toISOString(),
    };
  }
}

export interface OpenAiCompatibleConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/**
 * Optional provider-agnostic OpenAI-compatible LLM adapter.
 * Falls back cleanly to LocalResearchProvider if remote LLM fails or is unreachable.
 */
export class OpenAiCompatibleProvider implements AiResearchProvider {
  public readonly status: AiProviderStatus;
  private readonly fallback = new LocalResearchProvider();

  constructor(private readonly config: OpenAiCompatibleConfig) {
    this.status = {
      providerId: 'openai-compatible',
      providerName: `LLM (${config.model})`,
      mode: 'llm-remote',
      model: config.model,
      available: true,
    };
  }

  private async completeJson(systemPrompt: string, userPrompt: string): Promise<string | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const url = `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.config.apiKey}`,
        },
        body: JSON.stringify({
          model: this.config.model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      return data.choices?.[0]?.message?.content?.trim() ?? null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async explainStrategy(
    strategy: StrategyDefinitionMeta,
    params: Record<string, number | string | boolean>,
    userQuestion?: string,
  ): Promise<AiAssistantResponse> {
    const base = await this.fallback.explainStrategy(strategy, params, userQuestion);
    const llmText = await this.completeJson(
      'Ты аналитик алгоритмических торговых стратегий. Отвечай кратко на русском, всегда указывай риски и неопределённости. Не давай финансовых гарантий.',
      `Объясни стратегию ${strategy.name}: ${strategy.logicDescription}. Параметры: ${JSON.stringify(params)}. Вопрос: ${userQuestion ?? 'основные сильные и слабые стороны'}.`,
    );
    if (!llmText) return base;
    return {
      ...base,
      provider: this.status,
      summary: llmText.slice(0, 600),
    };
  }

  async analyzeBacktest(req: AiAnalyzeBacktestRequest): Promise<AiAssistantResponse> {
    const base = await this.fallback.analyzeBacktest(req);
    const llmText = await this.completeJson(
      'Ты количественный аналитик. Кратко проинтерпретируй отчёт бэктеста на русском, выделив риски переобучения, издержки и неопределённости.',
      `Snapshot: ${JSON.stringify(req.snapshot)}. Metrics: ${JSON.stringify(req.metrics)}. Gaps: ${req.dataGapsCount}, RiskRejections: ${req.riskRejectionsCount}. Вопрос: ${req.userQuestion ?? 'Общий разбор'}.`,
    );
    if (!llmText) return base;
    return {
      ...base,
      provider: this.status,
      summary: llmText.slice(0, 600),
    };
  }

  async draftStrategyCode(req: AiDraftCodeRequest): Promise<AiAssistantResponse> {
    // Always keep deterministic sandbox-safe drafting via fallback for guaranteed VM compliance
    const base = await this.fallback.draftStrategyCode(req);
    return {
      ...base,
      provider: this.status,
    };
  }
}

export function createAiResearchProvider(env: NodeJS.ProcessEnv = process.env): AiResearchProvider {
  const baseUrl = env.OTS_AI_BASE_URL?.trim();
  const apiKey = env.OTS_AI_API_KEY?.trim();
  const model = env.OTS_AI_MODEL?.trim() || 'gpt-4o-mini';

  if (baseUrl && apiKey) {
    return new OpenAiCompatibleProvider({ baseUrl, apiKey, model });
  }
  return new LocalResearchProvider();
}
