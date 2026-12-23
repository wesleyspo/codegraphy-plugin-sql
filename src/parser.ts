import { estimateSqlMappingConfidence } from "./confidence.js";
import { detectDialectDetailed } from "./dialect.js";
import { tokenizeSqlDetailed, type Token } from "./tokenizer.js";
import type {
  SqlDependency,
  SqlDialect,
  SqlDynamicSqlKind,
  SqlDynamicSqlSite,
  SqlEdgeKind,
  SqlObjectKind,
  SqlParseResult,
  SqlPluginOptions,
  SqlSymbol,
  SqlSyntaxAnomaly,
} from "./types.js";

interface QualifiedName {
  id: string;
  name: string;
  schema?: string;
  database?: string;
  dblink?: string;
  parts: string[];
  line: number;
  column: number;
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
  "BITMAP",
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
  SYNONYM: "synonym",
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
  "EXIT",
  "CONTINUE",
  "GOTO",
  "NULL",
  "PIPE",
]);

const CONTROL_STATEMENTS = new Set([
  "EXIT",
  "CONTINUE",
  "RETURN",
  "RAISE",
  "NULL",
  "COMMIT",
  "ROLLBACK",
  "GOTO",
  "SAVEPOINT",
  "PIPE",
  "CLOSE",
  "FETCH",
]);

const COLLECTION_METHODS = new Set([
  "EXTEND",
  "TRIM",
  "DELETE",
  "COUNT",
  "FIRST",
  "LAST",
  "NEXT",
  "PRIOR",
  "EXISTS",
  "LIMIT",
  "UNION_IN_SITU",
]);

const USING_NON_RELATION = new Set([
  "ENFORCED",
  "INDEX",
  "CHECK",
  "CONSTRAINTS",
  "NO",
  "NCHAR_CS",
]);

const TYPE_MEMBER_PREFIXES = new Set([
  "MEMBER",
  "STATIC",
  "CONSTRUCTOR",
  "MAP",
  "ORDER",
  "OVERRIDING",
  "FINAL",
  "INSTANTIABLE",
  "NOT",
]);

const PARAM_MODES = new Set(["IN", "OUT", "INOUT", "NOCOPY"]);

