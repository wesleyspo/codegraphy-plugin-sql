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
import { analyzeDirectoryConfidence, formatDirectoryConfidenceReport } from "./audit.js";
import { SqlWorkspaceCatalog } from "./catalog.js";
import {
  estimateSqlMappingConfidence,
  formatMappingConfidenceReport,
  summarizeMappingConfidence,
} from "./confidence.js";
import { detectDialect, detectDialectDetailed } from "./dialect.js";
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
  SqlConfidenceLevel,
  SqlConfidenceThresholds,
  SqlDependency,
  SqlDialect,
  SqlDirectoryConfidenceReport,
  SqlDynamicSqlKind,
  SqlDynamicSqlSite,
  SqlEdgeKind,
  SqlMappingConfidence,
  SqlMappingConfidenceMetrics,
  SqlObjectKind,
  SqlParseResult,
  SqlPluginOptions,
  SqlRecommendedStrategy,
  SqlSymbol,
  SqlSyntaxAnomaly,
} from "./types.js";
export { detectDialect, detectDialectDetailed } from "./dialect.js";
export { parseSqlFile } from "./parser.js";
export { tokenizeSql, tokenizeSqlDetailed } from "./tokenizer.js";
export type { Token, TokenType, TokenizeResult } from "./tokenizer.js";
export {
  estimateSqlMappingConfidence,
  formatMappingConfidenceReport,
  summarizeMappingConfidence,
} from "./confidence.js";
export { analyzeDirectoryConfidence, formatDirectoryConfidenceReport } from "./audit.js";

export const SQL_PLUGIN_ID = "codegraphy.sql";
export const SQL_PLUGIN_VERSION = "0.2.0";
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
  ".tps",
  ".tpb",
] as const;

