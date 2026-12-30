import type {
  EvidenceConfidenceLevel,
  ResearchBreakdownRow,
  ResearchCampaignAiReport,
  ResearchCampaignManifest,
  ResearchCitedClaim,
  ResearchExperimentDetail,
  ResearchExperimentSummary,
  ResearchRiskFlag,
} from '@ots/shared';

const ANALYST_DISCLAIMER =
  'ИИ-аналитик оценивает весь исторический датасет кампании (включая убыточные и неудавшиеся прогоны). Корреляция на истории не доказывает причинность и не гарантирует будущую доходность. ИИ никогда не одобряет автоматический перевод стратегии в Live Trading.';

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
  return Number(raw.toFixed(2));
}

function buildBreakdown(
  completed: ResearchExperimentSummary[],
  keyFn: (e: ResearchExperimentSummary) => string,
): ResearchBreakdownRow[] {
  const groups = new Map<string, ResearchExperimentSummary[]>();
  for (const exp of completed) {
    const k = keyFn(exp);
    const list = groups.get(k) ?? [];
    list.push(exp);
    groups.set(k, list);
  }

  const rows: ResearchBreakdownRow[] = [];
  for (const [key, list] of groups.entries()) {
    const sorted = [...list].sort(
      (a, b) => (b.metrics?.netPnlPct ?? -Infinity) - (a.metrics?.netPnlPct ?? -Infinity),
    );
    const returns = list.map((e) => e.metrics?.netPnlPct ?? 0);
    const dds = list.map((e) => e.metrics?.maxDrawdownPct ?? 0);
    const tradeCounts = list.map((e) => e.metrics?.totalTrades ?? 0);
    rows.push({
      key,
      experimentsCount: list.length,
      profitableCount: list.filter((e) => (e.metrics?.netPnlPct ?? 0) > 0).length,
      medianNetPnlPct: median(returns),
      medianDrawdownPct: median(dds),
      medianTrades: Math.round(median(tradeCounts)),
      bestExperimentId: sorted[0]!.id,
      worstExperimentId: sorted[sorted.length - 1]!.id,
    });
  }

  return rows.sort((a, b) => b.medianNetPnlPct - a.medianNetPnlPct);
}

/**
 * Evidence-Based AI Research Analyst (Phase 8C).
 * Evaluates the ENTIRE campaign dataset (winners + losers + failures), cites exact
 * EXP-xxxx identifiers for every empirical claim, detects overfitting/fee/outlier risks,
 * and separates Facts, Statistical Findings, Explanations, Hypotheses, and Recommendations.
 */
