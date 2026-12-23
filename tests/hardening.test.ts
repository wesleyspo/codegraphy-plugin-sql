import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { summarizeMappingConfidence } from "../src/confidence.js";
import { detectDialect } from "../src/dialect.js";
import { parseSqlFile } from "../src/parser.js";
import { tokenizeSql } from "../src/tokenizer.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readExample(relativePath: string): string {
  return readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function parseExample(relativePath: string, options?: Parameters<typeof parseSqlFile>[2]) {
  return parseSqlFile(relativePath, readExample(relativePath), options);
}

function dependencyKeys(result: ReturnType<typeof parseSqlFile>): string[] {
  return result.dependencies.map((edge) => `${edge.sourceId}|${edge.kind}|${edge.targetId}`);
}

describe("tokenizer hardening", () => {
  it("treats slash as a terminator only when it stands alone on a line", () => {
    const tokens = tokenizeSql("SELECT ROUND(qty / CASE WHEN qty = 0 THEN 1 ELSE qty END) FROM dual\n/\n");
    const slashes = tokens.filter((token) => token.value === "/");
    expect(slashes).toHaveLength(2);
    expect(slashes[0]?.type).toBe("other");
    expect(slashes[1]?.type).toBe("slash");
  });

  it("tokenizes SQL*Plus includes without treating T-SQL @@ROWCOUNT as a file", () => {
    const tokens = tokenizeSql("@includes/create_tables.sql\n@@seed.sql\nSELECT @@ROWCOUNT;\n");
    expect(tokens.filter((token) => token.type === "include").map((token) => token.value)).toEqual([
      "includes/create_tables.sql",
      "seed.sql",
    ]);
    expect(tokens.some((token) => token.value === "@@ROWCOUNT")).toBe(true);
  });

  it("keeps SQL*Plus include paths that contain spaces", () => {
    const tokens = tokenizeSql(
      ['@"C:\\My Folder\\script.sql"', "@C:\\Users\\dev\\Desktop\\App DB\\script.sql", "@@rel folder/file.sql"].join("\n"),
    );
    expect(tokens.filter((token) => token.type === "include").map((token) => token.value)).toEqual([
      "C:\\My Folder\\script.sql",
      "C:\\Users\\dev\\Desktop\\App DB\\script.sql",
      "rel folder/file.sql",
    ]);
  });
});

describe("dialect hardening", () => {
  it("detects Oracle from EDITIONABLE, quoted schema names, SET DEFINE OFF, and oracle/ paths", () => {
    expect(detectDialect("proc.sql", "CREATE OR REPLACE EDITIONABLE PROCEDURE p AS BEGIN NULL; END;", "generic")).toBe(
      "oracle",
    );
    expect(detectDialect("obj.sql", 'CREATE TABLE "WHS"."CATALOG_ITEM" (id NUMBER);', "generic")).toBe("oracle");
    expect(detectDialect("load.sql", "SET DEFINE OFF\nBEGIN NULL; END;", "generic")).toBe("oracle");
    expect(detectDialect("examples/oracle/load.sql", "SELECT 1;", "generic")).toBe("oracle");
  });
});

