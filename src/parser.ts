import { detectDialect } from "./dialect.js";
import { tokenizeSql, type Token } from "./tokenizer.js";
import type {
  SqlDependency,
  SqlDialect,
  SqlEdgeKind,
  SqlObjectKind,
  SqlParseResult,
  SqlPluginOptions,
  SqlSymbol,
} from "./types.js";

interface QualifiedName {
  id: string;
  name: string;
  schema?: string;
  parts: string[];
  line: number;
}

const CREATE_MODIFIERS = new Set([
  "OR",
  "REPLACE",
  "ALTER",
  "TEMP",
  "TEMPORARY",
  "GLOBAL",
  "LOCAL",
  "UNIQUE",
  "CLUSTERED",
  "NONCLUSTERED",
  "EDITIONABLE",
  "NONEDITIONABLE",
  "FORCE",
  "NO",
  "EDITIONING",
  "PRIVATE",
  "PUBLIC",
  "UNLOGGED",
  "MATERIALIZED",
]);

const OBJECT_KIND_BY_KEYWORD: Record<string, SqlObjectKind> = {
  TABLE: "table",
  VIEW: "view",
  PROCEDURE: "procedure",
  PROC: "procedure",
  FUNCTION: "function",
  PACKAGE: "package",
  TRIGGER: "trigger",
  SEQUENCE: "sequence",
  TYPE: "type",
};

const JOIN_PREFIXES = new Set([
  "INNER",
  "LEFT",
  "RIGHT",
  "FULL",
  "CROSS",
  "OUTER",
  "NATURAL",
  "STRAIGHT",
]);

const FROM_LIST_TERMINATORS = new Set([
  "WHERE",
  "GROUP",
  "HAVING",
  "ORDER",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "MINUS",
  "LIMIT",
  "OFFSET",
  "FETCH",
  "FOR",
  "WINDOW",
  "RETURNING",
  "SET",
  "WHEN",
  "CONNECT",
  "START",
  "MODEL",
  "PIVOT",
  "UNPIVOT",
  "QUALIFY",
  "OPTION",
  "WITH",
  "ON",
  "USING",
  "JOIN",
  "INNER",
  "LEFT",
  "RIGHT",
  "FULL",
  "CROSS",
  "OUTER",
  "APPLY",
  "GO",
  "END",
  "ELSE",
  "THEN",
  "LOOP",
  "BEGIN",
  "EXCEPTION",
  "INTO",
]);

const STATEMENT_STARTERS = new Set([
  "SELECT",
  "INSERT",
  "UPDATE",
  "DELETE",
  "MERGE",
  "TRUNCATE",
  "CREATE",
  "ALTER",
  "DROP",
  "WITH",
  "EXEC",
  "EXECUTE",
  "CALL",
  "PERFORM",
  "BEGIN",
  "DECLARE",
  "IF",
  "WHILE",
  "FOR",
  "LOOP",
  "RETURN",
  "OPEN",
  "FETCH",
  "CLOSE",
  "COMMIT",
  "ROLLBACK",
  "GRANT",
  "REVOKE",
  "ANALYZE",
  "VACUUM",
  "COMMENT",
  "SET",
  "USE",
  "PRINT",
  "RAISERROR",
  "THROW",
  "RAISE",
]);

