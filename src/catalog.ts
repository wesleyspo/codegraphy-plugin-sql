import type { SqlParseResult } from "./types.js";

export interface SqlCatalogEntry {
  id: string;
  filePath: string;
  kind: string;
}

/**
 * Workspace-wide object catalog used to resolve cross-file SQL references
 * without re-reading every file during incremental analysis.
 */
export class SqlWorkspaceCatalog {
  private readonly byId = new Map<string, SqlCatalogEntry>();
  private readonly filesById = new Map<string, Set<string>>();
  private readonly refsByFile = new Map<string, Set<string>>();

  clear(): void {
    this.byId.clear();
    this.filesById.clear();
    this.refsByFile.clear();
  }

  replaceFile(result: SqlParseResult): void {
    this.removeFile(result.filePath);
    const refs = new Set<string>();
    for (const symbol of result.symbols) {
      const entry = { id: symbol.id, filePath: result.filePath, kind: symbol.kind };
      this.byId.set(symbol.id, entry);
      const files = this.filesById.get(symbol.id) ?? new Set<string>();
      files.add(result.filePath);
      this.filesById.set(symbol.id, files);
    }
    for (const dependency of result.dependencies) {
      refs.add(dependency.targetId);
    }
    this.refsByFile.set(result.filePath, refs);
  }

  removeFile(filePath: string): void {
    for (const [id, files] of this.filesById) {
      if (files.delete(filePath) && files.size === 0) {
        this.filesById.delete(id);
        this.byId.delete(id);
      } else if (this.byId.get(id)?.filePath === filePath) {
        const next = files.values().next().value;
        if (typeof next === "string") {
          this.byId.set(id, { id, filePath: next, kind: this.byId.get(id)?.kind ?? "table" });
        }
      }
    }
    this.refsByFile.delete(filePath);
  }

  resolve(id: string): SqlCatalogEntry | undefined {
    return this.byId.get(id);
  }

  filesReferencing(ids: readonly string[]): string[] {
    const wanted = new Set(ids);
    const files: string[] = [];
    for (const [filePath, refs] of this.refsByFile) {
      for (const ref of refs) {
        if (wanted.has(ref)) {
          files.push(filePath);
          break;
        }
      }
    }
    return files;
  }
}
