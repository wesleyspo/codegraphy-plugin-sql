import type { SqlDialect } from "./types.js";

const ORACLE_EXTENSIONS = new Set([
  ".pks",
  ".pkb",
  ".pls",
  ".plb",
  ".prc",
  ".fnc",
  ".trg",
  ".tps",
  ".tpb",
]);

const ORACLE_PATTERNS: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?PACKAGE(?:\s+BODY)?\b/i, weight: 8 },
  { pattern: /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:NON)?EDITIONABLE\s+(?:PROCEDURE|FUNCTION|PACKAGE|TRIGGER|VIEW|TYPE|SYNONYM)\b/i, weight: 8 },
  { pattern: /\b(?:NON)?EDITIONABLE\b/i, weight: 6 },
  { pattern: /\bTYPE\s+BODY\b/i, weight: 7 },
  { pattern: /\bMATERIALIZED\s+VIEW\b/i, weight: 4 },
  { pattern: /\bVARCHAR2\b/i, weight: 4 },
  { pattern: /\bNUMBER\s*\(/i, weight: 3 },
  { pattern: /\bSYSDATE\b/i, weight: 3 },
  { pattern: /\bNVL\s*\(/i, weight: 3 },
  { pattern: /\bDBMS_[A-Z0-9_]+/i, weight: 5 },
  { pattern: /\bPRAGMA\s+AUTONOMOUS_TRANSACTION\b/i, weight: 6 },
  { pattern: /\b(?:FROM|INTO)\s+DUAL\b/i, weight: 4 },
  { pattern: /\b(?:ELSIF|END\s+IF)\b/i, weight: 1 },
  { pattern: /\bEXECUTE\s+IMMEDIATE\b/i, weight: 7 },
  { pattern: /\bSYS_REFCURSOR\b/i, weight: 6 },
  { pattern: /\bSET\s+DEFINE\s+OFF\b/i, weight: 7 },
  { pattern: /"[A-Z0-9_$#]+"\s*\.\s*"[A-Z0-9_$#]+"/, weight: 5 },
  { pattern: /^\s*\/\s*$/m, weight: 4 },
  { pattern: /\b(?:BULK\s+COLLECT|FORALL|SQL%ROWCOUNT)\b/i, weight: 4 },
  { pattern: /\b(?:PLS_INTEGER|BINARY_INTEGER)\b/i, weight: 4 },
];

const TSQL_PATTERNS: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /^\s*GO\s*(?:--.*)?$/im, weight: 6 },
  { pattern: /\bSET\s+NOCOUNT\s+(?:ON|OFF)\b/i, weight: 6 },
  { pattern: /\bNVARCHAR\b/i, weight: 3 },
  { pattern: /\bGETDATE\s*\(/i, weight: 4 },
  { pattern: /\bISNULL\s*\(/i, weight: 3 },
  { pattern: /\[dbo\]\s*\./i, weight: 5 },
  { pattern: /\bEXEC(?:UTE)?\b/i, weight: 2 },
  { pattern: /\bCREATE\s+OR\s+ALTER\s+PROC(?:EDURE)?\b/i, weight: 7 },
  { pattern: /\bIDENTITY\s*\(/i, weight: 2 },
];

const POSTGRES_PATTERNS: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /\bLANGUAGE\s+plpgsql\b/i, weight: 8 },
  { pattern: /\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$/, weight: 5 },
  { pattern: /\bPERFORM\b/i, weight: 4 },
  { pattern: /\bRETURNS\s+TABLE\b/i, weight: 4 },
  { pattern: /\bILIKE\b/i, weight: 3 },
  { pattern: /::[A-Za-z_][A-Za-z0-9_]*/, weight: 3 },
  { pattern: /\bCREATE\s+EXTENSION\b/i, weight: 5 },
  { pattern: /\b(?:BIG)?SERIAL\b/i, weight: 3 },
  { pattern: /\bJSONB\b/i, weight: 3 },
  { pattern: /\bLANGUAGE\s+sql\b/i, weight: 2 },
];

