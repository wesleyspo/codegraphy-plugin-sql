import type {
  SqlConfidenceThresholds,
  SqlMappingConfidence,
  SqlParseResult,
  SqlRecommendedStrategy,
} from "./types.js";

const DEFAULT_HIGH = 80;
const DEFAULT_MEDIUM = 50;

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function resolveThresholds(thresholds?: SqlConfidenceThresholds): { high: number; medium: number } {
  const high = thresholds?.high ?? DEFAULT_HIGH;
  const medium = thresholds?.medium ?? DEFAULT_MEDIUM;
  return {
    high: clampScore(high),
    medium: clampScore(Math.min(medium, high)),
  };
}

function levelFor(score: number, thresholds: { high: number; medium: number }): SqlMappingConfidence["level"] {
  if (score >= thresholds.high) return "high";
  if (score >= thresholds.medium) return "medium";
  return "low";
}

function strategyFor(
  level: SqlMappingConfidence["level"],
  dynamicSqlCount: number,
  syntaxAnomalies: number,
): SqlRecommendedStrategy {
  if (level === "low" || dynamicSqlCount > 0) {
    return "read-source-directly";
  }
  if (level === "medium" || syntaxAnomalies > 0) {
    return "verify-flagged-in-source";
  }
  return "use-graph";
}

/**
 * Deterministic mapping-confidence estimate for one parsed SQL file.
 *
 * Scale: `score` is an integer percentage from 0 to 100; `ratio` is score/100.
 * Dynamic SQL always recommends `read-source-directly`, because static edges
 * cannot see the statements that will actually run.
 */
export function estimateSqlMappingConfidence(
  result: Pick<
    SqlParseResult,
    | "dialect"
    | "symbols"
    | "dependencies"
    | "dynamicSql"
    | "unresolvedReferences"
    | "syntaxAnomalies"
    | "dialectConfidence"
  > & {
    statementCount?: number;
    mappedStatementCount?: number;
    unmappedDefinitions?: number;
  },
  thresholds?: SqlConfidenceThresholds,
): SqlMappingConfidence {
  const resolved = resolveThresholds(thresholds);
  const reasons: string[] = [];
  const dynamicSqlCount = result.dynamicSql.length;
  const unresolvedReferences = result.unresolvedReferences.length;
  const syntaxAnomalies = result.syntaxAnomalies.length;
  const unmappedDefinitions = result.unmappedDefinitions ?? 0;
  const includeCount = result.dependencies.filter((edge) => edge.kind === "includes").length;
  const rawTotal = result.statementCount ?? Math.max(result.dependencies.length, result.symbols.length, 0);
  const rawMapped = result.mappedStatementCount ?? result.dependencies.length + result.symbols.length;
  const totalStatements = Math.max(rawTotal, 0);
  const mappedStatements = Math.min(Math.max(rawMapped, 0), Math.max(totalStatements, rawMapped > 0 && totalStatements === 0 ? rawMapped : totalStatements));
  const safeMapped = totalStatements === 0 ? 0 : Math.min(mappedStatements, totalStatements);
  const safeTotal = totalStatements === 0 && (result.symbols.length > 0 || result.dependencies.length > 0) ? Math.max(safeMapped, 1) : totalStatements;
  const consistentMapped = Math.min(safeMapped, safeTotal);

  let score = 100;

  if (result.dialect === "generic") {
    score -= 20;
    reasons.push("Fallback generic dialect used");
  } else if (result.dialectConfidence < 60) {
    score -= 10;
    reasons.push(`Dialect detection confidence is ${result.dialectConfidence}/100`);
  }

  if (dynamicSqlCount > 0) {
    const penalty = Math.min(40, dynamicSqlCount * 8);
    score -= penalty;
    reasons.push(
      `Detected ${dynamicSqlCount} dynamic SQL statement${dynamicSqlCount === 1 ? "" : "s"}`,
    );
  }

  if (unresolvedReferences > 0) {
    score -= Math.min(25, unresolvedReferences * 5);
    reasons.push(
      `${unresolvedReferences} unresolved or cross-database reference${unresolvedReferences === 1 ? "" : "s"}`,
    );
  }

  if (syntaxAnomalies > 0) {
    score -= Math.min(45, syntaxAnomalies * 15);
    for (const anomaly of result.syntaxAnomalies.slice(0, 5)) {
      reasons.push(anomaly.message);
    }
  }

  if (unmappedDefinitions > 0) {
    score -= Math.min(40, 15 + unmappedDefinitions * 5);
    reasons.push(
      `${unmappedDefinitions} major definition${unmappedDefinitions === 1 ? "" : "s"} could not be mapped`,
    );
  }

  const mappedAnything = result.symbols.length > 0 || result.dependencies.length > 0;
  if (!mappedAnything) {
    score = Math.min(score, 35);
    reasons.push("No SQL objects or dependencies were mapped");
  } else if (includeCount > 0 && result.symbols.every((symbol) => symbol.kind === "script")) {
    reasons.push(`Resolved ${includeCount} SQL*Plus include${includeCount === 1 ? "" : "s"}`);
  }

  const coverage = safeTotal === 0 ? (mappedAnything ? 1 : 0) : consistentMapped / Math.max(safeTotal, 1);
  if (coverage < 0.35 && safeTotal >= 4) {
    score -= 10;
    reasons.push("Low statement-to-graph coverage");
  }

  if (unmappedDefinitions > 0 || syntaxAnomalies > 0) {
    score = Math.min(score, 79);
  }

  const finalScore = clampScore(score);
  const level = !mappedAnything ? "low" : levelFor(finalScore, resolved);
  const adjustedScore = !mappedAnything ? Math.min(finalScore, resolved.medium - 1) : finalScore;
  if (reasons.length === 0) {
    reasons.push("Static SQL mapping completed without flagged uncertainty");
  }

  return {
    score: clampScore(adjustedScore),
    ratio: Number((clampScore(adjustedScore) / 100).toFixed(2)),
    level,
    recommendedStrategy: strategyFor(level, dynamicSqlCount, syntaxAnomalies),
    metrics: {
      totalStatements: safeTotal,
      mappedStatements: consistentMapped,
      dynamicSqlCount,
      unresolvedReferences,
      syntaxAnomalies,
      dialectConfidence: result.dialectConfidence,
    },
    reasons,
  };
}

