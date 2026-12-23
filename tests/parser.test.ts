import { describe, expect, it } from "vitest";
import { detectDialect } from "../src/dialect.js";
import { createSqlPlugin, summarizeMappingConfidence } from "../src/index.js";
import { parseSqlFile } from "../src/parser.js";
import { tokenizeSql } from "../src/tokenizer.js";

function dependencyKeys(result: ReturnType<typeof parseSqlFile>): string[] {
  return result.dependencies.map((edge) => `${edge.sourceId}|${edge.kind}|${edge.targetId}`);
}

describe("dialect detection", () => {
  it("detects Oracle from exclusive extensions", () => {
    expect(detectDialect("hr_pkg.pkb", "SELECT 1 FROM dual", "generic")).toBe("oracle");
    expect(detectDialect("load.prc", "", "generic")).toBe("oracle");
  });

  it("scores T-SQL and PostgreSQL heuristics on .sql files", () => {
    expect(
      detectDialect(
        "sync.sql",
        "CREATE OR ALTER PROCEDURE dbo.usp_sync AS BEGIN SET NOCOUNT ON; EXEC dbo.usp_other; END\nGO\n",
        "generic",
      ),
    ).toBe("tsql");

    expect(
      detectDialect(
        "sync.sql",
        "CREATE OR REPLACE FUNCTION public.sync() RETURNS void LANGUAGE plpgsql AS $$ BEGIN PERFORM 1; END; $$;",
        "generic",
      ),
    ).toBe("postgres");
  });
});

describe("tokenizer", () => {
  it("drops comments and strings while preserving line numbers", () => {
    const tokens = tokenizeSql(
      ["SELECT 1", "-- FROM tabela_falsa", "FROM employees", "/*", "FROM hidden_table", "*/", "WHERE name = 'FROM string_table'"].join(
        "\n",
      ),
    );

    expect(tokens.some((token) => token.upper === "TABELA_FALSA")).toBe(false);
    expect(tokens.some((token) => token.upper === "HIDDEN_TABLE")).toBe(false);
    expect(tokens.some((token) => token.upper === "STRING_TABLE")).toBe(false);

    const from = tokens.find((token) => token.upper === "FROM");
    const employees = tokens.find((token) => token.upper === "EMPLOYEES");
    expect(from?.line).toBe(3);
    expect(employees?.line).toBe(3);
  });

  it("opens PostgreSQL dollar-quoted bodies and keeps bracket/quoted identifiers", () => {
    const tokens = tokenizeSql(
      'CREATE FUNCTION f() AS $body$ BEGIN UPDATE "public"."orders" SET n = 1; END; $body$ LANGUAGE plpgsql;',
    );
    expect(tokens.some((token) => token.upper === "UPDATE")).toBe(true);
    expect(tokens.some((token) => token.type === "identifier" && token.value === "public")).toBe(true);
    expect(tokens.some((token) => token.type === "identifier" && token.value === "orders")).toBe(true);

    const tsql = tokenizeSql("SELECT * FROM [dbo].[Customers] WHERE id = @id AND parent_id = #tmp");
    expect(tsql.some((token) => token.type === "identifier" && token.value === "dbo")).toBe(true);
    expect(tsql.some((token) => token.type === "identifier" && token.value === "Customers")).toBe(true);
    expect(tsql.some((token) => token.value === "@id")).toBe(true);
    expect(tsql.some((token) => token.value === "#tmp")).toBe(true);
  });
});

