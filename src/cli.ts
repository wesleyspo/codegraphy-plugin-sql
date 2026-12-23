#!/usr/bin/env node
import { formatDirectoryConfidenceReport } from "./audit.js";

function printHelp(): void {
  process.stdout.write(`Usage: codegraphy-plugin-sql-audit <dir> [--schema <name>] [--dialect oracle|tsql|postgres|generic]

Scan SQL files and print a deterministic mapping-confidence report.
`);
}

async function main(argv: string[]): Promise<number> {
  const args = argv.slice(2);
  if (args.length === 0 || args.includes("-h") || args.includes("--help")) {
    printHelp();
    return args.length === 0 ? 1 : 0;
  }

  const rootDir = args[0];
  if (!rootDir) {
    printHelp();
    return 1;
  }

  const options: { defaultSchema?: string; defaultDialect?: "oracle" | "tsql" | "postgres" | "generic" } = {};
  for (let i = 1; i < args.length; i += 1) {
    const flag = args[i];
    const value = args[i + 1];
    if (flag === "--schema" && value) {
      options.defaultSchema = value;
      i += 1;
    } else if (
      flag === "--dialect" &&
      (value === "oracle" || value === "tsql" || value === "postgres" || value === "generic")
    ) {
      options.defaultDialect = value;
      i += 1;
    }
  }

  const report = await formatDirectoryConfidenceReport(rootDir, options);
  process.stdout.write(report);
  return 0;
}

const exitCode = await main(process.argv);
process.exitCode = exitCode;
