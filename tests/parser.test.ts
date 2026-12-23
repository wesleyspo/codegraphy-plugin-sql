import { describe, expect, it } from "vitest";
import { detectDialect } from "../src/dialect.js";
import { createSqlPlugin } from "../src/index.js";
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
  });
});