const EXCLUDED_NAMES = new Set([
  "DUAL",
  "LATERAL",
  "UNNEST",
  "GENERATE_SERIES",
  "GENERATE_SUBSCRIPTS",
  "OPENJSON",
  "STRING_SPLIT",
  "OPENQUERY",
  "OPENROWSET",
  "OPENDATASOURCE",
  "INSERTED",
  "DELETED",
  "NEW",
  "OLD",
  "TABLE",
  "SELECT",
  "VALUES",
  "XMLTABLE",
  "JSON_TABLE",
  "JSON_TABLE",
  "CONTAINSTABLE",
  "FREETEXTTABLE",
  "CHANGETABLE",
  "ROWS",
  "RANGE",
  "ONLY",
  "OF",
  "AS",
  "ON",
  "SET",
  "WHERE",
  "FROM",
  "JOIN",
  "INTO",
  "USING",
  "DEFAULT",
  "NULL",
  "TRUE",
  "FALSE",
  "CASE",
  "WHEN",
  "THEN",
  "ELSE",
  "END",
  "AND",
  "OR",
  "NOT",
  "IN",
  "EXISTS",
  "BETWEEN",
  "LIKE",
  "ILIKE",
  "IS",
  "BY",
  "ALL",
  "ANY",
  "SOME",
  "DISTINCT",
  "TOP",
  "PERCENT",
  "WITH",
  "RECURSIVE",
  "INNER",
  "LEFT",
  "RIGHT",
  "FULL",
  "CROSS",
  "OUTER",
  "APPLY",
  "NATURAL",
  "UNION",
  "INTERSECT",
  "EXCEPT",
  "GROUP",
  "ORDER",
  "HAVING",
  "LIMIT",
  "OFFSET",
  "FETCH",
  "FOR",
  "EACH",
  "ROW",
  "STATEMENT",
  "BEFORE",
  "AFTER",
  "INSTEAD",
  "OF",
  "REFERENCING",
  "NEW",
  "OLD",
  "BEGIN",
  "DECLARE",
  "IF",
  "ELSIF",
  "ELSEIF",
  "WHILE",
  "LOOP",
  "RETURN",
  "RETURNS",
  "LANGUAGE",
  "IMMUTABLE",
  "STABLE",
  "VOLATILE",
  "CALLED",
  "STRICT",
  "SECURITY",
  "DEFINER",
  "INVOKER",
  "PARALLEL",
  "ENABLE",
  "DISABLE",
  "VALIDATE",
  "NOVALIDATE",
  "CONSTRAINT",
  "PRIMARY",
  "FOREIGN",
  "KEY",
  "REFERENCES",
  "CHECK",
  "INDEX",
  "UNIQUE",
  "CLUSTERED",
  "NONCLUSTERED",
  "INCLUDE",
  "FILTER",
  "OVER",
  "PARTITION",
  "ASC",
  "DESC",
  "NULLS",
  "FIRST",
  "LAST",
  "CASCADE",
  "RESTRICT",
  "NO",
  "ACTION",
  "MATCH",
  "SIMPLE",
  "PARTIAL",
  "FULL",
  "DEFERRABLE",
  "INITIALLY",
  "IMMEDIATE",
  "DEFERRED",
  "NEXTVAL",
  "CURRVAL",
  "NEXT",
  "VALUE",
  "IDENTITY",
  "ROWGUIDCOL",
  "SPARSE",
  "FILESTREAM",
  "OUTPUT",
  "INSERTED",
  "DELETED",
  "MERGE",
  "MATCHED",
  "SOURCE",
  "TARGET",
  "CALL",
  "EXEC",
  "EXECUTE",
  "PERFORM",
  "GO",
  "USE",
  "DATABASE",
  "SCHEMA",
  "USER",
  "ROLE",
  "LOGIN",
  "AUTHORIZATION",
  "OWNER",
  "TO",
  "GRANT",
  "REVOKE",
  "PUBLIC",
  "CURRENT_USER",
  "SESSION_USER",
  "SYSTEM_USER",
  "CURRENT_SCHEMA",
  "SYSDATE",
  "SYSTIMESTAMP",
  "GETDATE",
  "GETUTCDATE",
  "CURRENT_TIMESTAMP",
  "CURRENT_DATE",
  "CURRENT_TIME",
  "LOCALTIMESTAMP",
  "LOCALTIME",
  "LEVEL",
  "ROWNUM",
  "ROWID",
  "ROWCOUNT",
  "SQLCODE",
  "SQLERRM",
  "SQLSTATE",
  "FOUND",
  "NOTFOUND",
  "ISOPEN",
  "BULK",
  "COLLECT",
  "FORALL",
  "SAVE",
  "EXCEPTIONS",
  "INDICES",
  "VALUES",
  "OF",
  "PRIOR",
  "CONNECT",
  "NOCYCLE",
  "SIBLINGS",
  "PIVOT",
  "UNPIVOT",
  "XML",
  "JSON",
  "TEXT",
  "NTEXT",
  "IMAGE",
  "BINARY",
  "VARBINARY",
  "CHAR",
  "VARCHAR",
  "VARCHAR2",
  "NVARCHAR",
  "NCHAR",
  "NUMBER",
  "NUMERIC",
  "DECIMAL",
  "DEC",
  "INT",
  "INTEGER",
  "SMALLINT",
  "BIGINT",
  "TINYINT",
  "FLOAT",
  "REAL",
  "DOUBLE",
  "PRECISION",
  "BIT",
  "BOOLEAN",
  "BOOL",
  "DATE",
  "TIME",
  "TIMESTAMP",
  "TIMESTAMPTZ",
  "INTERVAL",
  "BYTEA",
  "UUID",
  "JSON",
  "JSONB",
  "XMLTYPE",
  "CLOB",
  "NCLOB",
  "BLOB",
  "BFILE",
  "RAW",
  "LONG",
  "UROWID",
  "PLS_INTEGER",
  "BINARY_INTEGER",
  "SIMPLE_INTEGER",
  "NATURAL",
  "POSITIVE",
  "SIGNTYPE",
  "REF",
  "CURSOR",
  "RECORD",
  "VARRAY",
  "TABLE",
  "OBJECT",
  "UNDER",
  "FINAL",
  "INSTANTIABLE",
  "NOT",
  "OVERRIDING",
  "MAP",
  "MEMBER",
  "STATIC",
  "CONSTRUCTOR",
  "SELF",
  "RESULT",
  "PIPELINED",
  "PIPE",
  "DETERMINISTIC",
  "PARALLEL_ENABLE",
  "RESULT_CACHE",
  "AUTHID",
  "CURRENT_USER",
  "DEFINER",
  "ACCESSIBLE",
  "WRAPPED",
  "EDITIONABLE",
  "NONEDITIONABLE",
  "SHARING",
  "METADATA",
  "NONE",
  "DATA",
  "EXTENDED",
  "FORCE",
  "NOFORCE",
  "EDITIONING",
  "READ",
  "WRITE",
  "ONLY",
  "CHECK",
  "OPTION",
  "CASCADED",
  "LOCAL",
  "GLOBAL",
  "TEMPORARY",
  "TEMP",
  "UNLOGGED",
  "IF",
  "EXISTS",
  "REPLACE",
  "ALTER",
  "CREATE",
  "DROP",
  "TRUNCATE",
  "COMMENT",
  "ANALYZE",
  "VACUUM",
  "EXPLAIN",
  "PREPARE",
  "DEALLOCATE",
  "LISTEN",
  "NOTIFY",
  "COPY",
  "DO",
  "SHOW",
  "RESET",
  "DISCARD",
  "LOCK",
  "UNLOCK",
  "SAVEPOINT",
  "RELEASE",
  "COMMIT",
  "ROLLBACK",
  "START",
  "TRANSACTION",
  "WORK",
  "ISOLATION",
  "LEVEL",
  "READ",
  "WRITE",
  "COMMITTED",
  "UNCOMMITTED",
  "REPEATABLE",
  "SERIALIZABLE",
  "SNAPSHOT",
  "NOCOUNT",
  "XACT_ABORT",
  "ANSI_NULLS",
  "QUOTED_IDENTIFIER",
  "IMPLICIT_TRANSACTIONS",
  "IDENTITY_INSERT",
  "STATISTICS",
  "IO",
  "TIME",
  "PARSEONLY",
  "NOEXEC",
  "FMTONLY",
  "CONCAT_NULL_YIELDS_NULL",
  "CURSOR_CLOSE_ON_COMMIT",
  "DATEFIRST",
  "DATEFORMAT",
  "DEADLOCK_PRIORITY",
  "LOCK_TIMEOUT",
  "LANGUAGE",
  "CONTEXT_INFO",
  "TEXTSIZE",
  "ROWCOUNT",
  "ARITHABORT",
  "ARITHIGNORE",
  "NUMERIC_ROUNDABORT",
  "OFF",
  "ON",
]);

