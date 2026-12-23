import type {
  GraphEdgeKind,
  IAnalysisNode,
  IAnalysisRelation,
  IAnalysisSymbol,
  IFileAnalysisResult,
  IPlugin,
  IPluginAnalysisContext,
  IPluginEdgeType,
  IPluginFactoryOptions,
  IPluginNodeType,
} from "@codegraphy-dev/plugin-api";
import { detectDialect } from "./dialect.js";
import { parseSqlFile } from "./parser.js";
import type {
  SqlDependency,
  SqlDialect,
  SqlEdgeKind,
  SqlObjectKind,
  SqlParseResult,
  SqlPluginOptions,
  SqlSymbol,
} from "./types.js";

export type {
  SqlDependency,
  SqlDialect,
  SqlEdgeKind,
  SqlObjectKind,
  SqlParseResult,
  SqlPluginOptions,
  SqlSymbol,
} from "./types.js";
export { detectDialect } from "./dialect.js";
export { parseSqlFile } from "./parser.js";
export { tokenizeSql } from "./tokenizer.js";
export type { Token, TokenType } from "./tokenizer.js";

export const SQL_PLUGIN_ID = "codegraphy.sql";
export const SQL_PLUGIN_VERSION = "0.1.0";
export const SQL_PLUGIN_API_VERSION = "^4.0.0";

export const DEFAULT_SQL_EXTENSIONS = [
  ".sql",
  ".pks",
  ".pkb",
  ".pls",
  ".plb",
  ".prc",
  ".fnc",
  ".trg",
] as const;

const PLUGIN_NODE_TYPES: IPluginNodeType[] = [
  {
    id: "plugin:codegraphy.sql:symbol:sql-table",
    label: "SQL table",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["table"],
    matchSymbolPluginKind: "sql-table",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Tables declared or referenced by SQL scripts.",
      examples: [{ label: "SQL", code: "CREATE TABLE dbo.customers (id int);" }],
    },
  },
  {
    id: "plugin:codegraphy.sql:symbol:sql-view",
    label: "SQL view",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["view", "materialized_view"],
    matchSymbolPluginKind: "sql-view",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Views and materialized views that read from underlying tables.",
      examples: [{ label: "SQL", code: "CREATE VIEW dbo.active_customers AS SELECT * FROM dbo.customers;" }],
    },
  },
  {
    id: "plugin:codegraphy.sql:symbol:sql-routine",
    label: "SQL routine",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["procedure", "function"],
    matchSymbolPluginKind: "sql-routine",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Stored procedures and functions in PL/SQL, T-SQL, or PL/pgSQL.",
      examples: [{ label: "T-SQL", code: "CREATE OR ALTER PROCEDURE dbo.sync_orders AS BEGIN ... END" }],
    },
  },
  {
    id: "plugin:codegraphy.sql:symbol:sql-package",
    label: "SQL package",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["package", "package_body"],
    matchSymbolPluginKind: "sql-package",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Oracle package specifications and bodies.",
      examples: [{ label: "PL/SQL", code: "CREATE OR REPLACE PACKAGE BODY hr_pkg AS ... END;" }],
    },
  },
  {
    id: "plugin:codegraphy.sql:symbol:sql-trigger",
    label: "SQL trigger",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["trigger"],
    matchSymbolPluginKind: "sql-trigger",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Triggers attached to tables or views.",
      examples: [{ label: "SQL", code: "CREATE TRIGGER dbo.trg_customers ON dbo.customers AFTER INSERT AS BEGIN ... END" }],
    },
  },
];

