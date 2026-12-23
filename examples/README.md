# Model SQL scripts

These scripts are synthetic fixtures for `codegraphy-plugin-sql`. They use a generic warehouse / catalog domain and contain no proprietary object names.

## Clean scripts

| Path | Dialect | What it exercises |
| --- | --- | --- |
| `oracle/catalog_pkg.pks` | Oracle PL/SQL | Package spec, overloaded routines, declaration `endLine` |
| `oracle/catalog_pkg.pkb` | Oracle PL/SQL | Package body overloads, `OPEN ... FOR` dynamic SQL, collection assignment, local methods |
| `oracle/editionable_sync.sql` | Oracle PL/SQL | `CREATE OR REPLACE EDITIONABLE PROCEDURE`, `"SCHEMA"."OBJECT"` |
| `oracle/geom_t.tps` | Oracle PL/SQL | `CREATE TYPE` with `CONSTRUCTOR` / `MEMBER` / `STATIC` / `MAP` / `ORDER` |
| `oracle/geom_t.tpb` | Oracle PL/SQL | `CREATE TYPE BODY` members |
| `oracle/sales_mv.sql` | Oracle SQL | Materialized view with arithmetic `/ CASE ... END` and `USING ENFORCED CONSTRAINTS` |
| `oracle/order_audit.trg` | Oracle PL/SQL | Trigger |
| `oracle/master_install.sql` | SQL*Plus | `@` / `@@` include graph |
| `oracle/master_spaces.sql` | SQL*Plus | Include paths with spaces |
| `oracle/standalone_decl.sql` | Oracle PL/SQL | Standalone procedure/function declaration sections |
| `oracle/my_type_combined.sql` | Oracle PL/SQL | Combined `TYPE` + `TYPE BODY`, constructor overloads, nested member procedure |
| `oracle/type_case_nested.sql` | Oracle PL/SQL | Nested unnamed `END;` plus `CASE ... END CONNECT BY` inside a `TYPE BODY` |
| `oracle/includes/*.sql` | Oracle SQL | Included leaf scripts |
| `tsql/warehouse_batch.sql` | SQL Server T-SQL | `GO` batches, procedures, views, CTEs, `MERGE`, `sp_executesql` |
| `postgres/warehouse_api.sql` | PostgreSQL / Aurora PL/pgSQL | Dollar quotes, overloads, `OPEN ... FOR EXECUTE`, triggers, views |

## Intentionally malformed scripts

| Path | Anomaly |
| --- | --- |
| `errors/oracle_unclosed_begin.pkb` | Missing `END` before the next package procedure |
| `errors/oracle_truncated_view.sql` | Truncated `CREATE VIEW` after a valid view |
| `errors/oracle_mismatched_end.sql` | `END wrong_name;` plus a stray `/` |
| `errors/tsql_broken_table.sql` | `CREATE TABLE` cut off mid-file, then a valid procedure |
| `errors/postgres_unclosed.sql` | Unclosed dollar-quoted function, then a valid function |

Run the audit CLI over both sets:

```bash
npm run build
node dist/cli.js examples/oracle --dialect oracle
node dist/cli.js examples/errors
```

Clean scripts should map symbols and edges. Error scripts must finish without throwing, surface anomalies, drop confidence, and still recover valid surrounding objects.