const BUILTIN_ROUTINES = new Set([
  "NVL",
  "NVL2",
  "NULLIF",
  "COALESCE",
  "DECODE",
  "GREATEST",
  "LEAST",
  "CAST",
  "CONVERT",
  "TRY_CAST",
  "TRY_CONVERT",
  "PARSE",
  "TRY_PARSE",
  "COUNT",
  "SUM",
  "AVG",
  "MIN",
  "MAX",
  "STDDEV",
  "VARIANCE",
  "LISTAGG",
  "STRING_AGG",
  "ARRAY_AGG",
  "XMLAGG",
  "JSON_AGG",
  "JSONB_AGG",
  "ROW_NUMBER",
  "RANK",
  "DENSE_RANK",
  "NTILE",
  "LAG",
  "LEAD",
  "FIRST_VALUE",
  "LAST_VALUE",
  "PERCENT_RANK",
  "CUME_DIST",
  "OVER",
  "SUBSTR",
  "SUBSTRING",
  "INSTR",
  "CHARINDEX",
  "PATINDEX",
  "LENGTH",
  "LEN",
  "DATALENGTH",
  "TRIM",
  "LTRIM",
  "RTRIM",
  "UPPER",
  "LOWER",
  "INITCAP",
  "REPLACE",
  "TRANSLATE",
  "LPAD",
  "RPAD",
  "CONCAT",
  "CONCAT_WS",
  "LEFT",
  "RIGHT",
  "REVERSE",
  "REPLICATE",
  "SPACE",
  "ASCII",
  "CHR",
  "CHAR",
  "TO_CHAR",
  "TO_DATE",
  "TO_TIMESTAMP",
  "TO_NUMBER",
  "TO_CLOB",
  "TO_BLOB",
  "TO_NCLOB",
  "TRUNC",
  "ROUND",
  "CEIL",
  "CEILING",
  "FLOOR",
  "ABS",
  "SIGN",
  "MOD",
  "POWER",
  "SQRT",
  "EXP",
  "LN",
  "LOG",
  "SIN",
  "COS",
  "TAN",
  "EXTRACT",
  "DATEADD",
  "DATEDIFF",
  "DATEPART",
  "DATENAME",
  "DATEFROMPARTS",
  "EOMONTH",
  "SYSDATE",
  "SYSTIMESTAMP",
  "GETDATE",
  "GETUTCDATE",
  "CURRENT_TIMESTAMP",
  "NOW",
  "CLOCK_TIMESTAMP",
  "STATEMENT_TIMESTAMP",
  "TRANSACTION_TIMESTAMP",
  "AGE",
  "DATE_TRUNC",
  "DATE_PART",
  "ISNULL",
  "IFNULL",
  "NULLIF",
  "IIF",
  "CHOOSE",
  "NEWID",
  "NEWSEQUENTIALID",
  "SCOPE_IDENTITY",
  "IDENT_CURRENT",
  "OBJECT_ID",
  "OBJECT_NAME",
  "SCHEMA_NAME",
  "DB_NAME",
  "COL_LENGTH",
  "COL_NAME",
  "ISNUMERIC",
  "ISDATE",
  "JSON_VALUE",
  "JSON_QUERY",
  "JSON_MODIFY",
  "OPENJSON",
  "STRING_SPLIT",
  "STRING_ESCAPE",
  "QUOTENAME",
  "FORMAT",
  "TRY_CAST",
  "HASHBYTES",
  "CHECKSUM",
  "BINARY_CHECKSUM",
  "ROWCOUNT_BIG",
  "ERROR_NUMBER",
  "ERROR_MESSAGE",
  "ERROR_SEVERITY",
  "ERROR_STATE",
  "ERROR_LINE",
  "ERROR_PROCEDURE",
  "RAISERROR",
  "THROW",
  "PRINT",
  "NEXTVAL",
  "CURRVAL",
  "SETVAL",
  "NEXT",
  "LASTVAL",
  "CURRVAL",
  "GENERATE_SERIES",
  "UNNEST",
  "ARRAY_LENGTH",
  "CARDINALITY",
  "UNNEST",
  "REGEXP_REPLACE",
  "REGEXP_SUBSTR",
  "REGEXP_INSTR",
  "REGEXP_COUNT",
  "REGEXP_LIKE",
  "REGEXP_MATCHES",
  "POSITION",
  "OVERLAY",
  "BIT_LENGTH",
  "OCTET_LENGTH",
  "CHAR_LENGTH",
  "CHARACTER_LENGTH",
  "ENCODE",
  "DECODE",
  "MD5",
  "SHA256",
  "PG_SLEEP",
  "PG_ADVISORY_LOCK",
  "CURRENT_SETTING",
  "SET_CONFIG",
  "FORMAT",
  "QUOTE_IDENT",
  "QUOTE_LITERAL",
  "QUOTE_NULLABLE",
  "TO_JSON",
  "TO_JSONB",
  "JSON_BUILD_OBJECT",
  "JSON_BUILD_ARRAY",
  "JSONB_BUILD_OBJECT",
  "JSONB_BUILD_ARRAY",
  "JSONB_SET",
  "JSONB_INSERT",
  "JSONB_EXTRACT_PATH",
  "ROW_TO_JSON",
  "ARRAY_TO_JSON",
  "JSON_OBJECT",
  "JSON_ARRAY",
  "EXISTS",
  "ANY",
  "SOME",
  "ALL",
  "IN",
  "BETWEEN",
  "LIKE",
  "ILIKE",
  "SIMILAR",
  "VALUES",
  "TABLE",
  "LATERAL",
  "XMLTABLE",
  "JSON_TABLE",
  "OPENXML",
  "CURSOR",
  "REF",
  "TREAT",
  "VALUE",
  "DEREF",
  "MAKE_REF",
  "SYS_CONTEXT",
  "USERENV",
  "UID",
  "USER",
  "SYS_GUID",
  "HEXTORAW",
  "RAWTOHEX",
  "DUMP",
  "VSIZE",
  "EMPTY_BLOB",
  "EMPTY_CLOB",
  "BFILENAME",
  "XMLTYPE",
  "EXTRACTVALUE",
  "XMLQUERY",
  "XMLCAST",
  "XMLELEMENT",
  "XMLFOREST",
  "XMLAGG",
  "XMLROOT",
  "XMLPARSE",
  "XMLSERIALIZE",
  "UPDATEXML",
  "INSERTCHILDXML",
  "DELETEXML",
  "APPENDCHILDXML",
  "DBMS_OUTPUT",
  "RAISE_APPLICATION_ERROR",
  "SQLCODE",
  "SQLERRM",
  "UTL_FILE",
]);