const PLUGIN_EDGE_TYPES: IPluginEdgeType[] = [
  {
    id: "sql:reads",
    label: "SQL reads",
    defaultVisible: true,
    description: {
      description: "A routine, view, or statement reads a table or view through FROM, JOIN, USING, or REFERENCES.",
      examples: [{ label: "SQL", code: "SELECT * FROM dbo.orders JOIN dbo.customers ON ..." }],
    },
  },
  {
    id: "sql:writes",
    label: "SQL writes",
    defaultVisible: true,
    description: {
      description: "A routine or statement writes a table through INSERT, UPDATE, DELETE, MERGE, or TRUNCATE.",
      examples: [{ label: "SQL", code: "UPDATE dbo.orders SET status = 'closed' WHERE id = @id;" }],
    },
  },
  {
    id: "sql:triggers_on",
    label: "SQL triggers on",
    defaultVisible: true,
    description: {
      description: "A trigger is declared on a table or view.",
      examples: [{ label: "SQL", code: "CREATE TRIGGER dbo.trg_orders ON dbo.orders AFTER UPDATE AS BEGIN ... END" }],
    },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isSqlDialect(value: unknown): value is SqlDialect {
  return value === "oracle" || value === "tsql" || value === "postgres" || value === "generic";
}

function readSqlPluginOptions(value: unknown): SqlPluginOptions {
  if (!isRecord(value)) {
    return {};
  }

  const nested = isRecord(value.options) ? value.options : value;
  const options: SqlPluginOptions = {};

  if (isSqlDialect(nested.defaultDialect)) {
    options.defaultDialect = nested.defaultDialect;
  }
  if (typeof nested.defaultSchema === "string" && nested.defaultSchema.trim() !== "") {
    options.defaultSchema = nested.defaultSchema.trim();
  }
  if (Array.isArray(nested.extensions)) {
    options.extensions = nested.extensions.filter((item): item is string => typeof item === "string");
  }

  return options;
}

function isFactoryOptions(value: unknown): value is IPluginFactoryOptions {
  return isRecord(value) && ("dataHost" in value || "options" in value);
}

function graphId(sqlId: string): string {
  return sqlId.startsWith("sql:") || sqlId.startsWith("file:") ? sqlId : `sql:${sqlId}`;
}

function pluginKindFor(kind: SqlObjectKind): string {
  switch (kind) {
    case "table":
      return "sql-table";
    case "view":
    case "materialized_view":
      return "sql-view";
    case "procedure":
    case "function":
      return "sql-routine";
    case "package":
    case "package_body":
      return "sql-package";
    case "trigger":
      return "sql-trigger";
    default:
      return "sql-object";
  }
}

function mapEdgeKind(kind: SqlEdgeKind): GraphEdgeKind {
  switch (kind) {
    case "reads":
      return "sql:reads";
    case "writes":
      return "sql:writes";
    case "calls":
      return "call";
    case "triggers_on":
      return "sql:triggers_on";
    case "implements":
      return "implements";
  }
}

function sourceIdFor(kind: SqlEdgeKind): string {
  return kind;
}

function toAnalysis(filePath: string, parsed: SqlParseResult): IFileAnalysisResult {
  const nodes = new Map<string, IAnalysisNode>();
  const symbols: IAnalysisSymbol[] = [];
  const relations: IAnalysisRelation[] = [];

  const ensureNode = (sqlId: string, label: string, kind?: SqlObjectKind): void => {
    const id = graphId(sqlId);
    if (nodes.has(id)) {
      return;
    }
    nodes.set(id, {
      id,
      nodeType: "symbol",
      label,
      filePath,
      metadata: {
        language: "sql",
        dialect: parsed.dialect,
        ...(kind ? { sqlKind: kind } : {}),
      },
    });
  };

  for (const symbol of parsed.symbols) {
    const id = graphId(symbol.id);
    ensureNode(symbol.id, symbol.schema ? `${symbol.schema}.${symbol.name}` : symbol.name, symbol.kind);
    symbols.push({
      id,
      name: symbol.name,
      kind: symbol.kind,
      filePath,
      range: {
        startLine: symbol.line,
        endLine: symbol.line,
      },
      metadata: {
        language: "sql",
        dialect: symbol.dialect,
        pluginKind: pluginKindFor(symbol.kind),
        source: SQL_PLUGIN_ID,
        ...(symbol.schema ? { schema: symbol.schema } : {}),
      },
    });
    relations.push({
      kind: "contains",
      pluginId: SQL_PLUGIN_ID,
      sourceId: "contains",
      fromFilePath: filePath,
      toFilePath: filePath,
      fromNodeId: filePath,
      toNodeId: id,
      toSymbolId: id,
      specifier: symbol.name,
      type: "static",
      metadata: {
        line: symbol.line,
        sqlKind: symbol.kind,
      },
    });
  }

  for (const dependency of parsed.dependencies) {
    const sourceIsFile = dependency.sourceId.startsWith("file:");
    const fromId = sourceIsFile ? filePath : graphId(dependency.sourceId);
    const toId = graphId(dependency.targetId);
    ensureNode(dependency.targetId, dependency.targetId);

    const relation: IAnalysisRelation = {
      kind: mapEdgeKind(dependency.kind),
      pluginId: SQL_PLUGIN_ID,
      sourceId: sourceIdFor(dependency.kind),
      fromFilePath: filePath,
      toFilePath: null,
      specifier: dependency.targetId,
      type: "static",
      variant: dependency.kind,
      metadata: {
        line: dependency.line,
        dialect: parsed.dialect,
        sqlEdge: dependency.kind,
      },
    };

    if (sourceIsFile) {
      relation.fromNodeId = filePath;
    } else {
      relation.fromNodeId = fromId;
      relation.fromSymbolId = fromId;
    }
    relation.toNodeId = toId;
    relation.toSymbolId = toId;
    relations.push(relation);
  }

  return {
    filePath,
    nodeTypes: PLUGIN_NODE_TYPES,
    edgeTypes: PLUGIN_EDGE_TYPES,
    nodes: [...nodes.values()],
    symbols,
    relations,
  };
}

function mergeOptions(base: SqlPluginOptions, extra: unknown): SqlPluginOptions {
  return {
    ...base,
    ...readSqlPluginOptions(extra),
  };
}

/**
 * Create the CodeGraphy Core plugin runtime.
 *
 * Accepts either CodeGraphy factory options (`{ dataHost, options }`) or
 * plugin-owned {@link SqlPluginOptions} for direct use.
 */
export function createSqlPlugin(
  options?: SqlPluginOptions | IPluginFactoryOptions,
): IPlugin {
  const initialOptions = isFactoryOptions(options)
    ? readSqlPluginOptions(options.options ?? options)
    : readSqlPluginOptions(options);

  const supportedExtensions = initialOptions.extensions?.length
    ? initialOptions.extensions
    : [...DEFAULT_SQL_EXTENSIONS];

  return {
    id: SQL_PLUGIN_ID,
    name: "SQL (Oracle PL/SQL, T-SQL, PL/pgSQL)",
    version: SQL_PLUGIN_VERSION,
    apiVersion: SQL_PLUGIN_API_VERSION,
    supportedExtensions,
    defaultFilters: ["**/*.sql.bak", "**/*.sql~"],
    updateImpact: {
      toggle: "reanalyze-plugin-files",
      defaultSetting: "reanalyze-plugin-files",
      settings: {
        defaultDialect: "reanalyze-plugin-files",
        defaultSchema: "reanalyze-plugin-files",
        extensions: "reanalyze-plugin-files",
      },
    },
    sources: [
      {
        id: "reads",
        name: "Reads",
        description: "FROM, JOIN, USING, and REFERENCES table reads",
      },
      {
        id: "writes",
        name: "Writes",
        description: "INSERT, UPDATE, DELETE, MERGE, and TRUNCATE writes",
      },
      {
        id: "calls",
        name: "Calls",
        description: "EXEC, EXECUTE, CALL, PERFORM, and routine invocations",
      },
      {
        id: "triggers_on",
        name: "Triggers On",
        description: "CREATE TRIGGER ... ON <table>",
      },
      {
        id: "implements",
        name: "Implements",
        description: "Oracle PACKAGE BODY implementing a PACKAGE specification",
      },
    ],
    contributeNodeTypes: () => PLUGIN_NODE_TYPES,
    contributeEdgeTypes: () => PLUGIN_EDGE_TYPES,
    contributeGraphScopeCapabilities: () => ({
      nodeTypes: PLUGIN_NODE_TYPES.map((item) => item.id),
      edgeTypes: ["call", "implements", "contains", "sql:reads", "sql:writes", "sql:triggers_on"],
    }),
    async analyzeFile(
      filePath: string,
      content: string,
      _workspaceRoot: string,
      context?: IPluginAnalysisContext,
    ): Promise<IFileAnalysisResult> {
      const runtimeOptions = mergeOptions(initialOptions, context?.options);
      const parsed = parseSqlFile(filePath, content, runtimeOptions);
      return toAnalysis(filePath, parsed);
    },
  };
}

export default createSqlPlugin;
