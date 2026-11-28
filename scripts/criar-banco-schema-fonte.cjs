#!/usr/bin/env node
"use strict";

// Gera um banco SOMENTE de schema (sem dados) no estado baseline via Prisma e aplica as
// migracoes oficiais. Uso: node scripts/criar-banco-schema-fonte.cjs -> imprime o caminho.
// shortcut: o baseline e derivado do schema.prisma por filtro de nomes; se uma migracao nova
// criar/alterar outros campos, inclua-os em REMOVER/TABELAS abaixo (a verificacao final avisa).
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nio-os-schema-fonte-"));
const file = path.join(dir, "nio-os.db");
const schemaFile = path.join(dir, "schema.prisma");

const TABELAS = [
  "TechnicalPart",
  "TechnicalPartCommandLog",
  "ServiceOrderTechnicalCommandLog",
  "ServiceOrderPart",
  "TechnicalPartMovement",
];
const REMOVER = new RegExp(
  "^\\s*(technicalParts|technicalCommandLogs|technicianUserId|technicianProfitPercentSnapshot|technicianUser|" +
    "profitShareEnabled|profitSharePercent|pdvProfitShareEnabled|pdvProfitSharePercent|" +
    "technicalPartResponsibilities|technicalPartMovements|technicalPartCommands|" +
    "serviceOrderTechnicalCommands|technicianServiceOrders|attendantProductSales|" +
    "attendantUserId|attendantProfitPercentSnapshot|attendantProfitShare|attendantUser)\\s" +
    "|@@index\\(\\[(technicianUserId|attendantUserId)\\]\\)",
);

let schema = fs.readFileSync(path.join(root, "prisma", "schema.prisma"), "utf8");
for (const model of TABELAS) {
  schema = schema.replace(new RegExp(`^model ${model} \\{[\\s\\S]*?^\\}\\r?\\n`, "m"), "");
}
schema = schema
  .split(/\r?\n/)
  .filter((line) => !REMOVER.test(line))
  .join("\n")
  // a migracao 001 torna o estoque anulavel; o baseline o exige NOT NULL
  .replace(/stockQuantity Int\?/, "stockQuantity Int @default(0)")
  .replace(/previousStock Int\?/, "previousStock Int")
  .replace(/newStock\s+Int\?/, "newStock      Int");
fs.writeFileSync(schemaFile, schema);

function run(args, env) {
  const r = spawnSync(process.execPath, args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  if (r.status !== 0) throw new Error(`${args.join(" ")} falhou:\n${r.stdout}${r.stderr}`);
  return r.stdout;
}

run(
  [
    path.join(root, "node_modules", "prisma", "build", "index.js"),
    "db",
    "push",
    "--skip-generate",
    "--schema",
    schemaFile,
  ],
  { DATABASE_URL: `file:${file.replaceAll("\\", "/")}` },
);

const cli = path.join(root, "scripts", "schema-migrator", "cli.cjs");
const migrator = (flag) =>
  JSON.parse(run([cli, "--db", file, flag, "--json", "--backup-dir", path.join(dir, "backup")]));

migrator("--apply");
const check = migrator("--dry-run");
if (check.pending.length !== 0) {
  throw new Error(`Migracoes pendentes: ${JSON.stringify(check.pending)}`);
}
console.log(file);