describe("Oracle model scripts", () => {
  it("keeps overloaded package routines distinct with accurate ranges", () => {
    const spec = parseExample("examples/oracle/catalog_pkg.pks");
    const body = parseExample("examples/oracle/catalog_pkg.pkb");

    const specOverloads = spec.symbols.filter((symbol) => symbol.name === "location_desc");
    const bodyOverloads = body.symbols.filter((symbol) => symbol.name === "location_desc");
    expect(specOverloads).toHaveLength(2);
    expect(bodyOverloads).toHaveLength(2);
    expect(new Set(specOverloads.map((symbol) => symbol.id)).size).toBe(2);
    expect(bodyOverloads[0]?.endLine).toBeLessThan(bodyOverloads[1]?.startLine ?? 0);

    const sync = spec.symbols.find((symbol) => symbol.name === "sync_item");
    const archive = spec.symbols.find((symbol) => symbol.name === "archive_item");
    const pkg = spec.symbols.find((symbol) => symbol.kind === "package");
    expect(sync?.endLine).toBe(sync?.startLine);
    expect(archive?.endLine).toBe(archive?.startLine);
    expect(pkg?.endLine).toBeGreaterThan(archive?.endLine ?? 0);
  });

  it("extracts TYPE and TYPE BODY members and ends the spec at its slash", () => {
    const spec = parseExample("examples/oracle/geom_t.tps");
    const body = parseExample("examples/oracle/geom_t.tpb");
    expect(spec.symbols.filter((symbol) => symbol.kind === "function" || symbol.kind === "procedure").length).toBeGreaterThanOrEqual(6);
    expect(body.symbols.filter((symbol) => symbol.kind === "function" || symbol.kind === "procedure").length).toBeGreaterThanOrEqual(6);
    const typeSymbol = spec.symbols.find((symbol) => symbol.kind === "type");
    const compare = spec.symbols.find((symbol) => symbol.name === "compare");
    expect(typeSymbol?.endLine).toBeGreaterThanOrEqual(compare?.endLine ?? 0);
    expect(typeSymbol?.endLine).toBeLessThanOrEqual(11);
    expect(spec.dialect).toBe("oracle");
    expect(body.symbols.some((symbol) => symbol.kind === "type_body")).toBe(true);
    expect(body.dialect).toBe("oracle");
  });

  it("does not truncate a materialized view at an arithmetic slash", () => {
    const result = parseExample("examples/oracle/sales_mv.sql");
    const view = result.symbols.find((symbol) => symbol.kind === "materialized_view");
    expect(view?.endLine).toBeGreaterThan(view?.startLine ?? 0);
    expect(view?.endLine).toBeGreaterThanOrEqual(9);
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|reads|sales_order"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|customer"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|calls|pricing_pkg.unit_price"))).toBe(true);
    expect(keys.some((key) => key.includes("|enforced"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|reads|sales_order"))).toBe(true);
    expect(keys.some((key) => key.includes("|calls|sales_order"))).toBe(false);
    expect(result.confidence.metrics.mappedStatements).toBeLessThanOrEqual(result.confidence.metrics.totalStatements);
  });

  it("flags OPEN FOR and EXECUTE IMMEDIATE and ignores bind variables", () => {
    const result = parseExample("examples/oracle/catalog_pkg.pkb");
    expect(result.dynamicSql.some((site) => site.kind === "open_for")).toBe(true);
    expect(result.dynamicSql.some((site) => site.kind === "execute_immediate")).toBe(true);
    expect(result.confidence.recommendedStrategy).toBe("read-source-directly");
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|reads|p_id"))).toBe(false);
    expect(keys.some((key) => key.includes("|calls|exit"))).toBe(false);
    expect(keys.some((key) => key.includes("union_in_situ"))).toBe(false);
    expect(keys.some((key) => key.includes("|calls|p_list") || key.includes(".extend"))).toBe(false);
    expect(keys.some((key) => key.includes("g_item_cache"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|calls|catalog_pkg.archive_item"))).toBe(true);
    expect(keys.some((key) => key.includes("redefine_in_situ"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|writes|item_archive_tmp") || key.endsWith("|writes|item_archive"))).toBe(true);
  });

  it("detects editionable Oracle scripts and records trigger edges", () => {
    const proc = parseExample("examples/oracle/editionable_sync.sql");
    expect(proc.dialect).toBe("oracle");
    expect(proc.symbols.some((symbol) => symbol.kind === "procedure")).toBe(true);

    const trigger = parseExample("examples/oracle/order_audit.trg");
    expect(dependencyKeys(trigger).some((key) => key.includes("|triggers_on|catalog_item"))).toBe(true);
  });

  it("maps SQL*Plus includes as file dependencies", () => {
    const result = parseExample("examples/oracle/master_install.sql");
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.includes("|includes|includes/create_tables.sql"))).toBe(true);
    expect(keys.some((key) => key.includes("|includes|includes/seed_locations.sql"))).toBe(true);
    expect(result.symbols.some((symbol) => symbol.kind === "script")).toBe(true);
  });
});

describe("T-SQL and PostgreSQL model scripts", () => {
  it("parses multi-batch T-SQL with CTE, MERGE, and sp_executesql", () => {
    const result = parseExample("examples/tsql/warehouse_batch.sql", { defaultSchema: "dbo" });
    expect(result.dialect).toBe("tsql");
    expect(result.symbols.map((symbol) => symbol.id)).toEqual(
      expect.arrayContaining(["dbo.catalog_item", "dbo.usp_sync_items", "dbo.active_items", "dbo.usp_dynamic_sync"]),
    );
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.includes("ranked_items"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|writes|dbo.item_stage"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|calls|dbo.usp_finalize_items"))).toBe(true);
    expect(result.dynamicSql.some((site) => site.kind === "sp_executesql")).toBe(true);
    expect(result.syntaxAnomalies).toEqual([]);
    expect(result.confidence.recommendedStrategy).toBe("read-source-directly");
  });

  it("parses PostgreSQL overloads, dollar quotes, and OPEN FOR EXECUTE", () => {
    const result = parseExample("examples/postgres/warehouse_api.sql");
    expect(result.dialect).toBe("postgres");
    const overloads = result.symbols.filter((symbol) => symbol.name === "location_desc");
    expect(overloads).toHaveLength(2);
    expect(result.dynamicSql.some((site) => site.kind === "open_for_execute")).toBe(true);
    expect(result.symbols.some((symbol) => symbol.kind === "view" && symbol.name === "active_items")).toBe(true);
    expect(dependencyKeys(result).some((key) => key.includes("|triggers_on|public.catalog_item"))).toBe(true);
    expect(result.syntaxAnomalies).toEqual([]);
  });
});

describe("syntax-error model scripts", () => {
  const errorFiles = [
    "examples/errors/oracle_unclosed_begin.pkb",
    "examples/errors/oracle_truncated_view.sql",
    "examples/errors/oracle_mismatched_end.sql",
    "examples/errors/tsql_broken_table.sql",
    "examples/errors/postgres_unclosed.sql",
  ];

  it("never throws and always returns calibrated confidence", () => {
    for (const file of errorFiles) {
      expect(() => parseExample(file)).not.toThrow();
      const result = parseExample(file);
      expect(result.confidence.metrics.mappedStatements).toBeLessThanOrEqual(result.confidence.metrics.totalStatements);
      expect(result.confidence.score).toBeLessThan(100);
      expect(["verify-flagged-in-source", "read-source-directly"]).toContain(result.confidence.recommendedStrategy);
      expect(result.syntaxAnomalies.length + result.dynamicSql.length).toBeGreaterThan(0);
    }
  });

  it("recovers valid Oracle symbols around an unclosed BEGIN", () => {
    const result = parseExample("examples/errors/oracle_unclosed_begin.pkb");
    expect(result.syntaxAnomalies.some((anomaly) => /unclosed/i.test(anomaly.message))).toBe(true);
    expect(result.symbols.some((symbol) => symbol.name === "recovered_sync")).toBe(true);
    expect(dependencyKeys(result).some((key) => key.endsWith("|writes|item_audit"))).toBe(true);
    expect(result.confidence.level).not.toBe("high");
  });

  it("keeps the valid view when a later view is truncated", () => {
    const result = parseExample("examples/errors/oracle_truncated_view.sql");
    expect(result.symbols.some((symbol) => symbol.name === "active_items")).toBe(true);
    expect(dependencyKeys(result).some((key) => key.endsWith("|reads|catalog_item"))).toBe(true);
    expect(result.confidence.recommendedStrategy).not.toBe("use-graph");
  });

  it("surfaces mismatched END names and still maps a later table", () => {
    const result = parseExample("examples/errors/oracle_mismatched_end.sql");
    expect(result.syntaxAnomalies.some((anomaly) => /mismatched end/i.test(anomaly.message))).toBe(true);
    expect(result.symbols.some((symbol) => symbol.name === "leftover_ok")).toBe(true);
  });

  it("recovers a T-SQL procedure after a broken CREATE TABLE", () => {
    const result = parseExample("examples/errors/tsql_broken_table.sql", { defaultDialect: "tsql", defaultSchema: "dbo" });
    expect(result.symbols.some((symbol) => symbol.name === "usp_recovered")).toBe(true);
    expect(dependencyKeys(result).some((key) => key.endsWith("|reads|dbo.catalog_item"))).toBe(true);
    expect(result.confidence.level).not.toBe("high");
  });

  it("recovers a later PostgreSQL function after an unclosed dollar quote", () => {
    const result = parseExample("examples/errors/postgres_unclosed.sql");
    expect(result.syntaxAnomalies.length).toBeGreaterThan(0);
    expect(result.symbols.some((symbol) => symbol.name === "recovered_sync")).toBe(true);
    expect(result.confidence.recommendedStrategy).not.toBe("use-graph");
  });
});

describe("confidence calibration", () => {
  it("scores empty scripts low and never reports mapped statements above the total", () => {
    const empty = parseSqlFile("empty.sql", "-- nothing here\n");
    expect(empty.confidence.level).toBe("low");
    expect(empty.confidence.recommendedStrategy).toBe("read-source-directly");

    const mapped = parseExample("examples/oracle/sales_mv.sql");
    expect(mapped.confidence.metrics.mappedStatements).toBeLessThanOrEqual(mapped.confidence.metrics.totalStatements);
  });

  it("averages directory confidence instead of summing per-file penalties", () => {
    const clean = parseSqlFile("a.sql", "CREATE VIEW dbo.v AS SELECT id FROM dbo.orders;", {
      defaultDialect: "tsql",
      defaultSchema: "dbo",
    });
    const dirty = parseSqlFile(
      "bad.pkb",
      "CREATE OR REPLACE PACKAGE BODY p AS PROCEDURE broken IS BEGIN NULL; PROCEDURE ok IS BEGIN NULL; END; END; /",
    );
    const summary = summarizeMappingConfidence([clean, clean, clean, clean, dirty]);
    expect(summary.score).toBeGreaterThan(70);
    expect(summary.level).not.toBe("low");
    expect(summary.reasons.some((reason) => /anomal/i.test(reason))).toBe(true);
  });
});

describe("standalone routines, nested type members, and spaced includes", () => {
  it("keeps standalone Oracle procedures and functions open through declaration sections", () => {
    const result = parseExample("examples/oracle/standalone_decl.sql");
    const proc = result.symbols.find((symbol) => symbol.name === "sync_item");
    const fn = result.symbols.find((symbol) => symbol.name === "item_count");
    expect(proc?.endLine).toBeGreaterThan((proc?.startLine ?? 0) + 5);
    expect(fn?.endLine).toBeGreaterThan((fn?.startLine ?? 0) + 3);
    expect(dependencyKeys(result).some((key) => key.startsWith("sync_item|") && key.endsWith("|reads|catalog_item"))).toBe(
      true,
    );
    expect(dependencyKeys(result).some((key) => key.startsWith("item_count|") && key.endsWith("|reads|catalog_item"))).toBe(
      true,
    );
  });

  it("closes TYPE spec constructors and keeps nested TYPE BODY helpers inside the member", () => {
    const result = parseExample("examples/oracle/my_type_combined.sql");
    const specConstructors = result.symbols.filter(
      (symbol) => symbol.name === "my_type" && symbol.containerId === "my_type",
    );
    expect(specConstructors).toHaveLength(2);
    expect(specConstructors.every((symbol) => symbol.endLine === symbol.startLine)).toBe(true);
    expect(result.symbols.some((symbol) => symbol.name === "later_fn")).toBe(true);
    expect(result.symbols.some((symbol) => symbol.name === "inner_helper")).toBe(true);
    expect(result.syntaxAnomalies).toEqual([]);
    const outer = result.symbols.find((symbol) => symbol.name === "outer_fn" && symbol.containerId === "my_type.body");
    const later = result.symbols.find((symbol) => symbol.name === "later_fn" && symbol.containerId === "my_type.body");
    expect(outer?.endLine).toBeLessThan(later?.startLine ?? 0);
  });

  it("extracts qualified SELECT-list calls from a materialized view", () => {
    const result = parseExample("examples/oracle/sales_mv.sql");
    expect(dependencyKeys(result).some((key) => key.endsWith("|calls|pricing_pkg.unit_price"))).toBe(true);
  });

  it("does not treat CASE END CONNECT BY as a named END or close TYPE BODY early", () => {
    const result = parseExample("examples/oracle/type_case_nested.sql");
    expect(result.syntaxAnomalies).toEqual([]);
    const body = result.symbols.find((symbol) => symbol.kind === "type_body");
    const later = result.symbols.find((symbol) => symbol.name === "later_fn" && symbol.containerId === "hier_type.body");
    expect(result.symbols.some((symbol) => symbol.name === "helper")).toBe(true);
    expect(later).toBeDefined();
    expect(body?.endLine).toBeGreaterThanOrEqual(later?.endLine ?? 0);
  });

  it("does not treat Oracle outer-join (+) markers as function calls", () => {
    const result = parseSqlFile(
      "oracle/outer_join.sql",
      `
CREATE VIEW v AS
SELECT a.id, b.code
  FROM t_a a, t_b b
 WHERE a.id = b.a_id(+)
   AND b.code (+) IS NOT NULL;
`,
    );
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|reads|t_a"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|t_b"))).toBe(true);
    expect(keys.some((key) => key.includes("|calls|"))).toBe(false);
  });

  it("records CREATE INDEX targets as reads rather than calls", () => {
    const result = parseSqlFile(
      "oracle/idx.sql",
      `
CREATE INDEX idx_mv ON "WHS"."MY_MV" (col1);
CREATE UNIQUE INDEX idx_tbl ON schema.my_table (col1);
`,
    );
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|reads|whs.my_mv"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|schema.my_table"))).toBe(true);
    expect(keys.some((key) => key.includes("|calls|"))).toBe(false);
  });

  it("maps quoted and unquoted include paths that contain spaces", () => {
    const result = parseExample("examples/oracle/master_spaces.sql");
    const targets = result.dependencies.filter((edge) => edge.kind === "includes").map((edge) => edge.targetId);
    expect(targets).toEqual([
      "C:/My Folder/script.sql",
      "C:/Users/dev/Desktop/App DB/script.sql",
      "rel folder/file.sql",
    ]);
  });
});