describe("Oracle PL/SQL", () => {
  const source = `
CREATE OR REPLACE PACKAGE BODY hr_pkg AS
  PROCEDURE sync_emp IS
  BEGIN
    INSERT INTO emp_audit (emp_id, dept_name)
    SELECT e.emp_id, d.dept_name
      FROM employees e
      JOIN departments d ON d.dept_id = e.dept_id;

    UPDATE employees
       SET synced = 1
     WHERE emp_id = 10;

    -- FROM tabela_falsa JOIN outra_falsa
    /* INSERT INTO ghost_table SELECT * FROM phantom_table */
  END sync_emp;
END hr_pkg;
/
`;

  it("extracts package body symbols, DML edges, and implements", () => {
    const result = parseSqlFile("src/hr_pkg.pkb", source);

    expect(result.dialect).toBe("oracle");
    expect(result.symbols.some((symbol) => symbol.kind === "package_body" && symbol.name === "hr_pkg")).toBe(true);
    expect(result.symbols.some((symbol) => symbol.kind === "procedure" && symbol.name === "sync_emp")).toBe(true);

    const keys = dependencyKeys(result);
    expect(keys).toContain("hr_pkg.body|implements|hr_pkg");
    expect(keys.some((key) => key.endsWith("|writes|emp_audit"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|employees"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|departments"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|writes|employees"))).toBe(true);
    expect(keys.some((key) => key.includes("tabela_falsa"))).toBe(false);
    expect(keys.some((key) => key.includes("ghost_table"))).toBe(false);
    expect(keys.some((key) => key.includes("phantom_table"))).toBe(false);
  });
});

describe("SQL Server T-SQL", () => {
  const source = `
CREATE OR ALTER PROCEDURE [dbo].[usp_sync_orders]
AS
BEGIN
  SET NOCOUNT ON;

  WITH ranked_orders AS (
    SELECT o.order_id, c.customer_id
      FROM [dbo].[orders] o
      JOIN [dbo].[customers] c ON c.customer_id = o.customer_id
  )
  INSERT INTO [dbo].[order_stage] (order_id, customer_id)
  SELECT order_id, customer_id
    FROM ranked_orders;

  EXEC [dbo].[usp_finalize_orders];
END
GO
`;

  it("parses bracket identifiers, ignores CTEs, and records EXEC calls", () => {
    const result = parseSqlFile("sql/usp_sync_orders.sql", source);

    expect(result.dialect).toBe("tsql");
    expect(result.symbols.some((symbol) => symbol.kind === "procedure" && symbol.id === "dbo.usp_sync_orders")).toBe(
      true,
    );

    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.includes("ranked_orders"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|reads|dbo.orders"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|dbo.customers"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|writes|dbo.order_stage"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|calls|dbo.usp_finalize_orders"))).toBe(true);
  });
});

describe("PostgreSQL / Aurora PL/pgSQL", () => {
  const source = `
CREATE OR REPLACE FUNCTION public.sync_accounts()
RETURNS void
AS $$
BEGIN
  PERFORM public.touch_account(account_id)
    FROM public.accounts
   WHERE active;

  UPDATE public.accounts
     SET synced_at = NOW()
   WHERE active;
END;
$$ LANGUAGE plpgsql;
`;

  it("extracts PERFORM calls and UPDATE writes inside dollar quotes", () => {
    const result = parseSqlFile("db/sync_accounts.sql", source);

    expect(result.dialect).toBe("postgres");
    expect(result.symbols.some((symbol) => symbol.kind === "function" && symbol.id === "public.sync_accounts")).toBe(
      true,
    );

    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|calls|public.touch_account"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|writes|public.accounts"))).toBe(true);
  });
});

describe("triggers", () => {
  it("emits triggers_on for CREATE TRIGGER ... ON <table>", () => {
    const source = `
CREATE TRIGGER dbo.trg_customers_audit
ON dbo.customers
AFTER INSERT, UPDATE
AS
BEGIN
  INSERT INTO dbo.customer_audit (customer_id)
  SELECT customer_id FROM inserted;
END
`;
    const result = parseSqlFile("sql/trg_customers_audit.sql", source, { defaultDialect: "tsql" });
    expect(result.symbols.some((symbol) => symbol.kind === "trigger")).toBe(true);
    expect(dependencyKeys(result)).toContain("dbo.trg_customers_audit|triggers_on|dbo.customers");
    expect(dependencyKeys(result).some((key) => key.endsWith("|writes|dbo.customer_audit"))).toBe(true);
    expect(dependencyKeys(result).some((key) => key.includes("inserted"))).toBe(false);
  });
});