export interface SqlDialectDetection {
  dialect: SqlDialect;
  /** 0–100 confidence that the chosen dialect is correct. */
  confidence: number;
  scores: {
    oracle: number;
    tsql: number;
    postgres: number;
  };
}

function extensionOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot).toLowerCase() : "";
}

function pathLooksOracle(filePath: string): boolean {
  const normalized = `/${filePath.replace(/\\/g, "/").toLowerCase()}/`;
  return normalized.includes("/oracle/");
}

function score(content: string, patterns: ReadonlyArray<{ pattern: RegExp; weight: number }>): number {
  let total = 0;
  for (const { pattern, weight } of patterns) {
    if (pattern.test(content)) {
      total += weight;
    }
  }
  return total;
}

function isSqlDialect(value: string | undefined): value is SqlDialect {
  return value === "oracle" || value === "tsql" || value === "postgres" || value === "generic";
}

function dialectConfidence(best: number, second: number, exclusiveExtension: boolean): number {
  if (exclusiveExtension) {
    return 100;
  }
  if (best === 0) {
    return 35;
  }
  const margin = best - second;
  const raw = 55 + Math.min(best, 20) + Math.min(margin * 4, 25);
  return Math.max(0, Math.min(100, raw));
}

/**
 * Detect the SQL dialect from a file extension, path, and content heuristics.
 * Oracle-only extensions win immediately. `.sql` files are scored; ties and
 * empty scores fall back to `fallback`.
 */
export function detectDialectDetailed(
  filePath: string,
  content: string,
  fallback: SqlDialect = "generic",
): SqlDialectDetection {
  const resolvedFallback = isSqlDialect(fallback) ? fallback : "generic";
  const extension = extensionOf(filePath);
  const scores = {
    oracle: score(content, ORACLE_PATTERNS),
    tsql: score(content, TSQL_PATTERNS),
    postgres: score(content, POSTGRES_PATTERNS),
  };

  if (pathLooksOracle(filePath)) {
    scores.oracle += 8;
  }

  if (ORACLE_EXTENSIONS.has(extension)) {
    return { dialect: "oracle", confidence: 100, scores };
  }

  if (extension !== ".sql" && extension !== "") {
    const rankedUnknown = [scores.oracle, scores.tsql, scores.postgres].sort((a, b) => b - a);
    const bestUnknown = rankedUnknown[0] ?? 0;
    if (bestUnknown > 0 || pathLooksOracle(filePath)) {
      // Fall through to content / path scoring for SQL-like extensions such as .tps.
    } else {
      return {
        dialect: resolvedFallback,
        confidence: resolvedFallback === "generic" ? 35 : 60,
        scores,
      };
    }
  }

  const ranked = [scores.oracle, scores.tsql, scores.postgres].sort((a, b) => b - a);
  const best = ranked[0] ?? 0;
  const second = ranked[1] ?? 0;

  if (best === 0) {
    if (pathLooksOracle(filePath)) {
      return { dialect: "oracle", confidence: 70, scores };
    }
    return {
      dialect: resolvedFallback,
      confidence: resolvedFallback === "generic" ? 35 : 55,
      scores,
    };
  }

  const winners: SqlDialect[] = [];
  if (scores.oracle === best) winners.push("oracle");
  if (scores.tsql === best) winners.push("tsql");
  if (scores.postgres === best) winners.push("postgres");

  let dialect: SqlDialect = winners[0] ?? resolvedFallback;
  if (winners.length > 1 && winners.includes(resolvedFallback)) {
    dialect = resolvedFallback;
  }

  return {
    dialect,
    confidence: dialectConfidence(best, second, false),
    scores,
  };
}

export function detectDialect(
  filePath: string,
  content: string,
  fallback: SqlDialect = "generic",
): SqlDialect {
  return detectDialectDetailed(filePath, content, fallback).dialect;
}