const PLUGIN_NODE_TYPES: IPluginNodeType[] = [
  {
    id: "plugin:codegraphy.sql:symbol:sql-table",
    label: "SQL table",
    defaultVisible: true,
    parentId: "symbol",
    matchSymbolKinds: ["table", "synonym"],
    matchSymbolPluginKind: "sql-table",
    matchSymbolSource: SQL_PLUGIN_ID,
    matchSymbolLanguage: "sql",
    description: {
      description: "Tables and synonyms declared or referenced by SQL scripts.",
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
  if (isRecord(nested.confidenceThresholds)) {
    const thresholds: NonNullable<SqlPluginOptions["confidenceThresholds"]> = {};
    if (typeof nested.confidenceThresholds.high === "number") {
      thresholds.high = nested.confidenceThresholds.high;
    }
    if (typeof nested.confidenceThresholds.medium === "number") {
      thresholds.medium = nested.confidenceThresholds.medium;
    }
    options.confidenceThresholds = thresholds;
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
    case "synonym":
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
    case "type":
    case "type_body":
      return "sql-type";
    case "script":
      return "sql-script";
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
    case "includes":
      return "include";
  }
}

function scalarMetadata(parsed: SqlParseResult): Record<string, string | number | boolean | null> {
  return {
    language: "sql",
    dialect: parsed.dialect,
    dialectConfidence: parsed.dialectConfidence,
    confidenceScore: parsed.confidence.score,
    confidenceRatio: parsed.confidence.ratio,
    confidenceLevel: parsed.confidence.level,
    recommendedStrategy: parsed.confidence.recommendedStrategy,
    dynamicSqlCount: parsed.confidence.metrics.dynamicSqlCount,
    unresolvedReferences: parsed.confidence.metrics.unresolvedReferences,
    syntaxAnomalies: parsed.confidence.metrics.syntaxAnomalies,
  };
}

function toAnalysis(
  filePath: string,
  parsed: SqlParseResult,
  catalog: SqlWorkspaceCatalog,
): IFileAnalysisResult {
  const nodes = new Map<string, IAnalysisNode>();
  const symbols: IAnalysisSymbol[] = [];
  const relations: IAnalysisRelation[] = [];
  const fileMeta = scalarMetadata(parsed);

  const ensureNode = (sqlId: string, label: string, kind?: SqlObjectKind, parentId?: string): void => {
    const id = graphId(sqlId);
    if (nodes.has(id)) {
      return;
    }
    const node: IAnalysisNode = {
      id,
      nodeType: "symbol",
      label,
      filePath,
      metadata: {
        ...fileMeta,
        ...(kind ? { sqlKind: kind } : {}),
      },
    };
    if (parentId) {
      node.parentId = graphId(parentId);
    }
    nodes.set(id, node);
  };

  nodes.set(`sql:file:${filePath}`, {
    id: `sql:file:${filePath}`,
    nodeType: "file",
    label: filePath,
    filePath,
    metadata: fileMeta,
  });

  for (const symbol of parsed.symbols) {
    const id = graphId(symbol.id);
    ensureNode(
      symbol.id,
      symbol.qualifiedName,
      symbol.kind,
      symbol.containerId,
    );
    const analysisSymbol: IAnalysisSymbol = {
      id,
      name: symbol.name,
      kind: symbol.kind,
      filePath,
      range: {
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        ...(symbol.startColumn ? { startColumn: symbol.startColumn } : {}),
        ...(symbol.endColumn ? { endColumn: symbol.endColumn } : {}),
      },
      metadata: {
        ...fileMeta,
        pluginKind: pluginKindFor(symbol.kind),
        source: SQL_PLUGIN_ID,
        qualifiedName: symbol.qualifiedName,
        ...(symbol.schema ? { schema: symbol.schema } : {}),
        ...(symbol.containerId ? { containerId: graphId(symbol.containerId) } : {}),
        ...(symbol.docComment ? { docComment: symbol.docComment } : {}),
        ...(symbol.visibility ? { visibility: symbol.visibility } : {}),
        ...(symbol.database ? { database: symbol.database } : {}),
      },
    };
    if (symbol.signature) {
      analysisSymbol.signature = symbol.signature;
    }
    symbols.push(analysisSymbol);

    const parentId = symbol.containerId ? graphId(symbol.containerId) : filePath;
    relations.push({
      kind: "contains",
      pluginId: SQL_PLUGIN_ID,
      sourceId: "contains",
      fromFilePath: filePath,
      toFilePath: filePath,
      fromNodeId: parentId,
      toNodeId: id,
      toSymbolId: id,
      specifier: symbol.qualifiedName,
      type: "static",
      metadata: {
        line: symbol.startLine,
        startLine: symbol.startLine,
        endLine: symbol.endLine,
        sqlKind: symbol.kind,
      },
    });
  }

  for (const dependency of parsed.dependencies) {
    const sourceIsFile = dependency.sourceId.startsWith("file:");
    const fromId = sourceIsFile ? filePath : graphId(dependency.sourceId);
    const toId = graphId(dependency.targetId);
    const resolved = catalog.resolve(dependency.targetId);
    ensureNode(dependency.targetId, dependency.targetId);

    const relation: IAnalysisRelation = {
      kind: mapEdgeKind(dependency.kind),
      pluginId: SQL_PLUGIN_ID,
      sourceId: dependency.kind,
      fromFilePath: filePath,
      toFilePath: resolved?.filePath ?? null,
      specifier: dependency.dblink ? `${dependency.targetId}@${dependency.dblink}` : dependency.targetId,
      type: dependency.unresolved ? "dynamic" : "static",
      variant: dependency.kind,
      resolvedPath: resolved?.filePath ?? null,
      metadata: {
        line: dependency.line,
        dialect: parsed.dialect,
        sqlEdge: dependency.kind,
        confidenceScore: parsed.confidence.score,
        confidenceLevel: parsed.confidence.level,
        ...(dependency.dblink ? { dblink: dependency.dblink } : {}),
        ...(dependency.database ? { database: dependency.database } : {}),
        unresolved: Boolean(dependency.unresolved),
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

function extensionOf(filePath: string): string {
  const normalized = filePath.replace(/\\/g, "/");
  const slash = normalized.lastIndexOf("/");
  const base = slash >= 0 ? normalized.slice(slash + 1) : normalized;
  const dot = base.lastIndexOf(".");
  return dot >= 0 ? base.slice(dot).toLowerCase() : "";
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

  const catalog = new SqlWorkspaceCatalog();
  const supported = new Set(supportedExtensions.map((item) => item.toLowerCase()));

  const ingest = (filePath: string, content: string, runtimeOptions: SqlPluginOptions): SqlParseResult => {
    const parsed = parseSqlFile(filePath, content, runtimeOptions);
    catalog.replaceFile(parsed);
    return parsed;
  };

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
        confidenceThresholds: "projection-only",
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
      {
        id: "includes",
        name: "Includes",
        description: "SQL*Plus @file and @@file script includes",
      },
    ],
    contributeNodeTypes: () => PLUGIN_NODE_TYPES,
    contributeEdgeTypes: () => PLUGIN_EDGE_TYPES,
    contributeGraphScopeCapabilities: () => ({
      nodeTypes: PLUGIN_NODE_TYPES.map((item) => item.id),
      edgeTypes: ["call", "implements", "contains", "include", "sql:reads", "sql:writes", "sql:triggers_on"],
    }),
    async initialize(): Promise<void> {
      catalog.clear();
    },
    async onPreAnalyze(files, _workspaceRoot, context): Promise<void> {
      catalog.clear();
      const runtimeOptions = mergeOptions(initialOptions, context?.options);
      for (const file of files) {
        if (!supported.has(extensionOf(file.relativePath) || extensionOf(file.absolutePath))) {
          continue;
        }
        ingest(file.absolutePath, file.content, runtimeOptions);
      }
    },
    async onFilesChanged(files, _workspaceRoot, context): Promise<readonly string[]> {
      const runtimeOptions = mergeOptions(initialOptions, context?.options);
      const changedIds: string[] = [];
      for (const file of files) {
        if (!supported.has(extensionOf(file.relativePath) || extensionOf(file.absolutePath))) {
          continue;
        }
        const parsed = ingest(file.absolutePath, file.content, runtimeOptions);
        changedIds.push(...parsed.symbols.map((symbol) => symbol.id));
      }
      return catalog.filesReferencing(changedIds);
    },
    async analyzeFile(
      filePath: string,
      content: string,
      _workspaceRoot: string,
      context?: IPluginAnalysisContext,
    ): Promise<IFileAnalysisResult> {
      const runtimeOptions = mergeOptions(initialOptions, context?.options);
      const parsed = ingest(filePath, content, runtimeOptions);
      return toAnalysis(filePath, parsed, catalog);
    },
    onUnload(): void {
      catalog.clear();
    },
  };
}

export default createSqlPlugin;
