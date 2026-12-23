# CodeGraphy SQL agent guide

Use this rule when exploring Oracle PL/SQL, SQL Server T-SQL, or PostgreSQL / Amazon Aurora repositories indexed with `codegraphy-plugin-sql`.

## Goal

Save tokens on large SQL estates. Prefer the CodeGraphy graph, then open only the source slices that the graph cannot safely explain.

## Graph-first workflow

1. Query CodeGraphy for the SQL symbol, callers, readers, writers, triggers, and package members.
2. Read the symbol `range.startLine` / `range.endLine` and open only that slice.
3. Read mapping confidence from file or symbol metadata:
   - `confidenceScore` (0–100)
   - `confidenceRatio` (0.0–1.0)
   - `confidenceLevel` (`high` | `medium` | `low`)
   - `recommendedStrategy`
   - `dynamicSqlCount`
4. Follow `recommendedStrategy` exactly.

You can also run:

```bash
npx codegraphy-plugin-sql-audit ./sql
```

or call `analyzeDirectoryConfidence(dir)` / `parseSqlFile(...).confidence`.

## Confidence protocol

### `high` → `use-graph`

Trust the graph. Open only the targeted `startLine..endLine` ranges for the symbols you need. Do not load 5,000-line package bodies unless a later check fails.

### `medium` → `verify-flagged-in-source`

Use the graph to find candidates, then inspect the flagged source lines:

- unresolved or dblink references
- dialect fallback
- partial parses / unclosed blocks
- symbols whose ranges look truncated

Keep reads limited to those flagged ranges plus a small surrounding window.

### `low` or any dynamic SQL → `read-source-directly`

If `confidenceLevel` is `low`, or `dynamicSqlCount > 0`, or the source contains `EXECUTE IMMEDIATE`, `OPEN cursor FOR <variable>`, `DBMS_SQL`, `sp_executesql`, `EXEC(@sql)`, or PostgreSQL `EXECUTE` / `OPEN ... FOR EXECUTE` / `format(...)`, read the original source. Static edges cannot see statements assembled at runtime.

## What the graph already knows

- Objects: tables, views, materialized views, procedures, functions, packages, package bodies, triggers, sequences, types, type bodies, synonyms, SQL*Plus scripts
- Edges: `sql:reads`, `sql:writes`, `call`, `sql:triggers_on`, `implements`, `include`, `contains`
- IDs are prefixed with `sql:` (`sql:dbo.usp_sync_orders`)
- Package members are scoped as `sql:hr_pkg.sync_emp` with `containerId`
- Overloaded routines use signature IDs such as `sql:catalog_pkg.location_desc(number)`

Ignore CTEs, `@variables`, `#temp` tables, `DUAL`, `INSERTED`/`DELETED`, and `NEW`/`OLD` as external objects.

## Copy-paste agent rule

```
When a CodeGraphy SQL workspace is available:
1. Query the graph before opening large SQL files.
2. Read confidenceScore, confidenceLevel, recommendedStrategy, and dynamicSqlCount from symbol/file metadata.
3. If strategy is use-graph, open only startLine..endLine for the needed symbols.
4. If strategy is verify-flagged-in-source, inspect only flagged lines and nearby context.
5. If strategy is read-source-directly, or dynamic SQL is present (EXECUTE IMMEDIATE, OPEN cursor FOR variable, DBMS_SQL, sp_executesql, EXEC(@sql), PostgreSQL EXECUTE/OPEN FOR EXECUTE/format), read the original source instead of trusting the graph alone.
```

---

**Nota pt-BR:** use o grafo primeiro. Confiança alta: leia só o intervalo de linhas do símbolo. Confiança média: confira no fonte os pontos sinalizados. Confiança baixa ou SQL dinâmico: leia o arquivo original.
