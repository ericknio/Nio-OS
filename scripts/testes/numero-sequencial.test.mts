/**
 * @file scripts/testes/numero-sequencial.test.mts
 * @description Testes automatizados de concorrência para geração de numeração sequencial
 * de Ordens de Serviço (`osNumber`) e Vendas de Produtos (`saleNumber`), cobrindo
 * `executarComRetrySequencial` e chamadas concorrentes na rota `POST /api/ordens`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";
import "./_loader.mts";
import {
  criarBancoTemporario,
  criarBaseMinima,
  definirCookieSessaoTeste,
  limparDadosTemporarios,
} from "./_db.mts";

const banco = criarBancoTemporario("nio-os-seq-");

const { prisma } = await import("../../lib/prisma.ts");
const { COOKIE_NAME, criarTokenSessao } = await import("../../lib/authSistema.ts");
const {
  executarComRetrySequencial,
  proximoNumeroOS,
  proximoNumeroVendaProduto,
} = await import("../../lib/numeroSequencial.ts");
const ordensRoute = await import("../../app/api/ordens/route.ts");

describe("Numeração Sequencial em Chamadas Concorrentes", () => {
  let adminId = "";
  let customerId = "";

  beforeEach(async () => {
    limparDadosTemporarios(banco.dbPath);
    const base = await criarBaseMinima(prisma);
    adminId = base.admin.id;
    customerId = base.cliente.id;
    definirCookieSessaoTeste(COOKIE_NAME, criarTokenSessao(adminId));
  });

  after(async () => {
    await prisma.$disconnect();
    banco.cleanup();
  });

  test("executarComRetrySequencial gera números sequenciais de O.S. sem repetição em chamadas concorrentes", async () => {
    const totalConcorrentes = 5;
    const resultados = await Promise.all(
      Array.from({ length: totalConcorrentes }, (_, indice) =>
        executarComRetrySequencial(
          () =>
            prisma.$transaction(async (tx) => {
              const osNumber = await proximoNumeroOS(tx);
              return tx.serviceOrder.create({
                data: {
                  id: `os-seq-${indice}-${randomUUID()}`,
                  osNumber,
                  customerId,
                  equipmentType: "CELULAR",
                  reportedDefect: `Concorrência ${indice}`,
                },
                select: { osNumber: true },
              });
            }),
          10,
        ),
      ),
    );

    const numeros = resultados.map((r) => r.osNumber).sort((a, b) => a - b);
    assert.deepEqual(numeros, [1, 2, 3, 4, 5]);
  });

  test("executarComRetrySequencial resolve colisão P2002 fora de transação em chamadas concorrentes", async () => {
    const totalConcorrentes = 5;
    const resultados = await Promise.all(
      Array.from({ length: totalConcorrentes }, (_, indice) =>
        executarComRetrySequencial(async () => {
          const osNumber = await proximoNumeroOS();
          return prisma.serviceOrder.create({
            data: {
              id: `os-notx-${indice}-${randomUUID()}`,
              osNumber,
              customerId,
              equipmentType: "CELULAR",
              reportedDefect: `Sem transação ${indice}`,
            },
            select: { osNumber: true },
          });
        }, 10),
      ),
    );

    const numeros = resultados.map((r) => r.osNumber).sort((a, b) => a - b);
    assert.deepEqual(numeros, [1, 2, 3, 4, 5]);
  });

  test("executarComRetrySequencial gera números sequenciais de Venda PDV sem repetição em chamadas concorrentes", async () => {
    const totalConcorrentes = 5;
    const resultados = await Promise.all(
      Array.from({ length: totalConcorrentes }, (_, indice) =>
        executarComRetrySequencial(
          () =>
            prisma.$transaction(async (tx) => {
              const saleNumber = await proximoNumeroVendaProduto(tx);
              return tx.productSale.create({
                data: {
                  id: `sale-seq-${indice}-${randomUUID()}`,
                  saleNumber,
                  paymentMethod: "PIX",
                  totalAmount: 10,
                },
                select: { saleNumber: true },
              });
            }),
          10,
        ),
      ),
    );

    const numeros = resultados.map((r) => r.saleNumber).sort((a, b) => a - b);
    assert.deepEqual(numeros, [1, 2, 3, 4, 5]);
  });

  test("chamadas concorrentes à rota POST /api/ordens criam todas as O.S. com números únicos sem falha", async () => {
    const totalConcorrentes = 5;
    const respostas = await Promise.all(
      Array.from({ length: totalConcorrentes }, (_, indice) =>
        ordensRoute.POST(
          new Request("http://localhost:3000/api/ordens", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              customerId,
              equipmentType: "NOTEBOOK",
              reportedDefect: `Abertura concorrente ${indice}`,
              laborCost: 100,
            }),
          }),
        ),
      ),
    );

    const statusCodes = respostas.map((r) => r.status);
    assert.deepEqual(
      statusCodes,
      Array(totalConcorrentes).fill(201),
      `Esperava 201 em todas as chamadas concorrentes, obtido: ${JSON.stringify(statusCodes)}`,
    );

    const ordens = await Promise.all(respostas.map((r) => r.json()));
    const numeros = ordens.map((o) => Number(o.osNumber)).sort((a, b) => a - b);
    assert.deepEqual(numeros, [1, 2, 3, 4, 5]);
  });
});