describe("default schema", () => {
  it("normalizes unqualified names with defaultSchema dbo", () => {
    const source = `
CREATE PROCEDURE sync_customers
AS
BEGIN
  UPDATE customers SET active = 0 WHERE id = 1;
  SELECT * FROM orders;
END
`;
    const result = parseSqlFile("sql/sync_customers.sql", source, {
      defaultDialect: "tsql",
      defaultSchema: "dbo",
    });

    expect(result.symbols.some((symbol) => symbol.id === "dbo.sync_customers")).toBe(true);
    const keys = dependencyKeys(result);
    expect(keys.some((key) => key.endsWith("|writes|dbo.customers"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|dbo.orders"))).toBe(true);
  });
});

describe("large multi-statement files", () => {
  it("keeps object scopes separate across GO batches and ignores temp tables", () => {
    const source = `
CREATE TABLE dbo.customers (
  id int NOT NULL
);
GO

CREATE OR ALTER PROCEDURE dbo.load_customers
AS
BEGIN
  SELECT * INTO #staging FROM dbo.customers;
  INSERT INTO dbo.customer_archive SELECT * FROM #staging;
  EXEC dbo.finalize_load;
END
GO

CREATE VIEW dbo.active_customers
AS
  SELECT id FROM dbo.customers WHERE active = 1;
GO
`;
    const result = parseSqlFile("sql/schema.sql", source, { defaultDialect: "tsql", defaultSchema: "dbo" });
    const keys = dependencyKeys(result);

    expect(result.symbols.map((symbol) => symbol.id)).toEqual(
      expect.arrayContaining(["dbo.customers", "dbo.load_customers", "dbo.active_customers"]),
    );
    expect(keys.some((key) => key.includes("#staging") || key.includes("staging"))).toBe(false);
    expect(keys).toContain("dbo.load_customers|calls|dbo.finalize_load");
    expect(keys).toContain("dbo.active_customers|reads|dbo.customers");
    expect(keys.some((key) => key.startsWith("dbo.load_customers|") && key.endsWith("|reads|dbo.customers"))).toBe(
      true,
    );
  });
});

describe("CodeGraphy adapter", () => {
  it("returns an IPlugin aligned with @codegraphy-dev/plugin-api", async () => {
    const plugin = createSqlPlugin({ defaultSchema: "dbo", defaultDialect: "tsql" });
    expect(plugin.id).toBe("codegraphy.sql");
    expect(plugin.apiVersion).toBe("^4.0.0");
    expect(plugin.supportedExtensions).toContain(".sql");
    expect(plugin.supportedExtensions).toContain(".pkb");

    const analysis = await plugin.analyzeFile?.(
      "/workspace/sql/usp_sync_orders.sql",
      `
CREATE OR ALTER PROCEDURE dbo.usp_sync_orders
AS
BEGIN
  SELECT * FROM dbo.orders;
  EXEC dbo.usp_finalize_orders;
END
`,
      "/workspace",
    );

    expect(analysis?.filePath).toBe("/workspace/sql/usp_sync_orders.sql");
    expect(analysis?.symbols?.some((symbol) => symbol.id === "sql:dbo.usp_sync_orders")).toBe(true);
    expect(analysis?.relations?.some((relation) => relation.kind === "sql:reads")).toBe(true);
    expect(analysis?.relations?.some((relation) => relation.kind === "call")).toBe(true);
    expect(analysis?.nodes?.some((node) => node.id === "sql:dbo.orders")).toBe(true);

    const routine = analysis?.symbols?.find((symbol) => symbol.id === "sql:dbo.usp_sync_orders");
    expect(routine?.range?.startLine).toBeGreaterThan(0);
    expect(routine?.range?.endLine).toBeGreaterThanOrEqual(routine?.range?.startLine ?? 0);
    expect(routine?.signature).toContain("usp_sync_orders");
    expect(routine?.metadata?.confidenceScore).toEqual(expect.any(Number));
    expect(analysis?.nodes?.some((node) => node.metadata?.recommendedStrategy)).toBe(true);
  });
});

describe("line ranges and package members", () => {
  it("records startLine/endLine for package-scoped routines", () => {
    const source = [
      "CREATE OR REPLACE PACKAGE BODY hr_pkg AS",
      "  PROCEDURE sync_emp IS",
      "  BEGIN",
      "    UPDATE employees SET synced = 1;",
      "  END sync_emp;",
      "",
      "  FUNCTION emp_count RETURN NUMBER IS",
      "  BEGIN",
      "    RETURN 1;",
      "  END emp_count;",
      "END hr_pkg;",
    ].join("\n");

    const result = parseSqlFile("src/hr_pkg.pkb", source);
    const proc = result.symbols.find((symbol) => symbol.name === "sync_emp");
    const fn = result.symbols.find((symbol) => symbol.name === "emp_count");
    const body = result.symbols.find((symbol) => symbol.kind === "package_body");

    expect(proc?.containerId).toBe("hr_pkg.body");
    expect(proc?.startLine).toBe(2);
    expect(proc?.endLine).toBeGreaterThanOrEqual(5);
    expect(fn?.startLine).toBe(7);
    expect(fn?.endLine).toBeGreaterThanOrEqual(10);
    expect(body?.startLine).toBe(1);
    expect(body?.endLine).toBeGreaterThanOrEqual(11);
    expect(result.dependencies.some((edge) => edge.sourceId === "hr_pkg.sync_emp" && edge.targetId === "employees")).toBe(
      true,
    );
  });
});

describe("enterprise SQL patterns", () => {
  it("tracks CTE chains, MERGE USING, dblinks, and synonyms", () => {
    const source = `
CREATE SYNONYM dbo.orders_syn FOR dbo.orders;
GO
CREATE OR ALTER PROCEDURE dbo.usp_merge_orders
AS
BEGIN
  WITH src AS (
    SELECT id FROM dbo.orders
  ),
  ranked AS (
    SELECT id FROM src
  )
  MERGE INTO dbo.order_stage AS tgt
  USING ranked AS src
    ON tgt.id = src.id
  WHEN MATCHED THEN UPDATE SET id = src.id;

  SELECT * FROM remote_orders@hr_link;
END
GO
`;
    const result = parseSqlFile("sql/merge.sql", source, { defaultDialect: "tsql", defaultSchema: "dbo" });
    const keys = dependencyKeys(result);
    expect(result.symbols.some((symbol) => symbol.kind === "synonym" && symbol.id === "dbo.orders_syn")).toBe(true);
    expect(keys.some((key) => key.includes("ranked") || key.includes("|src"))).toBe(false);
    expect(keys.some((key) => key.endsWith("|writes|dbo.order_stage"))).toBe(true);
    expect(keys.some((key) => key.endsWith("|reads|dbo.orders"))).toBe(true);
    expect(result.dependencies.some((edge) => edge.dblink === "hr_link")).toBe(true);
    expect(result.unresolvedReferences.some((item) => item.includes("hr_link"))).toBe(true);
  });

  it("detects dynamic SQL across Oracle, T-SQL, and PostgreSQL", () => {
    const oracle = parseSqlFile(
      "dyn.prc",
      "CREATE PROCEDURE p IS BEGIN EXECUTE IMMEDIATE 'DELETE FROM employees'; DBMS_SQL.PARSE(1, 'x', 1); END;",
    );
    expect(oracle.dynamicSql.some((site) => site.kind === "execute_immediate")).toBe(true);
    expect(oracle.dynamicSql.some((site) => site.kind === "dbms_sql")).toBe(true);

    const tsql = parseSqlFile(
      "dyn.sql",
      "CREATE OR ALTER PROCEDURE dbo.p AS BEGIN EXEC sp_executesql @stmt; EXEC(@sql); END\nGO\n",
      { defaultDialect: "tsql" },
    );
    expect(tsql.dynamicSql.some((site) => site.kind === "sp_executesql")).toBe(true);
    expect(tsql.dynamicSql.some((site) => site.kind === "exec_string" || site.kind === "exec_variable")).toBe(true);

    const postgres = parseSqlFile(
      "dyn_pg.sql",
      "CREATE FUNCTION public.p() RETURNS void LANGUAGE plpgsql AS $$ BEGIN EXECUTE format('SELECT 1'); END; $$;",
    );
    expect(postgres.dynamicSql.length).toBeGreaterThan(0);
  });
});

describe("mapping confidence", () => {
  it("scores high for static mapped SQL and low when dynamic SQL dominates", () => {
    const high = parseSqlFile(
      "sql/static.sql",
      `
CREATE OR ALTER PROCEDURE dbo.usp_ok
AS
BEGIN
  SELECT * FROM dbo.orders;
  EXEC dbo.usp_finalize;
END
`,
      { defaultDialect: "tsql", defaultSchema: "dbo" },
    );
    expect(high.confidence.score).toBeGreaterThanOrEqual(80);
    expect(high.confidence.level).toBe("high");
    expect(high.confidence.recommendedStrategy).toBe("use-graph");
    expect(high.confidence.ratio).toBeGreaterThanOrEqual(0.8);

    const low = parseSqlFile(
      "sql/dynamic.sql",
      `
CREATE PROCEDURE p AS
BEGIN
  EXEC(@sql);
  EXEC sp_executesql @stmt;
  EXECUTE IMMEDIATE 'DELETE FROM t';
END
`,
      { defaultDialect: "generic" },
    );
    expect(low.confidence.metrics.dynamicSqlCount).toBeGreaterThan(0);
    expect(low.confidence.recommendedStrategy).toBe("read-source-directly");
    expect(["medium", "low"]).toContain(low.confidence.level);

    const summary = summarizeMappingConfidence([high, low]);
    expect(summary.metrics.dynamicSqlCount).toBeGreaterThan(0);
    expect(summary.reasons.length).toBeGreaterThan(0);
  });

  it("honors configurable confidence thresholds", () => {
    const result = parseSqlFile(
      "sql/static.sql",
      "CREATE VIEW dbo.v AS SELECT id FROM dbo.orders;",
      {
        defaultDialect: "tsql",
        defaultSchema: "dbo",
        confidenceThresholds: { high: 99, medium: 90 },
      },
    );
    expect(result.confidence.level).not.toBe("high");
  });
});

describe("huge-file performance", () => {
  it("parses a multi-thousand-line script in a single pass", () => {
    const chunks = ["-- enterprise batch"];
    for (let i = 0; i < 250; i += 1) {
      chunks.push(`
CREATE OR ALTER PROCEDURE dbo.usp_${i}
AS
BEGIN
  SELECT * FROM dbo.orders_${i % 7};
  UPDATE dbo.stage_${i % 5} SET n = ${i};
  EXEC dbo.usp_finalize;
END
GO
`);
    }
    const source = chunks.join("\n");
    expect(source.split("\n").length).toBeGreaterThan(2000);

    const started = Date.now();
    const result = parseSqlFile("sql/huge.sql", source, { defaultDialect: "tsql", defaultSchema: "dbo" });
    const elapsed = Date.now() - started;

    expect(result.symbols.length).toBe(250);
    expect(result.dependencies.length).toBeGreaterThan(250);
    expect(elapsed).toBeLessThan(2000);
  });
});

