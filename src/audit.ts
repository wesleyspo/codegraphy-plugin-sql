import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { formatMappingConfidenceReport, summarizeMappingConfidence } from "./confidence.js";
import { parseSqlFile } from "./parser.js";
import type {
  SqlDirectoryConfidenceReport,
  SqlParseResult,
  SqlPluginOptions,
} from "./types.js";

const DEFAULT_EXTENSIONS = new Set([".sql", ".pks", ".pkb", ".pls", ".plb", ".prc", ".fnc", ".trg", ".tps", ".tpb"]);
const SKIP_DIRECTORIES = new Set([".git", "node_modules", "dist", "coverage", ".codegraphy"]);

async function collectSqlFiles(rootDir: string, extensions: Set<string>): Promise<string[]> {
  const files: string[] = [];

  async function walk(current: string): Promise<void> {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRECTORIES.has(entry.name)) {
          await walk(fullPath);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      if (extensions.has(extension)) {
        files.push(fullPath);
      }
    }
  }

  const rootStat = await stat(rootDir);
  if (rootStat.isFile()) {
    return [rootDir];
  }
  await walk(rootDir);
  files.sort();
  return files;
}

export async function analyzeDirectoryConfidence(
  rootDir: string,
  options: SqlPluginOptions = {},
): Promise<SqlDirectoryConfidenceReport> {
  const extensions = new Set(
    (options.extensions?.length ? options.extensions : [...DEFAULT_EXTENSIONS]).map((item) =>
      item.startsWith(".") ? item.toLowerCase() : `.${item.toLowerCase()}`,
    ),
  );
  const files = await collectSqlFiles(rootDir, extensions);
  const results: SqlParseResult[] = [];

  for (const filePath of files) {
    const content = await readFile(filePath, "utf8");
    results.push(parseSqlFile(filePath, content, options));
  }

  return {
    rootDir,
    fileCount: results.length,
    confidence: summarizeMappingConfidence(results, options.confidenceThresholds),
    files: results.map((result) => ({
      filePath: result.filePath,
      dialect: result.dialect,
      confidence: result.confidence,
    })),
  };
}

export async function formatDirectoryConfidenceReport(
  rootDir: string,
  options: SqlPluginOptions = {},
): Promise<string> {
  const report = await analyzeDirectoryConfidence(rootDir, options);
  return formatMappingConfidenceReport(report.confidence, report.files);
}