export function generateCampaignAiReport(
  manifest: ResearchCampaignManifest,
  getDetail: (expId: string) => ResearchExperimentDetail | null,
): ResearchCampaignAiReport {
  const completed = manifest.experiments.filter(
    (e) => e.status === 'completed' && e.metrics !== undefined,
  );
  const failed = manifest.experiments.filter((e) => e.status === 'failed');
  const profitable = completed.filter((e) => (e.metrics?.netPnlPct ?? 0) > 0);
  const losing = completed.filter((e) => (e.metrics?.netPnlPct ?? 0) <= 0);

  const sortedByPnl = [...completed].sort(
    (a, b) => (b.metrics?.netPnlPct ?? -Infinity) - (a.metrics?.netPnlPct ?? -Infinity),
  );
  const best = sortedByPnl[0] ?? null;
  const worst = sortedByPnl.length > 0 ? sortedByPnl[sortedByPnl.length - 1]! : null;
  const allCompletedIds = completed.map((e) => e.id);

  const medianNetPnlPct = median(completed.map((e) => e.metrics!.netPnlPct));
  const medianDdPct = median(completed.map((e) => e.metrics!.maxDrawdownPct));
  const medianTrades = median(completed.map((e) => e.metrics!.totalTrades));
  const profitableRatio = completed.length > 0 ? profitable.length / completed.length : 0;

  const bySymbol = buildBreakdown(completed, (e) => e.symbol);
  const byTimeframe = buildBreakdown(completed, (e) => e.timeframe);

  const riskFlags: ResearchRiskFlag[] = [];
  const observedFacts: ResearchCitedClaim[] = [];
  const statisticalFindings: ResearchCitedClaim[] = [];
  const possibleExplanations: ResearchCitedClaim[] = [];
  const hypotheses: string[] = [];
  const recommendations: string[] = [];

  if (completed.length === 0) {
    riskFlags.push({
      code: 'INSUFFICIENT_SAMPLE_SIZE',
      severity: 'critical',
      message: 'В кампании нет ни одного завершённого эксперимента для анализа.',
      experimentIds: failed.map((e) => e.id),
    });
  } else {
    observedFacts.push({
      statement: `Завершено ${completed.length} из ${manifest.totalExperiments} экспериментов (${profitable.length} прибыльных, ${losing.length} убыточных/нулевых${failed.length > 0 ? `, ${failed.length} с ошибкой` : ''}). Медианная доходность: ${medianNetPnlPct >= 0 ? '+' : ''}${medianNetPnlPct.toFixed(2)}%, медианная макс. просадка: -${medianDdPct.toFixed(2)}%.`,
      experimentIds: allCompletedIds.slice(0, 20),
    });

    if (best && worst) {
      observedFacts.push({
        statement: `Лучший результат показал ${best.id} (${best.symbol} ${best.timeframe}): ${best.metrics!.netPnlPct >= 0 ? '+' : ''}${best.metrics!.netPnlPct.toFixed(2)}% за ${best.metrics!.totalTrades} сд. (DD -${best.metrics!.maxDrawdownPct.toFixed(2)}%). Худший результат — ${worst.id} (${worst.symbol} ${worst.timeframe}): ${worst.metrics!.netPnlPct.toFixed(2)}% (DD -${worst.metrics!.maxDrawdownPct.toFixed(2)}%).`,
        experimentIds: best.id === worst.id ? [best.id] : [best.id, worst.id],
      });
    }

    if (failed.length > 0) {
      riskFlags.push({
        code: 'FAILED_EXPERIMENTS_PRESENT',
        severity: 'warning',
        message: `${failed.length} эксперимент(ов) завершились с ошибкой и не вошли в статистику доходности.`,
        experimentIds: failed.map((e) => e.id),
      });
    }

    // 1. Sample size check
    const lowSampleExps = completed.filter((e) => (e.metrics?.totalTrades ?? 0) < 30);
    if (medianTrades < 30 || completed.length < 5) {
      riskFlags.push({
        code: 'INSUFFICIENT_SAMPLE_SIZE',
        severity: 'critical',
        message: `Недостаточный размер выборки: медианное число сделок ${Math.round(medianTrades)} (< 30) или мало экспериментов (${completed.length}).`,
        experimentIds: lowSampleExps.slice(0, 15).map((e) => e.id),
      });
      recommendations.push(
        'Увеличьте глубину истории до 2 000–5 000 свечей, чтобы каждый эксперимент содержал минимум 30–100 сделок.',
      );
    }

    // 2. Consistency / Dispersion
    if (completed.length >= 3 && profitableRatio < 0.4) {
      riskFlags.push({
        code: 'INCONSISTENT_PERFORMANCE',
        severity: 'warning',
        message: `Низкая устойчивость сетки параметров: прибыльны лишь ${(profitableRatio * 100).toFixed(0)}% экспериментов (${profitable.length}/${completed.length}).`,
        experimentIds: losing.slice(0, 15).map((e) => e.id),
      });
    }

    // 3. High drawdown
    const highDdExps = completed.filter((e) => (e.metrics?.maxDrawdownPct ?? 0) >= 25);
    if (highDdExps.length > 0) {
      riskFlags.push({
        code: 'HIGH_DRAWDOWN',
        severity: medianDdPct >= 25 ? 'critical' : 'warning',
        message: `Высокая просадка (>= 25%) зафиксирована в ${highDdExps.length} из ${completed.length} экспериментов (макс. -${Math.max(...highDdExps.map((e) => e.metrics!.maxDrawdownPct)).toFixed(1)}%).`,
        experimentIds: highDdExps.slice(0, 15).map((e) => e.id),
      });
      recommendations.push(
        'Протестируйте снижение плеча или добавьте/ужесточите Stop Loss и порог Equity Circuit Breaker.',
      );
    }

    // 4. Fee sensitivity & excessive trading
    const feeHeavy = completed.filter((e) => {
      const m = e.metrics!;
      const grossPos = Math.max(m.grossProfit, 1e-6);
      return m.totalTrades > 0 && m.totalFees / grossPos > 0.35;
    });
    if (feeHeavy.length > 0) {
      riskFlags.push({
        code: 'FEE_SENSITIVITY',
        severity: feeHeavy.length > completed.length / 2 ? 'critical' : 'warning',
        message: `Высокая чувствительность к комиссиям (> 35% от валовой прибыли съедают комиссии) в ${feeHeavy.length} из ${completed.length} прогонов.`,
        experimentIds: feeHeavy.slice(0, 15).map((e) => e.id),
      });
      possibleExplanations.push({
        statement:
          'Частые рыночные входы/реверсы на младших таймфреймах создают значительную комиссионную нагрузку (Taker fee + проскальзывание), перекрывающую средний ход цены.',
        experimentIds: feeHeavy.slice(0, 10).map((e) => e.id),
      });
    }

    // 5. Walk-Forward Overfitting Check
    const overfitExps = completed.filter((e) => e.walkForward?.verdict === 'OVERFIT_RISK');
    const robustExps = completed.filter((e) => e.walkForward?.verdict === 'ROBUST');
    if (overfitExps.length > 0) {
      riskFlags.push({
        code: 'POTENTIAL_OVERFITTING',
        severity: robustExps.length === 0 ? 'critical' : 'warning',
        message: `Риск переподгонки (деградация на слепой проверке 30% OOS) выявлен в ${overfitExps.length} экспериментах; устойчивых (ROBUST): ${robustExps.length}.`,
        experimentIds: overfitExps.slice(0, 15).map((e) => e.id),
      });
      statisticalFindings.push({
        statement: `По Walk-Forward (70% обучение / 30% слепая проверка OOS): ${robustExps.length} устойчивых прогонов против ${overfitExps.length} с риском переподгонки.`,
        experimentIds: [...robustExps.slice(0, 5), ...overfitExps.slice(0, 5)].map((e) => e.id),
      });
    }

    // 6. Outlier-trade dependency on top experiment
    if (best && (best.metrics?.netPnl ?? 0) > 0 && best.metrics!.totalTrades >= 4) {
      const bestDetail = getDetail(best.id);
      if (bestDetail && bestDetail.trades.length >= 4) {
        const sortedTradePnls = [...bestDetail.trades]
          .map((t) => t.netPnl)
          .sort((a, b) => b - a);
        const topTwoSum = (sortedTradePnls[0] ?? 0) + (sortedTradePnls[1] ?? 0);
        if (topTwoSum / best.metrics!.netPnl > 0.65) {
          riskFlags.push({
            code: 'OUTLIER_DEPENDENCY',
            severity: 'warning',
            message: `Результат лучшего эксперимента ${best.id} критически зависит от 1–2 выбросных сделок (>${((topTwoSum / best.metrics!.netPnl) * 100).toFixed(0)}% всей чистой прибыли).`,
            experimentIds: [best.id],
          });
        }
      }
    }

    // 7. Asset & Timeframe breakdowns
    if (bySymbol.length >= 2) {
      const topSym = bySymbol[0]!;
      const botSym = bySymbol[bySymbol.length - 1]!;
      const spread = topSym.medianNetPnlPct - botSym.medianNetPnlPct;
      statisticalFindings.push({
        statement: `В выбранном датасете актив ${topSym.key} показал более высокую медианную доходность (${topSym.medianNetPnlPct >= 0 ? '+' : ''}${topSym.medianNetPnlPct.toFixed(2)}%, DD -${topSym.medianDrawdownPct.toFixed(1)}%) по сравнению с ${botSym.key} (${botSym.medianNetPnlPct >= 0 ? '+' : ''}${botSym.medianNetPnlPct.toFixed(2)}%, DD -${botSym.medianDrawdownPct.toFixed(1)}%).`,
        experimentIds: [topSym.bestExperimentId, botSym.worstExperimentId],
      });
      if (spread > 15) {
        riskFlags.push({
          code: 'ASSET_SPECIFIC',
          severity: 'info',
          message: `Сильная зависимость от конкретного актива: разрыв медианной доходности между ${topSym.key} и ${botSym.key} составил ${spread.toFixed(1)} п.п.`,
          experimentIds: [topSym.bestExperimentId, botSym.worstExperimentId],
        });
      }
    }

    if (byTimeframe.length >= 2) {
      const topTf = byTimeframe[0]!;
      const botTf = byTimeframe[byTimeframe.length - 1]!;
      statisticalFindings.push({
        statement: `По таймфреймам: медиана на ${topTf.key} составила ${topTf.medianNetPnlPct >= 0 ? '+' : ''}${topTf.medianNetPnlPct.toFixed(2)}% (сделок: ~${topTf.medianTrades}), тогда как на ${botTf.key} — ${botTf.medianNetPnlPct >= 0 ? '+' : ''}${botTf.medianNetPnlPct.toFixed(2)}% (сделок: ~${botTf.medianTrades}).`,
        experimentIds: [topTf.bestExperimentId, botTf.worstExperimentId],
      });
      if (topTf.medianNetPnlPct - botTf.medianNetPnlPct > 12) {
        riskFlags.push({
          code: 'TIMEFRAME_SPECIFIC',
          severity: 'info',
          message: `Результаты существенно зависят от таймфрейма (${topTf.key} опережает ${botTf.key} на ${(topTf.medianNetPnlPct - botTf.medianNetPnlPct).toFixed(1)} п.п.).`,
          experimentIds: [topTf.bestExperimentId, botTf.worstExperimentId],
        });
      }
    }

    possibleExplanations.push({
      statement:
        'Трендовые и импульсные алгоритмы обычно теряют преимущество в боковых диапазонах (whipsaw), тогда как контртрендовые стратегии страдают при безоткатных импульсах — требуется проверка поведения на разных фазах рынка.',
      experimentIds: worst ? [worst.id] : allCompletedIds.slice(0, 5),
    });

    hypotheses.push(
      'Добавление фильтра рыночного режима (например, тренд-фильтр EMA(200) или фильтр волатильности/флэта ADX) может сократить убыточные серии без потери основных трендовых сделок.',
      'Сравнение на независимом более длинном историческом периоде (2 000–5 000 свечей) позволит отделить устойчивые параметры от случайного совпадения.',
    );

    if (robustExps.length > 0) {
      recommendations.push(
        `Проверьте наиболее устойчивые кандидаты (${robustExps
          .slice(0, 3)
          .map((e) => e.id)
          .join(', ')}) в длительном DEMO Paper Trading перед любыми выводами о реальной торговле.`,
      );
    } else {
      recommendations.push(
        'Ни один эксперимент не получил вердикт ROBUST на Walk-Forward OOS — не переводите текущие параметры в DEMO/Live без доработки логики и фильтров.',
      );
    }
  }

  // Documented Evidence Quality / Confidence Scoring (0..100)
  let score = 0;
  const criteria: string[] = [];

  if (completed.length >= 20) {
    score += 25;
    criteria.push(`+25: объём сетки достаточен (${completed.length} >= 20 экспериментов).`);
  } else if (completed.length >= 5) {
    score += 12;
    criteria.push(`+12: умеренный объём сетки (${completed.length} экспериментов).`);
  } else {
    criteria.push(`+0: слишком мало экспериментов (${completed.length} < 5).`);
  }

  if (medianTrades >= 50) {
    score += 30;
    criteria.push(`+30: статистически значимое число сделок (медиана ${Math.round(medianTrades)} >= 50).`);
  } else if (medianTrades >= 30) {
    score += 20;
    criteria.push(`+20: минимально допустимое число сделок (медиана ${Math.round(medianTrades)} >= 30).`);
  } else {
    criteria.push(`+0: малая выборка сделок (медиана ${Math.round(medianTrades)} < 30).`);
  }

  const robustCount = completed.filter((e) => e.walkForward?.verdict === 'ROBUST').length;
  if (robustCount >= 3) {
    score += 25;
    criteria.push(`+25: подтверждена устойчивость на слепой проверке OOS (${robustCount} ROBUST).`);
  } else if (robustCount >= 1) {
    score += 12;
    criteria.push(`+12: единичное подтверждение OOS (${robustCount} ROBUST).`);
  } else {
    criteria.push('+0: нет подтверждённых ROBUST-экспериментов на Walk-Forward OOS.');
  }

  if (failed.length === 0 && completed.length > 0) {
    score += 20;
    criteria.push('+20: 100% целостность кампании (0 упавших экспериментов).');
  } else if (completed.length > 0) {
    score += 8;
    criteria.push(`+8: частичная целостность (${failed.length} упавших экспериментов).`);
  }

  let level: EvidenceConfidenceLevel = 'INSUFFICIENT';
  if (score >= 75) level = 'HIGH';
  else if (score >= 45) level = 'MEDIUM';
  else if (score >= 20) level = 'LOW';

  return {
    campaignId: manifest.id,
    generatedAt: new Date().toISOString(),
    providerName: 'OTS Evidence-Based Quantitative Analyst (Deterministic)',
    disclaimer: ANALYST_DISCLAIMER,
    confidence: { level, score, criteria },
    datasetSummary: {
      totalExperiments: manifest.totalExperiments,
      completedExperiments: completed.length,
      failedExperiments: failed.length,
      profitableExperiments: profitable.length,
      losingExperiments: losing.length,
      medianNetPnlPct,
      bestExperimentId: best?.id ?? null,
      worstExperimentId: worst?.id ?? null,
    },
    bySymbol,
    byTimeframe,
    riskFlags,
    observedFacts,
    statisticalFindings,
    possibleExplanations,
    hypotheses,
    recommendations,
  };
}
