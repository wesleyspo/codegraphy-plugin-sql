# codegraphy-plugin-sql

Multi-dialect SQL static analysis plugin for [CodeGraphy](https://codegraphy.dev). It indexes Oracle PL/SQL, SQL Server T-SQL, and PostgreSQL / Amazon Aurora PL/pgSQL so agents can trace tables, views, routines, packages, and triggers without dumping entire scripts into context.

The parser is self-contained: no `node-sql-parser` or other runtime SQL engines. Tokenization and parsing are single-pass and linear, including comments, string literals, T-SQL `GO` batches, Oracle `/` terminators, package-body members, object-type members, overloaded routines, SQL*Plus includes, and PostgreSQL dollar quotes.

## Requirements

- Node.js `^22.14.0 || >=23.6.0` (same runtime CodeGraphy Core uses)
- CodeGraphy Core with Plugin API `4.0.0`
- Type definitions from `@codegraphy-dev/plugin-api` `8.0.0`

`@codegraphy-dev/plugin-api` is a type-only package. The npm package version is `8.0.0`; the Core runtime still validates plugins against Plugin API `4.0.0` (`apiVersion: "^4.0.0"`).

Core persists plugin `signature`, `range.startLine` / `range.endLine`, and scalar `metadata`. Fields such as `qualifiedName`, `containerId`, `docComment`, and mapping confidence are stored in that metadata because they are not first-class `IAnalysisSymbol` properties.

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
        "extensions": [".sql", ".pks", ".pkb", ".pls", ".plb", ".prc", ".fnc", ".trg", ".tps", ".tpb"],
        "confidenceThresholds": { "high": 80, "medium": 50 }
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
| `confidenceThresholds.high` | `number` | Minimum score for `high` (default `80`) |
| `confidenceThresholds.medium` | `number` | Minimum score for `medium` (default `50`) |

If `defaultSchema` is omitted, T-SQL names default to `dbo` and PostgreSQL names default to `public`.

## Supported dialects

| Dialect | Typical files | Signals used for detection |
| --- | --- | --- |
| Oracle PL/SQL | `.pks`, `.pkb`, `.pls`, `.plb`, `.prc`, `.fnc`, `.trg`, `.tps`, `.tpb`, `.sql` | `PACKAGE` / `PACKAGE BODY`, `EDITIONABLE`, `TYPE BODY`, `VARCHAR2`, `EXECUTE IMMEDIATE`, `SET DEFINE OFF`, `"SCHEMA"."OBJECT"`, `oracle/` paths |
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
| Sequence / type / type body / synonym / SQL*Plus script | `sequence`, `type`, `type_body`, `synonym`, `script` |

| Parser edge | CodeGraphy kind | SQL sources |
| --- | --- | --- |
| `reads` | `sql:reads` | `FROM`, `JOIN`, `USING`, `REFERENCES`, synonym targets |
| `writes` | `sql:writes` | `INSERT`, `UPDATE`, `DELETE`, `MERGE`, `TRUNCATE` |
| `calls` | `call` | `EXEC`, `EXECUTE`, `CALL`, `PERFORM`, package/procedure invocations |
| `triggers_on` | `sql:triggers_on` | `CREATE TRIGGER ... ON <table>` |
| `implements` | `implements` | `CREATE PACKAGE BODY` → package specification, `CREATE TYPE BODY` → type specification |
| `includes` | `include` | SQL*Plus `@file.sql` / `@@file.sql` |

Node and symbol IDs are prefixed with `sql:` (for example `sql:dbo.usp_sync_orders`). Package members use `sql:hr_pkg.sync_emp` and `containerId`. Overloaded routines keep distinct IDs such as `sql:catalog_pkg.location_desc(number)`. Each symbol carries `range.startLine` / `range.endLine` so agents can open only that slice.

The plugin also uses Core lifecycle hooks:

- `onPreAnalyze` builds a workspace object catalog for cross-file `toFilePath` resolution
- `onFilesChanged` reindexes changed SQL files and asks Core to refresh dependents
- `analyzeFile` writes per-file confidence into symbol/node metadata

## Mapping confidence

Every `parseSqlFile` result includes `confidence`:

| Field | Meaning |
| --- | --- |
| `score` | Integer percentage, `0`–`100` |
| `ratio` | Same score as `0.0`–`1.0` |
| `level` | `high`, `medium`, or `low` |
| `recommendedStrategy` | `use-graph`, `verify-flagged-in-source`, or `read-source-directly` |
| `metrics` | statements, dynamic SQL, unresolved refs, anomalies, dialect confidence |
| `reasons` | Concrete uncertainty factors |

Dynamic SQL (`EXECUTE IMMEDIATE`, `OPEN cursor FOR variable`, `DBMS_SQL`, `sp_executesql`, `EXEC(@sql)`, PostgreSQL `EXECUTE` / `OPEN ... FOR EXECUTE` / `format`) always recommends `read-source-directly`. Scripts with nothing mapped score `low`.

Post-index audit:

```bash
npx codegraphy-plugin-sql-audit ./path/to/sql
npx codegraphy-plugin-sql-audit ./path/to/sql --schema dbo --dialect tsql
```

```ts
import {
  analyzeDirectoryConfidence,
  parseSqlFile,
  summarizeMappingConfidence,
} from "codegraphy-plugin-sql";

const file = parseSqlFile("sql/usp_sync.sql", source);
console.log(file.confidence.score, file.confidence.recommendedStrategy);

const report = await analyzeDirectoryConfidence("./sql");
console.log(report.confidence.level);
```

AI agents should follow [`prompts/ai-codegraphy-guide.md`](prompts/ai-codegraphy-guide.md).

## Usage examples

Parse a file without CodeGraphy:

```ts
import { parseSqlFile } from "codegraphy-plugin-sql";

const result = parseSqlFile("src/hr_pkg.pkb", source, {
  defaultSchema: "hr",
});

for (const symbol of result.symbols) {
  console.log(`${symbol.qualifiedName} ${symbol.startLine}-${symbol.endLine}`);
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

Expected edges include `hr_pkg.body -[implements]-> hr_pkg`, writes to `emp_audit`, and reads from `employees` / `departments`. `sync_emp` is scoped to the package and exposes a line range.

## Model scripts

Reusable fixtures live under [`examples/`](examples/README.md):

- `examples/oracle`, `examples/tsql`, `examples/postgres` — clean enterprise-style scripts
- `examples/errors` — intentionally malformed scripts used to verify crash-free recovery and confidence calibration

```bash
npm run build
node dist/cli.js examples/oracle --dialect oracle
node dist/cli.js examples/errors
```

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
