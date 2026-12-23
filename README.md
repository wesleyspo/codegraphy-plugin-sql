# codegraphy-plugin-sql

Multi-dialect SQL static analysis plugin for [CodeGraphy](https://codegraphy.dev). It indexes Oracle PL/SQL, SQL Server T-SQL, and PostgreSQL / Amazon Aurora PL/pgSQL so agents can trace tables, views, routines, packages, and triggers without dumping entire scripts into context.

The parser is self-contained: no `node-sql-parser` or other runtime SQL engines. Comments, string literals, T-SQL batches, Oracle package bodies, and PostgreSQL dollar quotes are handled by a dedicated tokenizer.

## Requirements

- Node.js `^22.14.0 || >=23.6.0` (same runtime CodeGraphy Core uses)
- CodeGraphy Core with Plugin API `4.0.0`
- Type definitions from `@codegraphy-dev/plugin-api` `8.0.0`

`@codegraphy-dev/plugin-api` is a type-only package. The npm package version is `8.0.0`; the Core runtime still validates plugins against Plugin API `4.0.0` (`apiVersion: "^4.0.0"`).

## Installation

```bash
npm install -g @codegraphy-dev/core
npm install -g codegraphy-plugin-sql
codegraphy plugins register codegraphy-plugin-sql
codegraphy plugins enable codegraphy.sql
```

From a local checkout:

```bash
npm install
npm run build
codegraphy plugins link /path/to/codegraphy-plugin-sql
codegraphy -C /path/to/sql-workspace plugins enable codegraphy.sql
codegraphy -C /path/to/sql-workspace index
```

## CodeGraphy configuration

CodeGraphy does not load plugins from `codegraphy.config.ts`. Registration lives in `package.json#codegraphy.plugins`, and workspace activation lives in `.codegraphy/settings.json`.

This package already ships the Core descriptor:

```json
{
  "codegraphy": {
    "plugins": [
      {
        "id": "codegraphy.sql",
        "name": "SQL (Oracle PL/SQL, T-SQL, PL/pgSQL)",
        "host": "core",
        "entry": "./dist/index.js",
        "apiVersion": "^4.0.0"
      }
    ]
  }
}
```

Workspace options are merged from the descriptor `defaultOptions` and the workspace plugin entry:

```json
{
  "plugins": [
    {
      "id": "codegraphy.sql",
      "activation": "enabled",
      "options": {
        "defaultDialect": "oracle",
        "defaultSchema": "HR",
        "extensions": [".sql", ".pks", ".pkb", ".pls", ".plb", ".prc", ".fnc", ".trg"]
      }
    }
  ]
}
```

| Option | Type | Purpose |
| --- | --- | --- |
| `defaultDialect` | `"oracle" \| "tsql" \| "postgres" \| "generic"` | Fallback when extension and heuristics are inconclusive |
| `defaultSchema` | `string` | Schema applied to unqualified object names |
| `extensions` | `string[]` | Override the default SQL file extensions |

If `defaultSchema` is omitted, T-SQL names default to `dbo` and PostgreSQL names default to `public`.

## Supported dialects

| Dialect | Typical files | Signals used for detection |
| --- | --- | --- |
| Oracle PL/SQL | `.pks`, `.pkb`, `.pls`, `.plb`, `.prc`, `.fnc`, `.trg`, `.sql` | `PACKAGE` / `PACKAGE BODY`, `VARCHAR2`, `SYSDATE`, `NVL`, `DBMS_OUTPUT` |
| SQL Server T-SQL | `.sql` | `GO`, `SET NOCOUNT`, `NVARCHAR`, `[dbo].`, `CREATE OR ALTER PROC` |
| PostgreSQL / Aurora PL/pgSQL | `.sql` | `LANGUAGE plpgsql`, `$$` / `$tag$`, `PERFORM`, `JSONB`, `::type` |

## Graph objects and edges

| SQL object | Symbol kind |
| --- | --- |
| Table | `table` |
| View | `view` |
| Materialized view | `materialized_view` |
| Procedure | `procedure` |
| Function | `function` |
| Package / package body | `package`, `package_body` |
| Trigger | `trigger` |
| Sequence / type | `sequence`, `type` |

| Parser edge | CodeGraphy kind | SQL sources |
| --- | --- | --- |
| `reads` | `sql:reads` | `FROM`, `JOIN`, `USING`, `REFERENCES` |
| `writes` | `sql:writes` | `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE` |
| `calls` | `call` | `EXEC`, `EXECUTE`, `CALL`, `PERFORM`, package/procedure invocations |
| `triggers_on` | `sql:triggers_on` | `CREATE TRIGGER ... ON <table>` |
| `implements` | `implements` | `CREATE PACKAGE BODY` → package specification |

Node and symbol IDs are prefixed with `sql:` (for example `sql:dbo.usp_sync_orders`). CTEs, `@variables`, `#temp` tables, `DUAL`, `INSERTED`/`DELETED`, and `NEW`/`OLD` are excluded from the graph.

## Usage examples

Parse a file without CodeGraphy:

```ts
import { parseSqlFile } from "codegraphy-plugin-sql";

const result = parseSqlFile("src/hr_pkg.pkb", source, {
  defaultSchema: "hr",
});

for (const edge of result.dependencies) {
  console.log(`${edge.sourceId} -[${edge.kind}]-> ${edge.targetId}`);
}
```

Create the CodeGraphy plugin runtime:

```ts
import createSqlPlugin from "codegraphy-plugin-sql";

const plugin = createSqlPlugin({
  defaultDialect: "postgres",
  defaultSchema: "public",
});
```

Oracle package body:

```sql
CREATE OR REPLACE PACKAGE BODY hr_pkg AS
  PROCEDURE sync_emp IS
  BEGIN
    INSERT INTO emp_audit
    SELECT e.emp_id, d.dept_name
      FROM employees e
      JOIN departments d ON d.dept_id = e.dept_id;
  END;
END hr_pkg;
```

Expected edges include `hr_pkg.body -[implements]-> hr_pkg`, writes to `emp_audit`, and reads from `employees` / `departments`.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
```

`npm run build` emits `dist/index.js` and `dist/index.d.ts`.

## License

MIT © 2026 Wesley Silva de Oliveira
