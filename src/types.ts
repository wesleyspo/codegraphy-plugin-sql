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
  | "type";

export type SqlEdgeKind =
  | "reads"
  | "writes"
  | "calls"
  | "triggers_on"
  | "implements";

export interface SqlSymbol {
  id: string;
  name: string;
  schema?: string;
  kind: SqlObjectKind;
  line: number;
  dialect: SqlDialect;
}

export interface SqlDependency {
  sourceId: string;
  targetId: string;
  kind: SqlEdgeKind;
  line: number;
}

export interface SqlParseResult {
  filePath: string;
  dialect: SqlDialect;
  symbols: SqlSymbol[];
  dependencies: SqlDependency[];
}

export interface SqlPluginOptions {
  defaultDialect?: SqlDialect;
  defaultSchema?: string;
  extensions?: string[];
}
