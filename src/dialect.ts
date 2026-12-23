import type { SqlDialect } from "./types.js";

const ORACLE_EXTENSIONS = new Set([
  ".pks",
  ".pkb",
  ".pls",
  ".plb",
  ".prc",
  ".fnc",
  ".trg",
]);

const ORACLE_PATTERNS: ReadonlyArray<{ pattern: RegExp; weight: number }> = [
  { pattern: /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:(?:NON)?EDITIONABLE\s+)?PACKAGE(?:\s+BODY)?\b/i, weight: 8 },
  { pattern: /\bVARCHAR2\b/i, weight: 4 },
  { pattern: /\bNUMBER\s*\(/i, weight: 3 },
  { pattern: /\bSYSDATE\b/i, weight: 3 },
  { pattern: /\bNVL\s*\(/i, weight: 3 },
  { pattern: /\bDBMS_OUTPUT\b/i, weight: 5 },
  { pattern: /\bPRAGMA\s+AUTONOMOUS_TRANSACTION\b/i, weight: 6 },
  { pattern: /\b(?:FROM|INTO)\s+DUAL\b/i, weight: 4 },
  { pattern: /\b(?:ELSIF|END\s+IF)\b/i, weight: 1 },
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

function extensionOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot).toLowerCase() : "";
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

/**
 * Detect the SQL dialect from a file extension and content heuristics.
 * Oracle-only extensions win immediately. `.sql` files are scored; ties and
 * empty scores fall back to `fallback`.
 */
export function detectDialect(
  filePath: string,
  content: string,
  fallback: SqlDialect = "generic",
): SqlDialect {
  const resolvedFallback = isSqlDialect(fallback) ? fallback : "generic";
  const extension = extensionOf(filePath);

  if (ORACLE_EXTENSIONS.has(extension)) {
    return "oracle";
  }

  if (extension !== ".sql" && extension !== "") {
    return resolvedFallback;
  }

  const oracleScore = score(content, ORACLE_PATTERNS);
  const tsqlScore = score(content, TSQL_PATTERNS);
  const postgresScore = score(content, POSTGRES_PATTERNS);
  const best = Math.max(oracleScore, tsqlScore, postgresScore);

  if (best === 0) {
    return resolvedFallback;
  }

  const winners: SqlDialect[] = [];
  if (oracleScore === best) winners.push("oracle");
  if (tsqlScore === best) winners.push("tsql");
  if (postgresScore === best) winners.push("postgres");

  if (winners.length === 1) {
    return winners[0] ?? resolvedFallback;
  }

  if (winners.includes(resolvedFallback)) {
    return resolvedFallback;
  }

  return winners[0] ?? resolvedFallback;
}