const CASE_END_FOLLOWERS = new Set([
  "CONNECT",
  "START",
  "WHERE",
  "GROUP",
  "ORDER",
  "HAVING",
  "UNION",
  "INTERSECT",
  "MINUS",
  "FROM",
  "INTO",
  "AS",
  "AND",
  "OR",
  "ON",
  "USING",
  "FETCH",
  "OFFSET",
  "LIMIT",
  "WHEN",
  "THEN",
  "ELSE",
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
  "EXIT",
  "CONTINUE",
  "GOTO",
  "RAISE",
  "ENFORCED",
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
  if (EXCLUDED_NAMES.has(upper) || BUILTIN_ROUTINES.has(upper) || CONTROL_STATEMENTS.has(upper)) {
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

  let dblink: string | undefined;
  if (tokens[index]?.type === "at") {
    const linkToken = tokens[index + 1];
    if (isNameToken(linkToken)) {
      dblink = normalizePart(linkToken.value);
      index += 2;
      while (tokens[index]?.type === "dot" && isNameToken(tokens[index + 1])) {
        dblink += `.${normalizePart(tokens[index + 1]!.value)}`;
        index += 2;
      }
    }
  } else if (tokens[index]?.type === "word" && tokens[index]!.value.startsWith("@") && tokens[index]!.value.length > 1) {
    dblink = normalizePart(tokens[index]!.value.slice(1));
    index += 1;
  }

  const objectName = parts[parts.length - 1] ?? "";
  if (!objectName) {
    return undefined;
  }

  let schema: string | undefined;
  let database: string | undefined;
  if (parts.length >= 3) {
    schema = parts[parts.length - 2];
    database = parts[parts.length - 3];
  } else if (parts.length === 2) {
    schema = parts[0];
  } else {
    schema = defaultSchema ?? DIALECT_DEFAULT_SCHEMA[dialect];
  }

  const id = schema ? `${schema}.${objectName}` : objectName;
  const qualified: QualifiedName = {
    id,
    name: objectName,
    parts,
    line: first.line,
    column: first.column,
  };
  if (schema) {
    qualified.schema = schema;
  }
  if (database) {
    qualified.database = database;
  }
  if (dblink) {
    qualified.dblink = dblink;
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
    tokens[index + 1]?.type !== "lparen" &&
    tokens[index + 1]?.type !== "at"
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

function extractParameterSignature(tokens: Token[], start: number): { signature: string; names: string[]; next: number } {
  const names: string[] = [];
  if (tokens[start]?.type !== "lparen") {
    return { signature: "", names, next: start };
  }
  const types: string[] = [];
  let index = start + 1;
  let depth = 1;
  let current: Token[] = [];

  const flush = (): void => {
    if (current.length === 0) {
      return;
    }
    let cursor = 0;
    while (PARAM_MODES.has(current[cursor]?.upper ?? "")) {
      cursor += 1;
    }
    const nameToken = current[cursor];
    if (isNameToken(nameToken) && nameToken.type === "word" && nameToken.value.startsWith("@")) {
      names.push(normalizePart(nameToken.value.slice(1)));
      cursor += 1;
    } else if (isNameToken(nameToken)) {
      names.push(normalizePart(nameToken.value));
      cursor += 1;
    }
    while (PARAM_MODES.has(current[cursor]?.upper ?? "")) {
      cursor += 1;
    }
    const typeParts: string[] = [];
    while (cursor < current.length) {
      const token = current[cursor];
      if (!token || token.upper === "DEFAULT" || token.value === ":=" || token.value === "=") {
        break;
      }
      if (token.type !== "comma") {
        typeParts.push(normalizePart(token.value) || token.value.toLowerCase());
      }
      cursor += 1;
    }
    types.push(typeParts.join(" ").replace(/\s+/g, " ").trim() || "unknown");
    current = [];
  };

  while (index < tokens.length && depth > 0) {
    const token = tokens[index];
    if (!token) break;
    if (token.type === "lparen") {
      depth += 1;
      current.push(token);
    } else if (token.type === "rparen") {
      depth -= 1;
      if (depth === 0) {
        flush();
        index += 1;
        break;
      }
      current.push(token);
    } else if (token.type === "comma" && depth === 1) {
      flush();
    } else {
      current.push(token);
    }
    index += 1;
  }

  return { signature: types.join(","), names, next: index };
}

function looksLikeStaticCursorQuery(token: Token | undefined): boolean {
  if (!token) return false;
  return token.upper === "SELECT" || token.upper === "WITH" || token.type === "lparen";
}

class SqlParser {
  private readonly tokens: Token[];
  private readonly filePath: string;
  private readonly dialect: SqlDialect;
  private readonly dialectConfidence: number;
  private readonly defaultSchema: string | undefined;
  private readonly options: SqlPluginOptions;
  private readonly symbols: SqlSymbol[] = [];
  private readonly symbolsById = new Map<string, SqlSymbol>();
  private readonly dependencies: SqlDependency[] = [];
  private readonly symbolIds = new Set<string>();
  private readonly ctes = new Set<string>();
  private readonly dynamicSql: SqlDynamicSqlSite[] = [];
  private readonly unresolvedReferences: string[] = [];
  private readonly syntaxAnomalies: SqlSyntaxAnomaly[];
  private readonly scopeStack: string[];
  private readonly localNames = new Set<string>();
  private readonly packageNames = new Set<string>();
  private readonly routineSignatures = new Map<string, string>();
  private currentScopeId: string;
  private currentPackageId: string | undefined;
  private currentTypeId: string | undefined;
  private index = 0;
  private beginDepth = 0;
  private caseDepth = 0;
  private parenDepth = 0;
  private statementCount = 0;
  private mappedStatementCount = 0;
  private unmappedDefinitions = 0;
  private lastLine = 1;
  private routineDeclarationOnly = false;
  private standaloneBodyComplete = false;
  private inRoutineDeclaration = false;
  private usingBindMode = false;
  private currentStatementMapped = false;

  constructor(
    filePath: string,
    tokens: Token[],
    dialect: SqlDialect,
    dialectConfidence: number,
    options: SqlPluginOptions,
    anomalies: SqlSyntaxAnomaly[],
  ) {
    this.filePath = filePath;
    this.tokens = tokens;
    this.dialect = dialect;
    this.dialectConfidence = dialectConfidence;
    this.options = options;
    this.defaultSchema = options.defaultSchema;
    this.syntaxAnomalies = [...anomalies];
    this.currentScopeId = `file:${filePath}`;
    this.scopeStack = [this.currentScopeId];
  }

  parse(): SqlParseResult {
    try {
      this.parseInternal();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Parser recovered from an unexpected failure";
      this.syntaxAnomalies.push({ line: this.lastLine, message: `Parser recovered: ${message}` });
    }

    if (this.scopeStack.length > 1) {
      this.syntaxAnomalies.push({
        line: this.lastLine,
        message: "Unclosed block or truncated definition",
      });
    }
    if (this.parenDepth > 0) {
      this.syntaxAnomalies.push({
        line: this.lastLine,
        message: "Unclosed parenthesis",
      });
    }
    this.finishStatement();
    this.closeAllScopes(this.lastLine);
    this.collapseUniqueOverloads();

    const result: SqlParseResult = {
      filePath: this.filePath,
      dialect: this.dialect,
      symbols: this.symbols,
      dependencies: this.dedupeDependencies(),
      dynamicSql: this.dynamicSql,
      unresolvedReferences: [...new Set(this.unresolvedReferences)],
      syntaxAnomalies: this.syntaxAnomalies,
      dialectConfidence: this.dialectConfidence,
      confidence: estimateSqlMappingConfidence(
        {
          dialect: this.dialect,
          symbols: this.symbols,
          dependencies: this.dependencies,
          dynamicSql: this.dynamicSql,
          unresolvedReferences: this.unresolvedReferences,
          syntaxAnomalies: this.syntaxAnomalies,
          dialectConfidence: this.dialectConfidence,
          statementCount: this.statementCount,
          mappedStatementCount: Math.min(this.mappedStatementCount, this.statementCount),
          unmappedDefinitions: this.unmappedDefinitions,
        },
        this.options.confidenceThresholds,
      ),
    };
    return result;
  }

  private parseInternal(): void {
    while (this.index < this.tokens.length) {
      const token = this.tokens[this.index];
      if (!token) break;
      this.lastLine = token.line;
      this.touchOpenRanges(token.line, token.column);

      if (token.upper === "GO" && token.type === "word") {
        this.resetBatch(token.line);
        this.index += 1;
        continue;
      }

      if (token.type === "slash") {
        this.resetBatch(token.line);
        this.index += 1;
        continue;
      }

      if (token.type === "dollar_end") {
        const current = this.symbolsById.get(this.currentScopeId);
        if (current && (current.kind === "procedure" || current.kind === "function") && current.containerId === undefined) {
          this.standaloneBodyComplete = true;
        }
        this.index += 1;
        continue;
      }

      if (token.type === "include") {
        this.parseInclude(token);
        continue;
      }

      if (token.type === "lparen") {
        this.parenDepth += 1;
        this.index += 1;
        continue;
      }

      if (token.type === "rparen") {
        this.parenDepth = Math.max(0, this.parenDepth - 1);
        this.closeTypeSpecMemberIfNeeded(token.line);
        this.index += 1;
        continue;
      }

      if (token.type === "semicolon") {
        this.finishStatement();
        this.ctes.clear();
        this.closeDeclarationRoutine(token.line);
        this.closeLeafScope(token.line);
        this.usingBindMode = false;
        this.index += 1;
        continue;
      }

      if (token.type === "comma" && this.inTypeSpecScope() && this.parenDepth === 1) {
        this.closeTypeSpecMemberIfNeeded(token.line);
        this.index += 1;
        continue;
      }

      if (token.upper === "CASE" && token.type === "word") {
        this.caseDepth += 1;
        this.index += 1;
        continue;
      }

      if (token.upper === "BEGIN" && token.type === "word") {
        const next = this.tokens[this.index + 1]?.upper;
        if (next !== "TRANSACTION" && next !== "TRAN" && next !== "WORK") {
          this.beginDepth += 1;
          this.routineDeclarationOnly = false;
          this.inRoutineDeclaration = false;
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
        this.beginStatement();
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
        this.parseRelationTarget("reads", false);
        continue;
      }

      if (token.upper === "INSERT" && token.type === "word") {
        this.beginStatement();
        this.parseInsert();
        continue;
      }

      if (token.upper === "UPDATE" && token.type === "word") {
        this.beginStatement();
        this.parseUpdate();
        continue;
      }

      if (token.upper === "DELETE" && token.type === "word") {
        this.beginStatement();
        this.parseDelete();
        continue;
      }

      if (token.upper === "MERGE" && token.type === "word") {
        this.beginStatement();
        this.parseMerge();
        continue;
      }

      if (token.upper === "TRUNCATE" && token.type === "word") {
        this.beginStatement();
        this.parseTruncate();
        continue;
      }

      if ((token.upper === "EXEC" || token.upper === "EXECUTE") && token.type === "word") {
        this.beginStatement();
        this.parseExecute();
        continue;
      }

      if ((token.upper === "CALL" || token.upper === "PERFORM") && token.type === "word") {
        this.beginStatement();
        this.parseCallLike();
        continue;
      }

      if (token.upper === "OPEN" && token.type === "word") {
        this.beginStatement();
        this.parseOpen();
        continue;
      }

      if (token.upper === "DBMS_SQL" || token.upper === "SP_EXECUTESQL") {
        this.recordDynamicSql(
          token.upper === "DBMS_SQL" ? "dbms_sql" : "sp_executesql",
          token.line,
          token.upper,
        );
        this.index += 1;
        continue;
      }

      if (this.tryParseNestedRoutine()) {
        continue;
      }

      if (this.tryParseTypeMember()) {
        continue;
      }

      if (
        (token.upper === "PROCEDURE" || token.upper === "FUNCTION") &&
        token.type === "word" &&
        (this.inPackageScope() || this.inTypeScope())
      ) {
        this.parsePackageMember(token.upper === "FUNCTION" ? "function" : "procedure");
        continue;
      }

      if (this.tryCollectDeclaration()) {
        continue;
      }

      if (CONTROL_STATEMENTS.has(token.upper) && token.type === "word") {
        this.index += 1;
        continue;
      }

      if (this.tryParseQualifiedCall()) {
        continue;
      }

      if (this.tryParseBareCall()) {
        continue;
      }

      this.index += 1;
    }

    if (this.beginDepth > 0) {
      this.syntaxAnomalies.push({
        line: this.lastLine,
        message: "Unclosed block or partial parse",
      });
    }
    this.detectUnmappedDefinitions();
  }

  private current(): Token | undefined {
    return this.tokens[this.index];
  }

  private beginStatement(): void {
    this.finishStatement();
    this.statementCount += 1;
    this.currentStatementMapped = false;
  }

  private finishStatement(): void {
    if (this.currentStatementMapped) {
      this.mappedStatementCount += 1;
      this.currentStatementMapped = false;
    }
  }

  private markMapped(): void {
    this.currentStatementMapped = true;
  }

  private touchOpenRanges(line: number, column: number): void {
    for (const scopeId of this.scopeStack) {
      const symbol = this.symbolsById.get(scopeId);
      if (!symbol) continue;
      if (line > symbol.endLine) {
        symbol.endLine = line;
        symbol.endColumn = column;
      } else if (line === symbol.endLine) {
        symbol.endColumn = column;
      }
    }
  }

  private pushScope(scopeId: string): void {
    this.scopeStack.push(scopeId);
    this.currentScopeId = scopeId;
  }

  private popScope(line: number): void {
    if (this.scopeStack.length <= 1) {
      this.currentScopeId = `file:${this.filePath}`;
      return;
    }
    const closed = this.scopeStack.pop();
    if (closed) {
      const symbol = this.symbolsById.get(closed);
      if (symbol) {
        symbol.endLine = Math.max(symbol.endLine, line);
      }
    }
    this.currentScopeId = this.scopeStack[this.scopeStack.length - 1] ?? `file:${this.filePath}`;
    const current = this.symbolsById.get(this.currentScopeId);
    this.currentPackageId =
      current && (current.kind === "package" || current.kind === "package_body")
        ? current.id
        : this.findEnclosingPackage();
    this.currentTypeId =
      current && (current.kind === "type" || current.kind === "type_body")
        ? current.id
        : this.findEnclosingType();
  }

  private findEnclosingType(): string | undefined {
    for (let i = this.scopeStack.length - 1; i >= 0; i -= 1) {
      const symbol = this.symbolsById.get(this.scopeStack[i] ?? "");
      if (symbol && (symbol.kind === "type" || symbol.kind === "type_body")) {
        return symbol.id;
      }
    }
    return undefined;
  }

  private findEnclosingPackage(): string | undefined {
    for (let i = this.scopeStack.length - 1; i >= 0; i -= 1) {
      const symbol = this.symbolsById.get(this.scopeStack[i] ?? "");
      if (symbol && (symbol.kind === "package" || symbol.kind === "package_body")) {
        return symbol.id;
      }
    }
    return undefined;
  }

  private closeLeafScope(line: number): void {
    const current = this.symbolsById.get(this.currentScopeId);
    if (!current) return;
    if (
      current.kind === "table" ||
      current.kind === "view" ||
      current.kind === "materialized_view" ||
      current.kind === "sequence" ||
      current.kind === "synonym" ||
      current.kind === "type" ||
      (current.kind === "trigger" && this.beginDepth === 0)
    ) {
      if (current.kind === "type" && this.parenDepth > 0) {
        return;
      }
      this.popScope(line);
    }
  }

  private closeDeclarationRoutine(line: number): void {
    const current = this.symbolsById.get(this.currentScopeId);
    if (!current) return;
    if ((current.kind === "procedure" || current.kind === "function") && this.beginDepth === 0) {
      if (this.routineDeclarationOnly || this.standaloneBodyComplete) {
        this.popScope(line);
        this.routineDeclarationOnly = false;
        this.standaloneBodyComplete = false;
      }
    }
  }

  private closeTypeSpecMemberIfNeeded(line: number): void {
    const current = this.symbolsById.get(this.currentScopeId);
    if (!current) return;
    if ((current.kind === "procedure" || current.kind === "function") && this.inTypeSpecScope() && this.routineDeclarationOnly) {
      this.popScope(line);
      this.routineDeclarationOnly = false;
    }
  }

  private closeAllScopes(line: number): void {
    while (this.scopeStack.length > 1) {
      this.popScope(line);
    }
  }

  private resetBatch(line: number): void {
    this.finishStatement();
    if (this.parenDepth > 0) {
      this.syntaxAnomalies.push({ line, message: "Unclosed parenthesis" });
    }
    if (this.beginDepth > 0) {
      this.syntaxAnomalies.push({ line, message: "Unclosed block or partial parse" });
    }
    this.closeAllScopes(line);
    this.ctes.clear();
    this.beginDepth = 0;
    this.caseDepth = 0;
    this.parenDepth = 0;
    this.currentPackageId = undefined;
    this.currentTypeId = undefined;
    this.routineDeclarationOnly = false;
    this.standaloneBodyComplete = false;
    this.inRoutineDeclaration = false;
    this.usingBindMode = false;
    this.localNames.clear();
    this.packageNames.clear();
  }

  private handleEnd(): void {
    const endLine = this.current()?.line ?? this.lastLine;
    this.index += 1;
    const closer = this.current()?.upper;
    if (closer === "IF" || closer === "LOOP" || closer === "CASE" || closer === "WHILE" || closer === "FOR") {
      if (closer === "CASE" && this.caseDepth > 0) {
        this.caseDepth -= 1;
      }
      this.index += 1;
      return;
    }
    if (this.caseDepth > 0 || (closer !== undefined && CASE_END_FOLLOWERS.has(closer))) {
      if (this.caseDepth > 0) {
        this.caseDepth -= 1;
      }
      return;
    }
    if (this.beginDepth > 0) {
      this.beginDepth -= 1;
    }
    const current = this.symbolsById.get(this.currentScopeId);
    if (
      closer &&
      isNameToken(this.current()) &&
      current &&
      closer !== current.name.toUpperCase() &&
      closer !== "BODY" &&
      closer !== "GO" &&
      closer !== "LANGUAGE"
    ) {
      const parent = this.symbolsById.get(this.scopeStack[this.scopeStack.length - 2] ?? "");
      const matchesParent = parent !== undefined && closer === parent.name.toUpperCase();
      if (
        !matchesParent &&
        (current.kind === "procedure" ||
          current.kind === "function" ||
          current.kind === "package" ||
          current.kind === "package_body" ||
          current.kind === "type_body")
      ) {
        this.syntaxAnomalies.push({
          line: endLine,
          message: `Mismatched END name ${this.current()?.value ?? closer}`,
        });
      }
    }
    if (
      current &&
      this.beginDepth === 0 &&
      (current.kind === "procedure" ||
        current.kind === "function" ||
        current.kind === "trigger" ||
        current.kind === "package" ||
        current.kind === "package_body" ||
        current.kind === "type_body")
    ) {
      this.popScope(endLine);
      this.routineDeclarationOnly = false;
    }
  }

  private inPackageScope(): boolean {
    return this.currentPackageId !== undefined;
  }

  private inTypeScope(): boolean {
    return this.currentTypeId !== undefined;
  }

  private inTypeSpecScope(): boolean {
    const typeId = this.currentTypeId;
    if (!typeId) return false;
    return this.symbolsById.get(typeId)?.kind === "type";
  }

  private parseWithClause(): void {
    const next = this.tokens[this.index + 1];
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

  private captureSignature(startIndex: number): string | undefined {
    const parts: string[] = [];
    for (let i = startIndex; i < this.tokens.length && parts.length < 24; i += 1) {
      const token = this.tokens[i];
      if (!token) break;
      if (token.upper === "AS" || token.upper === "IS" || token.upper === "BEGIN" || token.type === "semicolon") {
        break;
      }
      parts.push(token.value);
    }
    const signature = parts.join(" ").replace(/\s+/g, " ").trim();
    return signature || undefined;
  }

  private parseCreate(): void {
    const createToken = this.current();
    const createLine = createToken?.line ?? 1;
    const createIndex = this.index;
    if (!this.inPackageScope() && this.scopeStack.length > 1) {
      this.closeAllScopes(createLine);
    } else {
      this.closeLeafScope(createLine);
    }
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
      this.unmappedDefinitions += 1;
      this.syntaxAnomalies.push({ line: createLine, message: "Truncated CREATE statement" });
      return;
    }

    let kind = OBJECT_KIND_BY_KEYWORD[typeToken.upper];
    if (materialized && typeToken.upper === "VIEW") {
      kind = "materialized_view";
    }

    if (typeToken.upper === "INDEX") {
      this.parseCreateIndex(createLine);
      return;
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
        kind = "type_body";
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
      this.unmappedDefinitions += 1;
      this.syntaxAnomalies.push({ line: createLine, message: "Truncated CREATE statement" });
      return;
    }
    this.index = qualified.next;

    const typeBody = kind === "type_body";
    let symbolId = packageBody || typeBody ? `${qualified.name.id}.body` : qualified.name.id;
    if (kind === "procedure" || kind === "function") {
      const params = extractParameterSignature(this.tokens, this.index);
      for (const name of params.names) {
        this.localNames.add(name);
      }
      symbolId = this.allocateRoutineId(qualified.name.id, params.signature, createLine);
    }
    const signature = this.captureSignature(createIndex);
    const symbol: SqlSymbol = {
      id: symbolId,
      name: qualified.name.name,
      kind,
      line: createLine,
      startLine: createLine,
      endLine: createLine,
      dialect: this.dialect,
      qualifiedName: qualified.name.schema ? `${qualified.name.schema}.${qualified.name.name}` : qualified.name.name,
    };
    if (qualified.name.schema) symbol.schema = qualified.name.schema;
    if (qualified.name.database) symbol.database = qualified.name.database;
    if (createToken?.column) symbol.startColumn = createToken.column;
    if (signature) symbol.signature = signature;
    if (createToken?.docComment) symbol.docComment = createToken.docComment;
    this.addSymbol(symbol);
    this.markMapped();

    this.pushScope(symbolId);
    if (kind === "package" || kind === "package_body") {
      this.currentPackageId = symbolId;
    }
    if (kind === "type" || kind === "type_body") {
      this.currentTypeId = symbolId;
    }
    this.ctes.clear();
    this.routineDeclarationOnly = false;
    this.inRoutineDeclaration = kind === "procedure" || kind === "function";

    if (packageBody) {
      this.addDependency(symbolId, qualified.name.id, "implements", createLine);
    }
    if (typeBody) {
      this.addDependency(symbolId, qualified.name.id, "implements", createLine);
    }

    if (kind === "synonym") {
      this.parseSynonymTarget(symbolId);
    }

    if (kind === "trigger") {
      this.parseTriggerHeader(symbolId);
    }
  }

  private parseCreateIndex(createLine: number): void {
    this.index += 1;
    const indexName = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (indexName) {
      this.index = indexName.next;
    }
    const limit = Math.min(this.tokens.length, this.index + 24);
    while (this.index < limit) {
      if (this.current()?.upper === "ON") {
        this.index += 1;
        const target = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
        if (target && !isExcludedName(target.name.name, this.ctes) && !isTemporaryName(target.name.name)) {
          this.addQualifiedDependency(this.currentScopeId, target.name, "reads");
          this.markMapped();
          this.index = target.next;
        }
        return;
      }
      if (this.current()?.type === "semicolon" || this.current()?.type === "slash") {
        this.syntaxAnomalies.push({ line: createLine, message: "Truncated CREATE INDEX statement" });
        return;
      }
      this.index += 1;
    }
  }

  private parseSynonymTarget(synonymId: string): void {
    const limit = Math.min(this.tokens.length, this.index + 12);
    while (this.index < limit) {
      if (this.current()?.upper === "FOR") {
        this.index += 1;
        const target = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
        if (target) {
          this.addQualifiedDependency(synonymId, target.name, "reads");
          this.index = target.next;
        }
        return;
      }
      if (this.current()?.type === "semicolon") {
        return;
      }
      this.index += 1;
    }
  }

  private parseTriggerHeader(triggerId: string): void {
    const start = this.index;
    const limit = Math.min(this.tokens.length, start + 80);
    while (this.index < limit) {
      const token = this.current();
      if (!token) break;
      if (token.type === "semicolon" || token.type === "slash" || token.upper === "GO") {
        return;
      }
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
          this.addQualifiedDependency(triggerId, table.name, "triggers_on");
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
    const token = this.current();
    const line = token?.line ?? 1;
    const startIndex = this.index;
    this.index += 1;
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      return;
    }
    this.index = qualified.next;

    this.recoverOpenRoutine(line);
    this.beginStatement();
    const params = extractParameterSignature(this.tokens, this.index);
    this.index = Math.max(this.index, params.next);
    this.localNames.clear();
    for (const name of this.packageNames) {
      this.localNames.add(name);
    }
    for (const name of params.names) {
      this.localNames.add(name);
    }

    const packageId = this.currentPackageId ?? this.currentTypeId;
    const baseId = packageId ? `${packageId.replace(/\.body$/, "")}.${qualified.name.name}` : qualified.name.id;
    const memberId = this.allocateRoutineId(baseId, params.signature, line);
    const signature = this.captureSignature(startIndex);
    const symbol: SqlSymbol = {
      id: memberId,
      name: qualified.name.name,
      kind,
      line,
      startLine: line,
      endLine: line,
      dialect: this.dialect,
      qualifiedName: memberId,
    };
    if (qualified.name.schema) symbol.schema = qualified.name.schema;
    if (packageId) symbol.containerId = packageId;
    if (token?.column) symbol.startColumn = token.column;
    if (signature) symbol.signature = signature;
    if (token?.docComment) symbol.docComment = token.docComment;
    this.addSymbol(symbol);
    this.markMapped();
    this.pushScope(memberId);

    const headerLimit = Math.min(this.tokens.length, this.index + 48);
    let expectsBody = false;
    for (let cursor = this.index; cursor < headerLimit; cursor += 1) {
      const look = this.tokens[cursor];
      if (!look || look.type === "semicolon") break;
      if (look.upper === "IS" || look.upper === "AS") {
        expectsBody = true;
        break;
      }
    }
    this.routineDeclarationOnly = !expectsBody;
    this.inRoutineDeclaration = expectsBody;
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
    const next = this.current();
    if (this.usingBindMode) {
      this.skipBindList();
      this.usingBindMode = false;
      return;
    }
    if (next && USING_NON_RELATION.has(next.upper)) {
      return;
    }
    if (next?.type === "lparen") {
      return;
    }
    this.parseRelationTarget("reads", true);
  }

  private skipBindList(): void {
    while (this.current()) {
      const token = this.current();
      if (!token) break;
      if (token.type === "semicolon" || token.upper === "RETURNING") {
        break;
      }
      if (token.type === "lparen") {
        this.index = skipBalancedParens(this.tokens, this.index);
        this.parenDepth = Math.max(0, this.parenDepth);
        continue;
      }
      this.index += 1;
      if (this.current()?.type === "comma") {
        this.index += 1;
        continue;
      }
      break;
    }
  }

  private parseRelationTarget(kind: SqlEdgeKind, allowCalls = true): void {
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
      this.unresolvedReferences.push(`unparsed reference at line ${token.line}`);
      return;
    }

    const followedByCall = allowCalls && this.tokens[qualified.next]?.type === "lparen";
    if (!isExcludedName(qualified.name.name, this.ctes) && !isTemporaryName(qualified.name.name)) {
      if (followedByCall && !this.isLocalMethodCall(qualified.name)) {
        this.addQualifiedDependency(this.currentScopeId, qualified.name, "calls");
      } else if (!followedByCall) {
        this.addQualifiedDependency(this.currentScopeId, qualified.name, kind);
      }
      this.markMapped();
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
      this.addQualifiedDependency(this.currentScopeId, qualified.name, "writes");
      this.markMapped();
    }
    this.index = qualified.next;
    this.index = skipTableHints(this.tokens, this.index);
    this.index = skipAlias(this.tokens, this.index);
  }

  private parseExecute(): void {
    const keyword = this.current();
    const line = keyword?.line ?? this.lastLine;
    this.index += 1;
    if (keyword?.upper === "EXECUTE" && this.current()?.upper === "IMMEDIATE") {
      this.recordDynamicSql("execute_immediate", line, "EXECUTE IMMEDIATE");
      this.index += 1;
      this.inspectDynamicSqlLiteral();
      this.usingBindMode = true;
      return;
    }
    if (this.current()?.upper === "AS") {
      return;
    }
    if (this.current()?.upper === "FUNCTION" || this.current()?.upper === "PROCEDURE") {
      this.index += 1;
    }
    if (this.current()?.type === "lparen") {
      this.recordDynamicSql("exec_string", line, `${keyword?.upper ?? "EXEC"}(...)`);
      this.index = skipBalancedParens(this.tokens, this.index);
      return;
    }
    if (this.current()?.type === "word" && this.current()!.value.startsWith("@") && this.tokens[this.index + 1]?.type === "other" && this.tokens[this.index + 1]?.value === "=") {
      this.index += 2;
    }
    if (this.current()?.type === "word" && this.current()!.value.startsWith("@")) {
      this.recordDynamicSql("exec_variable", line, this.current()!.value);
      this.index += 1;
      return;
    }
    if (this.current()?.upper === "SP_EXECUTESQL") {
      this.recordDynamicSql("sp_executesql", line, "sp_executesql");
      this.index += 1;
      return;
    }
    if (this.dialect === "postgres" && (this.current()?.upper === "FORMAT" || !isNameToken(this.current()))) {
      this.recordDynamicSql(this.current()?.upper === "FORMAT" ? "format" : "execute_using", line, "EXECUTE");
      return;
    }
    this.consumeCallTarget();
    if (this.current()?.upper === "USING" && this.dialect === "postgres") {
      // Static EXECUTE proc USING args is not dynamic SQL.
    }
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
    if (qualified.name.name === "sp_executesql" || qualified.name.id.endsWith(".sp_executesql")) {
      this.recordDynamicSql("sp_executesql", qualified.name.line, "sp_executesql");
      this.index = qualified.next;
      return;
    }
    if (this.isLocalMethodCall(qualified.name) || CONTROL_STATEMENTS.has(qualified.name.name.toUpperCase())) {
      this.index = qualified.next;
      return;
    }
    if (!isExcludedName(qualified.name.name, this.ctes) && !BUILTIN_ROUTINES.has(qualified.name.name.toUpperCase())) {
      this.addQualifiedDependency(this.currentScopeId, qualified.name, "calls");
      this.markMapped();
    }
    this.index = qualified.next;
  }

  private tryParseBareCall(): boolean {
    const token = this.current();
    if (!isNameToken(token) || token.type !== "word") {
      return false;
    }
    if (
      STATEMENT_STARTERS.has(token.upper) ||
      EXCLUDED_NAMES.has(token.upper) ||
      BUILTIN_ROUTINES.has(token.upper) ||
      CONTROL_STATEMENTS.has(token.upper)
    ) {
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

    if (after?.type !== "lparen" && after?.type !== "semicolon" && after !== undefined) {
      return false;
    }

    let afterCall = qualified.next;
    if (after?.type === "lparen") {
      afterCall = skipBalancedParens(this.tokens, qualified.next);
    }
    const following = this.tokens[afterCall];
    if (following?.value === ":=" || following?.value === ":") {
      this.index = afterCall;
      if (this.current()?.value === ":") {
        this.index += 1;
        if (this.current()?.value === "=") this.index += 1;
      }
      return true;
    }

    if (this.isLocalMethodCall(qualified.name) || CONTROL_STATEMENTS.has(qualified.name.name.toUpperCase())) {
      this.index = afterCall;
      return true;
    }

    if (!isExcludedName(qualified.name.name, this.ctes)) {
      this.addQualifiedDependency(this.currentScopeId, qualified.name, "calls");
      this.markMapped();
    }
    this.index = qualified.next;
    if (this.current()?.type === "lparen") {
      this.index = skipBalancedParens(this.tokens, this.index);
    }
    return true;
  }

  private recordDynamicSql(kind: SqlDynamicSqlKind, line: number, detail: string): void {
    this.dynamicSql.push({ kind, line, detail });
  }

  private parseInclude(token: Token): void {
    this.beginStatement();
    const target = token.value.replace(/\\/g, "/");
    this.addDependency(`file:${this.filePath}`, target, "includes", token.line);
    this.markMapped();
    if (!this.symbols.some((symbol) => symbol.kind === "script")) {
      this.addSymbol({
        id: `file:${this.filePath}`,
        name: this.filePath.split(/[\\/]/).pop() ?? this.filePath,
        kind: "script",
        line: token.line,
        startLine: 1,
        endLine: token.line,
        dialect: this.dialect,
        qualifiedName: this.filePath,
      });
    }
    this.index += 1;
    this.finishStatement();
  }

  private parseOpen(): void {
    this.index += 1;
    const cursor = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (cursor) {
      this.index = cursor.next;
    }
    if (this.current()?.upper !== "FOR") {
      return;
    }
    this.index += 1;
    if (looksLikeStaticCursorQuery(this.current())) {
      return;
    }
    if (this.current()?.upper === "EXECUTE") {
      this.recordDynamicSql("open_for_execute", this.lastLine, "OPEN ... FOR EXECUTE");
      this.index += 1;
      this.inspectDynamicSqlLiteral();
      this.usingBindMode = true;
      return;
    }
    this.recordDynamicSql("open_for", this.lastLine, "OPEN ... FOR <dynamic>");
    if (this.current()?.type === "string") {
      this.inspectDynamicSqlLiteral();
    } else if (isNameToken(this.current())) {
      this.index += 1;
    }
    this.usingBindMode = true;
  }

  private inspectDynamicSqlLiteral(): void {
    const token = this.current();
    if (!token || token.type !== "string") {
      return;
    }
    const sql = token.value;
    this.index += 1;
    if (this.filePath.includes("#dynamic")) {
      return;
    }
    const nested = parseSqlFile(`${this.filePath}#dynamic`, sql, {
      defaultDialect: this.dialect,
      ...(this.defaultSchema ? { defaultSchema: this.defaultSchema } : {}),
    });
    for (const symbol of nested.symbols) {
      if (symbol.kind === "table" || symbol.kind === "view" || symbol.kind === "materialized_view") {
        this.addDependency(this.currentScopeId, symbol.id, "writes", token.line);
        this.markMapped();
      }
    }
    for (const dependency of nested.dependencies) {
      const kind = dependency.kind === "includes" ? "reads" : dependency.kind;
      this.addDependency(this.currentScopeId, dependency.targetId, kind, token.line);
    }
  }

  private currentIsRoutine(): boolean {
    const current = this.symbolsById.get(this.currentScopeId);
    return current?.kind === "procedure" || current?.kind === "function";
  }

  private hasRoutineBase(baseId: string): boolean {
    return this.symbols.some((symbol) => {
      if (symbol.kind !== "procedure" && symbol.kind !== "function") {
        return false;
      }
      return symbol.id === baseId || symbol.id.startsWith(`${baseId}(`);
    });
  }

  private tryParseNestedRoutine(): boolean {
    if (!this.currentIsRoutine() || this.beginDepth > 0 || !this.inRoutineDeclaration) {
      return false;
    }
    const token = this.current();
    if (!token || token.type !== "word" || (token.upper !== "PROCEDURE" && token.upper !== "FUNCTION")) {
      return false;
    }
    const kind = token.upper === "FUNCTION" ? "function" : "procedure";
    const startIndex = this.index;
    this.index += 1;
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      this.index = startIndex;
      return false;
    }
    this.index = qualified.next;
    const params = extractParameterSignature(this.tokens, this.index);
    this.index = Math.max(this.index, params.next);
    for (const name of params.names) {
      this.localNames.add(name);
    }
    const parentId = this.currentScopeId;
    const memberId = this.allocateRoutineId(`${parentId}.${qualified.name.name}`, params.signature, token.line);
    const symbol: SqlSymbol = {
      id: memberId,
      name: qualified.name.name,
      kind,
      line: token.line,
      startLine: token.line,
      endLine: token.line,
      dialect: this.dialect,
      qualifiedName: memberId,
      containerId: parentId,
    };
    const signature = this.captureSignature(startIndex);
    if (signature) symbol.signature = signature;
    this.addSymbol(symbol);
    this.markMapped();
    this.pushScope(memberId);
    this.routineDeclarationOnly = false;
    this.standaloneBodyComplete = false;
    this.inRoutineDeclaration = true;
    return true;
  }

  private isOuterJoinMarker(lparenIndex: number): boolean {
    const first = this.tokens[lparenIndex + 1];
    const second = this.tokens[lparenIndex + 2];
    return first?.value === "+" && second?.type === "rparen";
  }

  private tryParseQualifiedCall(): boolean {
    const token = this.current();
    if (!isNameToken(token)) {
      return false;
    }
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified || qualified.name.parts.length < 2) {
      return false;
    }
    if (this.tokens[qualified.next]?.type !== "lparen") {
      return false;
    }
    if (this.isOuterJoinMarker(qualified.next)) {
      return false;
    }
    if (this.isLocalMethodCall(qualified.name) || isExcludedName(qualified.name.name, this.ctes)) {
      this.index = qualified.next;
      return true;
    }
    if (!BUILTIN_ROUTINES.has(qualified.name.name.toUpperCase())) {
      this.addQualifiedDependency(this.currentScopeId, qualified.name, "calls");
      this.markMapped();
    }
    this.index = qualified.next;
    return true;
  }

  private tryParseTypeMember(): boolean {
    if (!this.inTypeScope() || this.currentIsRoutine()) {
      return false;
    }
    const token = this.current();
    if (!token || token.type !== "word") {
      return false;
    }
    if (!TYPE_MEMBER_PREFIXES.has(token.upper) && token.upper !== "FUNCTION" && token.upper !== "PROCEDURE") {
      return false;
    }

    let cursor = this.index;
    let sawRoutine = false;
    let kind: "procedure" | "function" = "function";
    while (cursor < this.tokens.length && cursor < this.index + 8) {
      const look = this.tokens[cursor];
      if (!look) break;
      if (look.upper === "FUNCTION") {
        sawRoutine = true;
        kind = "function";
        cursor += 1;
        break;
      }
      if (look.upper === "PROCEDURE") {
        sawRoutine = true;
        kind = "procedure";
        cursor += 1;
        break;
      }
      if (!TYPE_MEMBER_PREFIXES.has(look.upper)) {
        break;
      }
      cursor += 1;
    }
    if (!sawRoutine) {
      return false;
    }
    this.recoverOpenRoutine(token.line);
    this.beginStatement();
    const startIndex = this.index;
    this.index = cursor;
    const qualified = readQualifiedName(this.tokens, this.index, this.dialect, this.defaultSchema);
    if (!qualified) {
      this.unmappedDefinitions += 1;
      return true;
    }
    this.index = qualified.next;
    const params = extractParameterSignature(this.tokens, this.index);
    this.index = Math.max(this.index, params.next);
    this.localNames.clear();
    this.localNames.add("self");
    for (const name of params.names) {
      this.localNames.add(name);
    }
    const typeId = this.currentTypeId ?? qualified.name.id;
    let baseId = `${typeId.replace(/\.body$/, "")}.${qualified.name.name}`;
    if (typeId.endsWith(".body") && this.hasRoutineBase(baseId)) {
      baseId = `${typeId}.${qualified.name.name}`;
    }
    const memberId = this.allocateRoutineId(baseId, params.signature, token.line);
    const symbol: SqlSymbol = {
      id: memberId,
      name: qualified.name.name,
      kind,
      line: token.line,
      startLine: token.line,
      endLine: token.line,
      dialect: this.dialect,
      qualifiedName: memberId,
    };
    if (this.currentTypeId) symbol.containerId = this.currentTypeId;
    if (token.column) symbol.startColumn = token.column;
    const signature = this.captureSignature(startIndex);
    if (signature) symbol.signature = signature;
    this.addSymbol(symbol);
    this.markMapped();
    this.pushScope(memberId);
    this.routineDeclarationOnly = this.inTypeSpecScope();
    this.inRoutineDeclaration = !this.inTypeSpecScope();
    return true;
  }

  private tryCollectDeclaration(): boolean {
    const current = this.symbolsById.get(this.currentScopeId);
    if (!current) return false;
    if (
      current.kind !== "procedure" &&
      current.kind !== "function" &&
      current.kind !== "package" &&
      current.kind !== "package_body" &&
      current.kind !== "trigger" &&
      current.kind !== "type_body"
    ) {
      return false;
    }
    if (this.beginDepth > 0) {
      return false;
    }
    const token = this.current();
    if (!isNameToken(token) || token.type !== "word") {
      return false;
    }
    if (STATEMENT_STARTERS.has(token.upper) || EXCLUDED_NAMES.has(token.upper) || TYPE_MEMBER_PREFIXES.has(token.upper)) {
      return false;
    }
    const next = this.tokens[this.index + 1];
    if (next && (next.type === "word" || next.type === "identifier" || next.upper === "CONSTANT")) {
      const name = normalizePart(token.value);
      this.localNames.add(name);
      if (current.kind === "package" || current.kind === "package_body") {
        this.packageNames.add(name);
      }
    }
    return false;
  }

  private isLocalMethodCall(name: QualifiedName): boolean {
    if (name.parts.length >= 2) {
      const owner = name.parts[0] ?? "";
      if (this.localNames.has(owner) || this.packageNames.has(owner) || owner === "self") {
        return true;
      }
      if (COLLECTION_METHODS.has(name.name.toUpperCase()) && name.parts.length === 2) {
        return true;
      }
    }
    return false;
  }

  private recoverOpenRoutine(line: number): void {
    const current = this.symbolsById.get(this.currentScopeId);
    if (!current) return;
    if ((current.kind === "procedure" || current.kind === "function") && (this.beginDepth > 0 || !this.routineDeclarationOnly)) {
      this.syntaxAnomalies.push({
        line,
        message: `Unclosed block before next routine; previous ${current.kind} ${current.name} was left open`,
      });
      this.popScope(line);
      this.beginDepth = 0;
    }
  }

  private allocateRoutineId(baseId: string, signature: string, startLine: number): string {
    const existingSameSignature = this.symbols.find((symbol) => {
      if (symbol.kind !== "procedure" && symbol.kind !== "function") {
        return false;
      }
      const symbolBase = symbol.id.replace(/\([^)]*\)$/, "");
      if (symbolBase !== baseId && symbol.id !== baseId) {
        return false;
      }
      return (this.routineSignatures.get(symbol.id) ?? "") === signature;
    });
    if (existingSameSignature) {
      return existingSameSignature.id;
    }

    const siblings = this.symbols.filter((symbol) => {
      if (symbol.kind !== "procedure" && symbol.kind !== "function") {
        return false;
      }
      const symbolBase = symbol.id.replace(/\([^)]*\)$/, "");
      return symbolBase === baseId || symbol.id === baseId;
    });

    if (siblings.length === 0) {
      this.routineSignatures.set(baseId, signature);
      return baseId;
    }

    for (const sibling of siblings) {
      if (sibling.id === baseId) {
        const siblingSig = this.routineSignatures.get(sibling.id) || String(sibling.startLine);
        const renamed = `${baseId}(${siblingSig})`;
        this.renameSymbol(sibling, renamed, 1);
        this.routineSignatures.set(renamed, this.routineSignatures.get(baseId) ?? siblingSig);
      }
    }
    const key = signature || String(startLine);
    const nextId = `${baseId}(${key})`;
    this.routineSignatures.set(nextId, signature);
    return nextId;
  }

  private renameSymbol(symbol: SqlSymbol, nextId: string, overload: number): void {
    const previous = symbol.id;
    this.symbolsById.delete(previous);
    this.symbolIds.delete(`${previous}|${symbol.kind}`);
    symbol.id = nextId;
    symbol.qualifiedName = nextId;
    symbol.overload = overload;
    this.symbolsById.set(nextId, symbol);
    this.symbolIds.add(`${nextId}|${symbol.kind}`);
    for (let i = 0; i < this.scopeStack.length; i += 1) {
      if (this.scopeStack[i] === previous) {
        this.scopeStack[i] = nextId;
      }
    }
    if (this.currentScopeId === previous) {
      this.currentScopeId = nextId;
    }
    for (const dependency of this.dependencies) {
      if (dependency.sourceId === previous) {
        dependency.sourceId = nextId;
      }
    }
  }

  private collapseUniqueOverloads(): void {
    const byBase = new Map<string, SqlSymbol[]>();
    for (const symbol of this.symbols) {
      if (symbol.kind !== "procedure" && symbol.kind !== "function") continue;
      const base = symbol.id.replace(/\([^)]*\)$/, "");
      const list = byBase.get(base) ?? [];
      list.push(symbol);
      byBase.set(base, list);
    }
    for (const [base, group] of byBase) {
      if (group.length === 1) {
        const only = group[0];
        if (only && only.id !== base) {
          this.renameSymbol(only, base, 1);
          delete only.overload;
        }
      } else {
        group.forEach((symbol, index) => {
          symbol.overload = index + 1;
        });
      }
    }
  }

  private detectUnmappedDefinitions(): void {
    let memberKeywords = 0;
    for (let i = 0; i < this.tokens.length; i += 1) {
      const token = this.tokens[i];
      if (!token) continue;
      if (token.upper === "MEMBER" || token.upper === "CONSTRUCTOR") {
        memberKeywords += 1;
      } else if (
        token.upper === "STATIC" &&
        (this.tokens[i + 1]?.upper === "FUNCTION" || this.tokens[i + 1]?.upper === "PROCEDURE")
      ) {
        memberKeywords += 1;
      }
    }
    const typeMembers = this.symbols.filter((symbol) => {
      if (!symbol.containerId) return false;
      const container = this.symbolsById.get(symbol.containerId);
      return container?.kind === "type" || container?.kind === "type_body";
    });
    if (memberKeywords > 0 && typeMembers.length === 0) {
      this.unmappedDefinitions += memberKeywords;
      this.syntaxAnomalies.push({
        line: 1,
        message: "Object type members were present but not mapped",
      });
    }
  }

  private addSymbol(symbol: SqlSymbol): void {
    const key = `${symbol.id}|${symbol.kind}`;
    if (this.symbolIds.has(key)) {
      const existing = this.symbolsById.get(symbol.id);
      if (existing && (existing.kind === "procedure" || existing.kind === "function")) {
        existing.startLine = Math.min(existing.startLine, symbol.startLine);
        existing.line = existing.startLine;
        if (symbol.signature) existing.signature = symbol.signature;
        if (symbol.containerId) existing.containerId = symbol.containerId;
      }
      return;
    }
    this.symbolIds.add(key);
    this.symbols.push(symbol);
    this.symbolsById.set(symbol.id, symbol);
  }

  private addQualifiedDependency(sourceId: string, target: QualifiedName, kind: SqlEdgeKind): void {
    this.addDependency(sourceId, target.id, kind, target.line, target);
  }

  private addDependency(
    sourceId: string,
    targetId: string,
    kind: SqlEdgeKind,
    line: number,
    target?: QualifiedName,
  ): void {
    if (!sourceId || !targetId || sourceId === targetId) {
      return;
    }
    const dependency: SqlDependency = { sourceId, targetId, kind, line };
    if (target?.dblink) {
      dependency.dblink = target.dblink;
      dependency.unresolved = true;
      this.unresolvedReferences.push(`${target.id}@${target.dblink}`);
    }
    if (target?.database) {
      dependency.database = target.database;
    }
    this.dependencies.push(dependency);
  }

  private dedupeDependencies(): SqlDependency[] {
    const seen = new Set<string>();
    const result: SqlDependency[] = [];
    for (const dependency of this.dependencies) {
      const key = `${dependency.sourceId}|${dependency.kind}|${dependency.targetId}|${dependency.dblink ?? ""}`;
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
  try {
    const fallback = options.defaultDialect ?? "generic";
    const detection = detectDialectDetailed(filePath, content, fallback);
    const tokenized = tokenizeSqlDetailed(content);
    const parser = new SqlParser(
      filePath,
      tokenized.tokens,
      detection.dialect,
      detection.confidence,
      options,
      tokenized.anomalies,
    );
    return parser.parse();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Parser recovered from an unexpected failure";
    const anomalies = [{ line: 1, message: `Parser recovered: ${message}` }];
    return {
      filePath,
      dialect: options.defaultDialect ?? "generic",
      symbols: [],
      dependencies: [],
      dynamicSql: [],
      unresolvedReferences: [],
      syntaxAnomalies: anomalies,
      dialectConfidence: 0,
      confidence: estimateSqlMappingConfidence(
        {
          dialect: options.defaultDialect ?? "generic",
          symbols: [],
          dependencies: [],
          dynamicSql: [],
          unresolvedReferences: [],
          syntaxAnomalies: anomalies,
          dialectConfidence: 0,
          statementCount: 0,
          mappedStatementCount: 0,
        },
        options.confidenceThresholds,
      ),
    };
  }
}
