export type SqlDialect = "oracle" | "tsql" | "postgres" | "generic";

export type SqlObjectKind =
  | "table"
  | "view"
  | "materialized_view"
  | "procedure"
  | "function"
  | "package"
  | "package_body"
  | "trigger"
  | "sequence"
  | "type"
  | "type_body"
  | "synonym"
  | "script";

export type SqlEdgeKind =
  | "reads"
  | "writes"
  | "calls"
  | "triggers_on"
  | "implements"
  | "includes";

export type SqlConfidenceLevel = "high" | "medium" | "low";

export type SqlRecommendedStrategy =
  | "use-graph"
  | "verify-flagged-in-source"
  | "read-source-directly";

export type SqlDynamicSqlKind =
  | "execute_immediate"
  | "dbms_sql"
  | "sp_executesql"
  | "exec_variable"
  | "exec_string"
  | "execute_using"
  | "format"
  | "open_for"
  | "open_for_execute";

export interface SqlConfidenceThresholds {
  high?: number;
  medium?: number;
}

export interface SqlSymbol {
  id: string;
  name: string;
  schema?: string;
  kind: SqlObjectKind;
  /** @deprecated Use startLine. Kept for compatibility with 0.1.0 callers. */
  line: number;
  startLine: number;
  endLine: number;
  startColumn?: number;
  endColumn?: number;
  dialect: SqlDialect;
  qualifiedName: string;
  signature?: string;
  docComment?: string;
  containerId?: string;
  visibility?: string;
  database?: string;
  overload?: number;
}

export interface SqlDependency {
  sourceId: string;
  targetId: string;
  kind: SqlEdgeKind;
  line: number;
  dblink?: string;
  database?: string;
  unresolved?: boolean;
}

export interface SqlDynamicSqlSite {
  kind: SqlDynamicSqlKind;
  line: number;
  detail: string;
}

export interface SqlSyntaxAnomaly {
  line: number;
  message: string;
}

export interface SqlMappingConfidenceMetrics {
  totalStatements: number;
  mappedStatements: number;
  dynamicSqlCount: number;
  unresolvedReferences: number;
  syntaxAnomalies: number;
  dialectConfidence: number;
}

export interface SqlMappingConfidence {
  /** Integer percentage from 0 to 100. */
  score: number;
  /** Same score expressed as a 0.0–1.0 ratio. */
  ratio: number;
  level: SqlConfidenceLevel;
  recommendedStrategy: SqlRecommendedStrategy;
  metrics: SqlMappingConfidenceMetrics;
  reasons: string[];
}

export interface SqlParseResult {
  filePath: string;
  dialect: SqlDialect;
  symbols: SqlSymbol[];
  dependencies: SqlDependency[];
  dynamicSql: SqlDynamicSqlSite[];
  unresolvedReferences: string[];
  syntaxAnomalies: SqlSyntaxAnomaly[];
  dialectConfidence: number;
  confidence: SqlMappingConfidence;
}

export interface SqlPluginOptions {
  defaultDialect?: SqlDialect;
  defaultSchema?: string;
  extensions?: string[];
  confidenceThresholds?: SqlConfidenceThresholds;
}

export interface SqlDirectoryConfidenceReport {
  rootDir: string;
  fileCount: number;
  confidence: SqlMappingConfidence;
  files: Array<{
    filePath: string;
    dialect: SqlDialect;
    confidence: SqlMappingConfidence;
  }>;
}
