/**
 * @file scripts/testes/_db.mts
 * @description Utilitário de provisionamento de banco SQLite temporário e isolado para testes.
 *
 * Copia o seed limpo (`build/seed/data/nio-os.db`), quando disponível, ou gera um schema
 * SQLite limpo em pasta temporária do sistema (`os.tmpdir()`), sem nunca acessar ou alterar
 * o banco real `data/nio-os.db`.
 */

import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { PrismaClient } from "@prisma/client";
import { fileURLToPath } from "node:url";

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SEED_PATH = path.join(ROOT_DIR, "build", "seed", "data", "nio-os.db");
const REAL_DB_PATH = path.join(ROOT_DIR, "data", "nio-os.db");

let cachedSchemaSql: string | null = null;

/**
 * Obtém o DDL SQLite completo a partir do `prisma/schema.prisma` usando o CLI local do Prisma.
 *
 * @returns Script SQL completo para criar todas as tabelas e índices no SQLite temporário.
 */
function obterSchemaSqlLimpo(): string {
  if (cachedSchemaSql) return cachedSchemaSql;
  const prismaCli = path.join(ROOT_DIR, "node_modules", "prisma", "build", "index.js");
  const schemaPath = path.join(ROOT_DIR, "prisma", "schema.prisma");
  cachedSchemaSql = execFileSync(
    process.execPath,
    [
      prismaCli,
      "migrate",
      "diff",
      "--from-empty",
      "--to-schema-datamodel",
      schemaPath,
      "--script",
    ],
    { cwd: ROOT_DIR, encoding: "utf8", windowsHide: true },
  );
  return cachedSchemaSql;
}

export type BancoTesteContext = {
  tempDir: string;
  dbPath: string;
  cleanup: () => void;
};

/**
 * Cria um banco SQLite limpo em diretório temporário e configura as variáveis de ambiente
 * (`DATABASE_URL`, `NIO_OS_DATA_DIR`, `NIO_OS_RUNTIME_DIR`, `AUTH_SECRET`) antes de importar
 * Prisma ou serviços do projeto.
 *
 * @param prefixo - Prefixo identificador da suíte para a pasta temporária.
 * @returns Caminhos do banco temporário e função `cleanup` para remover os arquivos ao final.
 */
export function criarBancoTemporario(prefixo = "nio-os-test-"): BancoTesteContext {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), prefixo));
  const dataDir = path.join(tempDir, "data");
  const dbPath = path.join(dataDir, "nio-os.db");
  fs.mkdirSync(dataDir, { recursive: true });

  if (path.resolve(dbPath) === path.resolve(REAL_DB_PATH)) {
    throw new Error("RECUSADO: tentativa de usar o banco real data/nio-os.db.");
  }

  if (fs.existsSync(SEED_PATH)) {
    fs.copyFileSync(SEED_PATH, dbPath);
  } else {
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(obterSchemaSqlLimpo());
      // Índices parciais únicos esperados pelo domínio de estoque técnico (equivalentes às migrações).
      db.exec(`
        CREATE UNIQUE INDEX IF NOT EXISTS "TechnicalPart_sku_key_nocase"
        ON "TechnicalPart"("sku" COLLATE NOCASE) WHERE "sku" IS NOT NULL;
        CREATE UNIQUE INDEX IF NOT EXISTS "ServiceOrderPart_active_order_part_key"
        ON "ServiceOrderPart"("serviceOrderId", "technicalPartId")
        WHERE "state" IN ('RESERVED', 'CONSUMED');
      `);
    } finally {
      db.close();
    }
  }

  const normalizedDbPath = dbPath.replace(/\\/g, "/");
  process.env.NIO_OS_DATA_DIR = tempDir;
  process.env.NIO_OS_RUNTIME_DIR = tempDir;
  process.env.DATABASE_URL = `file:${normalizedDbPath}`;
  process.env.AUTH_SECRET = "segredo-de-teste-nio-os-com-mais-de-32-caracteres-2026";

  return {
    tempDir,
    dbPath,
    cleanup: () => {
      for (const suffix of ["", "-wal", "-shm", "-journal"]) {
        try {
          fs.rmSync(`${dbPath}${suffix}`, { force: true });
        } catch {}
      }
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {}
    },
  };
}

/**
 * Define o cookie de sessão autenticada para chamadas diretas a Route Handlers durante os testes.
 *
 * @param cookieName - Nome do cookie de sessão (`COOKIE_NAME`).
 * @param token - Token HMAC assinado gerado por `criarTokenSessao`.
 */
export function definirCookieSessaoTeste(cookieName: string, token: string): void {
  const globalScope = globalThis as typeof globalThis & {
    __NIO_TEST_COOKIES__?: Record<string, string>;
  };
  globalScope.__NIO_TEST_COOKIES__ = { [cookieName]: token };
}

/**
 * Limpa os dados das tabelas de negócio do banco temporário preservando o schema,
 * permitindo isolar cada caso de teste dentro do mesmo arquivo.
 *
 * @param dbPath - Caminho do banco SQLite temporário.
 */
export function limparDadosTemporarios(dbPath: string): void {
  if (path.resolve(dbPath) === path.resolve(REAL_DB_PATH)) {
    throw new Error("RECUSADO: tentativa de limpar o banco real data/nio-os.db.");
  }
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  try {
    db.exec("PRAGMA foreign_keys = OFF");
    for (const table of [
      "TechnicalPartMovement",
      "ServiceOrderPart",
      "ServiceOrderTechnicalCommandLog",
      "TechnicalPartCommandLog",
      "TechnicalPart",
      "ServiceOrderPayment",
      "OrderFinalization",
      "OrderHistory",
      "HistoricoOrdem",
      "ServiceOrderAttachment",
      "ServiceOrderInternalNote",
      "ServiceOrder",
      "ProductSaleItem",
      "StockMovement",
      "ProductSale",
      "Product",
      "SystemUserPermission",
      "SystemUser",
      "Customer",
      "CompanySettings",
      "User",
    ]) {
      db.exec(`DELETE FROM "${table}"`);
    }
    db.exec("PRAGMA foreign_keys = ON");
  } finally {
    db.close();
  }
}

/**
 * Cria um operador administrador ativo e um cliente padrão no banco temporário,
 * retornando seus identificadores para uso nos testes.
 *
 * @param prisma - Instância do `PrismaClient` conectada ao banco temporário.
 * @returns IDs do administrador e do cliente criados.
 */
export async function criarBaseMinima(prisma: PrismaClient) {
  const admin = await prisma.systemUser.create({
    data: {
      id: `admin-${randomUUID()}`,
      name: "Admin Teste",
      username: `admin_${randomUUID().slice(0, 8)}`,
      passwordHash: "hash-teste",
      role: "ADMIN",
      status: "ATIVO",
    },
  });

  const cliente = await prisma.customer.create({
    data: {
      id: `cust-${randomUUID()}`,
      name: "Cliente Teste",
    },
  });

  return { admin, cliente };
}