export function summarizeMappingConfidence(
  results: readonly SqlParseResult[],
  thresholds?: SqlConfidenceThresholds,
): SqlMappingConfidence {
  if (results.length === 0) {
    return estimateSqlMappingConfidence(
      {
        dialect: "generic",
        symbols: [],
        dependencies: [],
        dynamicSql: [],
        unresolvedReferences: [],
        syntaxAnomalies: [{ line: 1, message: "No SQL files were analyzed" }],
        dialectConfidence: 0,
        statementCount: 0,
        mappedStatementCount: 0,
      },
      thresholds,
    );
  }

  const merged = {
    dialect: results.every((item) => item.dialect === results[0]?.dialect)
      ? (results[0]?.dialect ?? "generic")
      : "generic",
    symbols: results.flatMap((item) => item.symbols),
    dependencies: results.flatMap((item) => item.dependencies),
    dynamicSql: results.flatMap((item) => item.dynamicSql),
    unresolvedReferences: results.flatMap((item) => item.unresolvedReferences),
    syntaxAnomalies: results.flatMap((item) => item.syntaxAnomalies),
    dialectConfidence: Math.round(
      results.reduce((sum, item) => sum + item.dialectConfidence, 0) / results.length,
    ),
    statementCount: results.reduce((sum, item) => sum + item.confidence.metrics.totalStatements, 0),
    mappedStatementCount: results.reduce((sum, item) => sum + item.confidence.metrics.mappedStatements, 0),
  };

  const resolved = resolveThresholds(thresholds);
  const totalWeight = results.reduce(
    (sum, item) => sum + Math.max(item.confidence.metrics.totalStatements, 1),
    0,
  );
  const weightedScore = Math.round(
    results.reduce(
      (sum, item) => sum + item.confidence.score * Math.max(item.confidence.metrics.totalStatements, 1),
      0,
    ) / Math.max(totalWeight, 1),
  );
  const lowFiles = results.filter((item) => item.confidence.level === "low").length;
  const mediumFiles = results.filter((item) => item.confidence.level === "medium").length;
  const dynamicFiles = results.filter((item) => item.dynamicSql.length > 0).length;
  const anomalyFiles = results.filter((item) => item.syntaxAnomalies.length > 0).length;
  const reasons: string[] = [];
  if (dynamicFiles > 0) {
    reasons.push(`${dynamicFiles} file${dynamicFiles === 1 ? "" : "s"} contain dynamic SQL`);
  }
  if (anomalyFiles > 0) {
    reasons.push(`${anomalyFiles} file${anomalyFiles === 1 ? "" : "s"} contain syntax anomalies`);
  }
  if (lowFiles > 0) {
    reasons.push(`${lowFiles} file${lowFiles === 1 ? "" : "s"} scored low confidence`);
  }
  if (mediumFiles > 0) {
    reasons.push(`${mediumFiles} file${mediumFiles === 1 ? "" : "s"} scored medium confidence`);
  }
  if (results.some((item) => item.dialect === "generic")) {
    reasons.push("One or more files used the generic dialect fallback");
  }
  if (reasons.length === 0) {
    reasons.push("Static SQL mapping completed without flagged uncertainty");
  }

  const score = clampScore(weightedScore);
  const level = levelFor(score, resolved);
  const mappedStatements = Math.min(merged.mappedStatementCount, merged.statementCount);
  return {
    score,
    ratio: Number((score / 100).toFixed(2)),
    level,
    recommendedStrategy: strategyFor(level, dynamicFiles, anomalyFiles),
    metrics: {
      totalStatements: merged.statementCount,
      mappedStatements,
      dynamicSqlCount: merged.dynamicSql.length,
      unresolvedReferences: merged.unresolvedReferences.length,
      syntaxAnomalies: merged.syntaxAnomalies.length,
      dialectConfidence: merged.dialectConfidence,
    },
    reasons,
  };
}

export function formatMappingConfidenceReport(
  summary: SqlMappingConfidence,
  files: ReadonlyArray<{ filePath: string; confidence: SqlMappingConfidence }> = [],
): string {
  const mapped = Math.min(summary.metrics.mappedStatements, summary.metrics.totalStatements);
  const lines = [
    "SQL mapping confidence",
    `score: ${summary.score}/100 (${summary.ratio})`,
    `level: ${summary.level}`,
    `strategy: ${summary.recommendedStrategy}`,
    `statements: ${mapped}/${summary.metrics.totalStatements}`,
    `dynamic SQL: ${summary.metrics.dynamicSqlCount}`,
    `unresolved: ${summary.metrics.unresolvedReferences}`,
    `anomalies: ${summary.metrics.syntaxAnomalies}`,
    `dialect confidence: ${summary.metrics.dialectConfidence}/100`,
    "reasons:",
    ...summary.reasons.map((reason) => `- ${reason}`),
  ];

  if (files.length > 0) {
    lines.push("", "files:");
    for (const file of files) {
      lines.push(
        `- ${file.filePath}: ${file.confidence.score}/100 ${file.confidence.level} (${file.confidence.recommendedStrategy})`,
      );
    }
  }

  return `${lines.join("\n")}\n`;
}