const DIALECT_DEFAULT_SCHEMA: Record<SqlDialect, string | undefined> = {
  tsql: "dbo",
  postgres: "public",
  oracle: undefined,
  generic: undefined,
};

function isNameToken(token: Token | undefined): token is Token {
  return token !== undefined && (token.type === "word" || token.type === "identifier");
}

function stripName(value: string): string {
  return value.replace(/^["\[]/, "").replace(/["\]]$/, "");
}

function normalizePart(value: string): string {
  return stripName(value).toLowerCase();
}

function isTemporaryName(name: string): boolean {
  return name.startsWith("#") || name.startsWith("@") || name.startsWith("$");
}

function isExcludedName(name: string, ctes: Set<string>): boolean {
  const upper = name.toUpperCase();
  if (EXCLUDED_NAMES.has(upper) || BUILTIN_ROUTINES.has(upper)) {
    return true;
  }
  if (isTemporaryName(name)) {
    return true;
  }
  if (ctes.has(name.toLowerCase())) {
    return true;
  }
  return false;
}

function skipBalancedParens(tokens: Token[], start: number): number {
  if (tokens[start]?.type !== "lparen") {
    return start;
  }
  let depth = 0;
  let index = start;
  while (index < tokens.length) {
    const token = tokens[index];
    if (token?.type === "lparen") depth += 1;
    if (token?.type === "rparen") {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
    index += 1;
  }
  return tokens.length;
}

function readQualifiedName(
  tokens: Token[],
  start: number,
  dialect: SqlDialect,
  defaultSchema: string | undefined,
): { name: QualifiedName; next: number } | undefined {
  const first = tokens[start];
  if (!isNameToken(first)) {
    return undefined;
  }

  const parts = [normalizePart(first.value)];
  let index = start + 1;
  while (tokens[index]?.type === "dot" && isNameToken(tokens[index + 1])) {
    parts.push(normalizePart(tokens[index + 1]!.value));
    index += 2;
  }

  const objectName = parts[parts.length - 1] ?? "";
  if (!objectName) {
    return undefined;
  }

  let schema: string | undefined;
  if (parts.length >= 2) {
    schema = parts[parts.length - 2];
  } else {
    schema = defaultSchema ?? DIALECT_DEFAULT_SCHEMA[dialect];
  }

  const id = schema ? `${schema}.${objectName}` : objectName;
  const qualified: QualifiedName = {
    id,
    name: objectName,
    parts,
    line: first.line,
  };
  if (schema) {
    qualified.schema = schema;
  }
  return { name: qualified, next: index };
}

function skipAlias(tokens: Token[], start: number): number {
  let index = start;
  if (tokens[index]?.upper === "AS" && isNameToken(tokens[index + 1])) {
    return index + 2;
  }
  const next = tokens[index];
  if (
    isNameToken(next) &&
    !FROM_LIST_TERMINATORS.has(next.upper) &&
    next.upper !== "AS" &&
    tokens[index + 1]?.type !== "dot" &&
    tokens[index + 1]?.type !== "lparen"
  ) {
    return index + 1;
  }
  return index;
}

function skipTableHints(tokens: Token[], start: number): number {
  let index = start;
  // T-SQL: WITH (NOLOCK, INDEX(...))
  if (tokens[index]?.upper === "WITH" && tokens[index + 1]?.type === "lparen") {
    index = skipBalancedParens(tokens, index + 1);
  }
  // Oracle / Postgres: PARTITION (...), TABLESAMPLE
  if (
    (tokens[index]?.upper === "PARTITION" || tokens[index]?.upper === "SUBPARTITION") &&
    tokens[index + 1]?.type === "lparen"
  ) {
    index = skipBalancedParens(tokens, index + 1);
  }
  if (tokens[index]?.upper === "TABLESAMPLE") {
    index += 1;
    if (isNameToken(tokens[index])) index += 1;
    if (tokens[index]?.type === "lparen") {
      index = skipBalancedParens(tokens, index);
    }
  }
  return index;
}

class SqlParser {
  private readonly tokens: Token[];
  private readonly filePath: string;
  private readonly dialect: SqlDialect;
  private readonly defaultSchema: string | undefined;
  private readonly symbols: SqlSymbol[] = [];
  private readonly dependencies: SqlDependency[] = [];
  private readonly symbolIds = new Set<string>();
  private readonly ctes = new Set<string>();
  private currentScopeId: string;
  private index = 0;
  private beginDepth = 0;
  private objectBeginDepth: number | undefined;

  constructor(
    filePath: string,
    tokens: Token[],
    dialect: SqlDialect,
    defaultSchema: string | undefined,
  ) {
    this.filePath = filePath;
    this.tokens = tokens;
    this.dialect = dialect;
    this.defaultSchema = defaultSchema;
    this.currentScopeId = `file:${filePath}`;
  }

  parse(): SqlParseResult {
    while (this.index < this.tokens.length) {
      const token = this.tokens[this.index];
      if (!token) break;

      if (token.upper === "GO" && token.type === "word") {
        this.resetBatch();
        this.index += 1;
        continue;
      }

      if (token.type === "other" && token.value === "/") {
        this.resetBatch();
        this.index += 1;
        continue;
      }

      if (token.type === "semicolon") {
        this.ctes.clear();
        this.index += 1;
        continue;
      }

      if (token.upper === "BEGIN" && token.type === "word") {
        const next = this.tokens[this.index + 1]?.upper;
        if (next !== "TRANSACTION" && next !== "TRAN" && next !== "WORK") {
          this.beginDepth += 1;
        }
        this.index += 1;
        continue;
      }

      if (token.upper === "END" && token.type === "word") {
        this.handleEnd();
        continue;
      }

      if (token.upper === "WITH" && token.type === "word") {
        this.parseWithClause();
        continue;
      }

      if (token.type === "comma" && this.ctes.size > 0) {
        if (this.tryParseAdditionalCte()) {
          continue;
        }
      }

      if (token.upper === "CREATE" && token.type === "word") {
        this.parseCreate();
        continue;
      }

      if (token.upper === "FROM" && token.type === "word") {
        this.parseFromList("reads");
        continue;
      }

      if (token.upper === "JOIN" && token.type === "word") {
        this.parseJoinTarget();
        continue;
      }

      if (token.upper === "APPLY" && token.type === "word") {
        this.parseJoinTarget();
        continue;
      }

      if (token.upper === "USING" && token.type === "word") {
        this.parseUsing();
        continue;
      }

      if (token.upper === "REFERENCES" && token.type === "word") {
        this.index += 1;
        this.consumeRelationTarget("reads");
        continue;
      }

      if (token.upper === "INSERT" && token.type === "word") {
        this.parseInsert();
        continue;
      }

      if (token.upper === "UPDATE" && token.type === "word") {
        this.parseUpdate();
        continue;
      }

      if (token.upper === "DELETE" && token.type === "word") {
        this.parseDelete();
        continue;
      }

      if (token.upper === "MERGE" && token.type === "word") {
        this.parseMerge();
        continue;
      }

      if (token.upper === "TRUNCATE" && token.type === "word") {
        this.parseTruncate();
        continue;
      }

      if ((token.upper === "EXEC" || token.upper === "EXECUTE") && token.type === "word") {
        this.parseExecute();
        continue;
      }

      if ((token.upper === "CALL" || token.upper === "PERFORM") && token.type === "word") {
        this.parseCallLike();
        continue;
      }

      if (
        (token.upper === "PROCEDURE" || token.upper === "FUNCTION") &&
        token.type === "word" &&
        this.inPackageScope()
      ) {
        this.parsePackageMember(token.upper === "FUNCTION" ? "function" : "procedure");
        continue;
      }

      if (this.tryParseBareCall()) {
        continue;
      }

      this.index += 1;
    }

    return {
      filePath: this.filePath,
      dialect: this.dialect,
      symbols: this.symbols,
      dependencies: this.dedupeDependencies(),
    };
  }

  private current(): Token | undefined {
    return this.tokens[this.index];
  }

  private resetBatch(): void {
    this.currentScopeId = `file:${this.filePath}`;
    this.ctes.clear();
    this.beginDepth = 0;
    this.objectBeginDepth = undefined;
  }

  private handleEnd(): void {
    this.index += 1;
    // END IF / END LOOP / END CASE / END WHILE do not close a BEGIN block.
    const closer = this.current()?.upper;
    if (closer === "IF" || closer === "LOOP" || closer === "CASE" || closer === "WHILE" || closer === "FOR") {
      this.index += 1;
      return;
    }
    if (this.beginDepth > 0) {
      this.beginDepth -= 1;
    }
    if (
      this.objectBeginDepth !== undefined &&
      this.beginDepth < this.objectBeginDepth
    ) {
      this.currentScopeId = `file:${this.filePath}`;
      this.objectBeginDepth = undefined;
    }
  }

  private inPackageScope(): boolean {
    const symbol = this.symbols.find((item) => item.id === this.currentScopeId || `${item.id}.body` === this.currentScopeId);
    if (symbol?.kind === "package" || symbol?.kind === "package_body") {
      return true;
    }
    // Nested member scope still belongs to a package body in the same file.
    return this.symbols.some(
      (item) =>
        (item.kind === "package" || item.kind === "package_body") &&
        (this.currentScopeId === item.id || this.currentScopeId.startsWith(`${item.id}.`)),
    );
  }

  private parseWithClause(): void {
    const next = this.tokens[this.index + 1];
    // T-SQL table hint: WITH (NOLOCK)
    if (next?.type === "lparen") {
      this.index += 1;
      return;
    }

    const checkpoint = this.index;
    this.index += 1;
    if (this.current()?.upper === "RECURSIVE") {
      this.index += 1;
    }

    if (!this.consumeCteHeader()) {
      this.index = checkpoint + 1;
    }
  }

  private tryParseAdditionalCte(): boolean {
    const checkpoint = this.index;
    this.index += 1;
    if (this.consumeCteHeader()) {
      return true;
    }
    this.index = checkpoint;
    return false;
  }

  private consumeCteHeader(): boolean {
    const nameToken = this.current();
    if (!isNameToken(nameToken)) {
      return false;
    }
    const cteName = normalizePart(nameToken.value);
    let cursor = this.index + 1;
    if (this.tokens[cursor]?.type === "lparen") {
      cursor = skipBalancedParens(this.tokens, cursor);
    }
    if (this.tokens[cursor]?.upper !== "AS") {
      return false;
    }
    cursor += 1;
    // Optional MATERIALIZED / NOT MATERIALIZED (PostgreSQL).
    if (this.tokens[cursor]?.upper === "NOT" && this.tokens[cursor + 1]?.upper === "MATERIALIZED") {
      cursor += 2;
    } else if (this.tokens[cursor]?.upper === "MATERIALIZED") {
      cursor += 1;
    }
    if (this.tokens[cursor]?.type !== "lparen") {
      return false;
    }
    this.ctes.add(cteName);
    this.index = cursor;
    return true;
  }

  private parseCreate(): void {
    const createLine = this.current()?.line ?? 1;
    this.index += 1;

    let materialized = false;
    let packageBody = false;

    while (this.current() && CREATE_MODIFIERS.has(this.current()!.upper)) {
      if (this.current()!.upper === "MATERIALIZED") {
        materialized = true;
      }
      this.index += 1;
    }

    const typeToken = this.current();
    if (!typeToken || typeToken.type !== "word") {
      return;
    }

    let kind = OBJECT_KIND_BY_KEYWORD[typeToken.upper];
    if (materialized && typeToken.upper === "VIEW") {
      kind = "materialized_view";
    }

    if (typeToken.upper === "PACKAGE") {
      this.index += 1;
      if (this.current()?.upper === "BODY") {
        packageBody = true;
        kind = "package_body";
        this.index += 1;
      }
    } else if (typeToken.upper === "TYPE") {
      this.index += 1;
      if (this.current()?.upper === "BODY") {
        this.index += 1;
      }
    } else if (kind) {
      this.index += 1;
    } else {
      return;
    }

    if (!kind) {
      return;
    }

    if (this.current()?.upper === "IF" && this.tokens[this.index + 1]?.upper === "NOT" && this.tokens[this.index + 2]?.upper === "EXISTS") {
      this.index += 3;
    }

    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }
    this.index = qualified.next;

    const symbolId = packageBody ? `${qualified.name.id}.body` : qualified.name.id;
    this.addSymbol({
      id: symbolId,
      name: qualified.name.name,
      kind,
      line: createLine,
      dialect: this.dialect,
      ...(qualified.name.schema ? { schema: qualified.name.schema } : {}),
    });

    this.currentScopeId = symbolId;
    this.objectBeginDepth = this.beginDepth + 1;
    this.ctes.clear();

    if (packageBody) {
      this.addDependency(symbolId, qualified.name.id, "implements", createLine);
    }

    if (kind === "trigger") {
      this.parseTriggerHeader(symbolId);
    }
  }

  private parseTriggerHeader(triggerId: string): void {
    const start = this.index;
    const limit = Math.min(this.tokens.length, start + 80);
    while (this.index < limit) {
      const token = this.current();
      if (!token) break;
      if (token.upper === "AS" || token.upper === "BEGIN" || token.upper === "DECLARE" || token.upper === "FOR") {
        if (token.upper === "FOR" && this.tokens[this.index + 1]?.upper === "EACH") {
          this.index += 1;
          continue;
        }
        if (token.upper === "FOR") {
          this.index += 1;
          continue;
        }
        break;
      }
      if (token.upper === "ON") {
        this.index += 1;
        const table = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
        if (table && !isExcludedName(table.name.name, this.ctes) && !isTemporaryName(table.name.name)) {
          this.addDependency(triggerId, table.name.id, "triggers_on", table.name.line);
          this.index = table.next;
        }
        continue;
      }
      if (
        (token.upper === "EXECUTE" || token.upper === "EXEC") &&
        (this.tokens[this.index + 1]?.upper === "FUNCTION" || this.tokens[this.index + 1]?.upper === "PROCEDURE")
      ) {
        this.index += 2;
        this.consumeCallTarget();
        continue;
      }
      this.index += 1;
    }
  }

  private parsePackageMember(kind: "procedure" | "function"): void {
    const line = this.current()?.line ?? 1;
    this.index += 1;
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }
    this.index = qualified.next;

    const packageId = this.packageScopeId();
    const memberId = packageId ? `${packageId.replace(/\.body$/, "")}.${qualified.name.name}` : qualified.name.id;
    this.addSymbol({
      id: memberId,
      name: qualified.name.name,
      kind,
      line,
      dialect: this.dialect,
      ...(qualified.name.schema ? { schema: qualified.name.schema } : {}),
    });
    this.currentScopeId = memberId;
    this.objectBeginDepth = this.beginDepth + 1;
  }

  private packageScopeId(): string | undefined {
    for (let i = this.symbols.length - 1; i >= 0; i -= 1) {
      const symbol = this.symbols[i];
      if (symbol && (symbol.kind === "package" || symbol.kind === "package_body")) {
        return symbol.id;
      }
    }
    return undefined;
  }

  private parseFromList(kind: SqlEdgeKind): void {
    this.index += 1;
    this.parseRelationTarget(kind);
    while (this.current()?.type === "comma") {
      this.index += 1;
      this.parseRelationTarget(kind);
    }
  }

  private parseJoinTarget(): void {
    this.index += 1;
    this.parseRelationTarget("reads");
  }

  private parseUsing(): void {
    this.index += 1;
    // JOIN ... USING (col) is not a table.
    if (this.current()?.type === "lparen") {
      return;
    }
    this.parseRelationTarget("reads");
  }

  private parseRelationTarget(kind: SqlEdgeKind): void {
    while (this.current() && JOIN_PREFIXES.has(this.current()!.upper)) {
      this.index += 1;
    }

    if (this.current()?.upper === "LATERAL") {
      this.index += 1;
    }

    if (this.current()?.type === "lparen") {
      this.index = skipBalancedParens(this.tokens, this.index);
      this.index = skipAlias(this.tokens, this.index);
      return;
    }

    const token = this.current();
    if (!token) return;

    if (token.upper === "TABLE" && this.tokens[this.index + 1]?.type === "lparen") {
      this.index += 1;
      this.index = skipBalancedParens(this.tokens, this.index);
      this.index = skipAlias(this.tokens, this.index);
      return;
    }

    if (isExcludedName(token.value, this.ctes) && this.tokens[this.index + 1]?.type === "lparen") {
      this.index += 1;
      this.index = skipBalancedParens(this.tokens, this.index);
      this.index = skipAlias(this.tokens, this.index);
      return;
    }

    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }

    const followedByCall = this.tokens[qualified.next]?.type === "lparen";
    if (!isExcludedName(qualified.name.name, this.ctes) && !isTemporaryName(qualified.name.name)) {
      if (followedByCall) {
        this.addDependency(this.currentScopeId, qualified.name.id, "calls", qualified.name.line);
      } else {
        this.addDependency(this.currentScopeId, qualified.name.id, kind, qualified.name.line);
      }
    }

    this.index = qualified.next;
    if (this.current()?.type === "lparen") {
      this.index = skipBalancedParens(this.tokens, this.index);
    }
    this.index = skipTableHints(this.tokens, this.index);
    this.index = skipAlias(this.tokens, this.index);
  }

  private consumeRelationTarget(kind: SqlEdgeKind): void {
    this.parseRelationTarget(kind);
  }

  private parseInsert(): void {
    this.index += 1;
    if (this.current()?.upper === "INTO") {
      this.index += 1;
    }
    this.consumeWriteTarget();
  }

  private parseUpdate(): void {
    this.index += 1;
    // UPDATE STATISTICS is not a table write of interest.
    if (this.current()?.upper === "STATISTICS") {
      this.index += 1;
      return;
    }
    this.consumeWriteTarget();
  }

  private parseDelete(): void {
    this.index += 1;
    if (this.current()?.upper === "FROM") {
      this.index += 1;
    }
    this.consumeWriteTarget();
  }

  private parseMerge(): void {
    this.index += 1;
    if (this.current()?.upper === "INTO") {
      this.index += 1;
    }
    this.consumeWriteTarget();
  }

  private parseTruncate(): void {
    this.index += 1;
    if (this.current()?.upper === "TABLE") {
      this.index += 1;
    }
    this.consumeWriteTarget();
  }

  private consumeWriteTarget(): void {
    if (this.current()?.upper === "ONLY") {
      this.index += 1;
    }
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }
    if (!isExcludedName(qualified.name.name, this.ctes) && !isTemporaryName(qualified.name.name)) {
      this.addDependency(this.currentScopeId, qualified.name.id, "writes", qualified.name.line);
    }
    this.index = qualified.next;
    this.index = skipTableHints(this.tokens, this.index);
    this.index = skipAlias(this.tokens, this.index);
  }

  private parseExecute(): void {
    const keyword = this.current();
    this.index += 1;
    if (keyword?.upper === "EXECUTE" && this.current()?.upper === "IMMEDIATE") {
      this.index += 1;
      return;
    }
    if (this.current()?.upper === "AS") {
      // EXECUTE AS USER / LOGIN
      return;
    }
    if (this.current()?.upper === "FUNCTION" || this.current()?.upper === "PROCEDURE") {
      this.index += 1;
    }
    // T-SQL: EXEC @rc = dbo.proc
    if (this.current()?.type === "word" && this.current()!.value.startsWith("@") && this.tokens[this.index + 1]?.type === "other" && this.tokens[this.index + 1]?.value === "=") {
      this.index += 2;
    }
    this.consumeCallTarget();
  }

  private parseCallLike(): void {
    this.index += 1;
    if (this.current()?.type === "other" && /^\d/.test(this.current()!.value)) {
      return;
    }
    this.consumeCallTarget();
  }

  private consumeCallTarget(): void {
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }
    if (!isExcludedName(qualified.name.name, this.ctes) && !BUILTIN_ROUTINES.has(qualified.name.name.toUpperCase())) {
      this.addDependency(this.currentScopeId, qualified.name.id, "calls", qualified.name.line);
    }
    this.index = qualified.next;
  }

  private tryParseBareCall(): boolean {
    const token = this.current();
    if (!isNameToken(token) || token.type !== "word") {
      return false;
    }
    if (STATEMENT_STARTERS.has(token.upper) || EXCLUDED_NAMES.has(token.upper) || BUILTIN_ROUTINES.has(token.upper)) {
      return false;
    }

    const previous = this.tokens[this.index - 1];
    const atStatementBoundary =
      previous === undefined ||
      previous.type === "semicolon" ||
      previous.upper === "BEGIN" ||
      previous.upper === "THEN" ||
      previous.upper === "ELSE" ||
      previous.upper === "LOOP" ||
      previous.upper === "GO" ||
      previous.upper === "IS" ||
      previous.upper === "AS";

    if (!atStatementBoundary) {
      return false;
    }

    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return false;
    }

    const after = this.tokens[qualified.next];
    const looksLikeCall =
      after === undefined ||
      after.type === "semicolon" ||
      after.type === "lparen" ||
      after.upper === "END" ||
      after.upper === "ELSE" ||
      after.upper === "EXCEPTION";

    if (!looksLikeCall) {
      return false;
    }

    if (qualified.name.parts.length === 1 && after?.type !== "lparen" && after?.type !== "semicolon") {
      return false;
    }

    if (!isExcludedName(qualified.name.name, this.ctes)) {
      this.addDependency(this.currentScopeId, qualified.name.id, "calls", qualified.name.line);
    }
    this.index = qualified.next;
    if (this.current()?.type === "lparen") {
      this.index = skipBalancedParens(this.tokens, this.index);
    }
    return true;
  }

  private addSymbol(symbol: SqlSymbol): void {
    const key = `${symbol.id}|${symbol.kind}`;
    if (this.symbolIds.has(key)) {
      return;
    }
    this.symbolIds.add(key);
    this.symbols.push(symbol);
  }

  private addDependency(sourceId: string, targetId: string, kind: SqlEdgeKind, line: number): void {
    if (!sourceId || !targetId || sourceId === targetId) {
      return;
    }
    this.dependencies.push({ sourceId, targetId, kind, line });
  }

  private dedupeDependencies(): SqlDependency[] {
    const seen = new Set<string>();
    const result: SqlDependency[] = [];
    for (const dependency of this.dependencies) {
      const key = `${dependency.sourceId}|${dependency.kind}|${dependency.targetId}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      result.push(dependency);
    }
    return result;
  }
}

export function parseSqlFile(
  filePath: string,
  content: string,
  options: SqlPluginOptions = {},
): SqlParseResult {
  const fallback = options.defaultDialect ?? "generic";
  const dialect = detectDialect(filePath, content, fallback);
  const tokens = tokenizeSql(content);
  const parser = new SqlParser(filePath, tokens, dialect, options.defaultSchema);
  return parser.parse();
}
