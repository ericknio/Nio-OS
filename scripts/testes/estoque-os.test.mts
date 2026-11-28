/**
 * @file scripts/testes/estoque-os.test.mts
 * @description Testes automatizados do ciclo de estoque técnico em Ordens de Serviço:
 * reserva de peças, baixa no consumo (`PRONTO`), estorno manual único e duplo,
 * cancelamento com devolução de peças e reabertura sem duplicação de movimentos.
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

const banco = criarBancoTemporario("nio-os-estoque-");

const { prisma } = await import("../../lib/prisma.ts");
const { COOKIE_NAME, criarTokenSessao } = await import("../../lib/authSistema.ts");
const {
  createTechnicalPart,
  getTechnicalPartById,
  listTechnicalPartsForOrder,
} = await import("../../lib/estoqueTecnico/index.ts");
const pecasTecnicasRoute = await import("../../app/api/ordens/[id]/pecas-tecnicas/route.ts");
const pecaItemRoute = await import("../../app/api/ordens/[id]/pecas-tecnicas/[itemId]/route.ts");
const estornarRoute = await import(
  "../../app/api/ordens/[id]/pecas-tecnicas/[itemId]/estornar/route.ts"
);
const statusRoute = await import("../../app/api/ordens/[id]/status/route.ts");
const cancelarRoute = await import("../../app/api/ordens/[id]/cancelar/route.ts");
const finalizarRoute = await import("../../app/api/ordens/[id]/finalizar/route.ts");
const reabrirRoute = await import("../../app/api/ordens/[id]/reabrir/route.ts");

/**
 * Cria uma requisição JSON sintética com cabeçalhos padrão de mesma origem e idempotência.
 *
 * @param url - URL completa da rota testada.
 * @param method - Método HTTP (`POST`, `PATCH`, `DELETE`).
 * @param body - Corpo JSON serializável.
 * @param idempotencyKey - Chave UUID opcional para cabeçalho `Idempotency-Key`.
 * @returns Instância de `Request` pronta para invocar o Route Handler.
 */
function criarRequestJson(
  url: string,
  method: string,
  body: unknown,
  idempotencyKey?: string,
): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    origin: "http://localhost:3000",
    host: "localhost:3000",
  };
  if (idempotencyKey) {
    headers["Idempotency-Key"] = idempotencyKey;
  }
  return new Request(url, {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

/**
 * Cria um técnico ativo no banco de teste para transições para `PRONTO`.
 *
 * @returns Registro do técnico criado.
 */
async function criarTecnico(nome = "Técnico Teste") {
  return prisma.systemUser.create({
    data: {
      id: `tec-${randomUUID()}`,
      name: nome,
      username: `tec_${randomUUID().slice(0, 8)}`,
      passwordHash: "hash-teste",
      role: "TECNICO",
      status: "ATIVO",
      profitShareEnabled: true,
      profitSharePercent: 20,
    },
  });
}

/**
 * Cria uma peça técnica controlada no estoque temporário.
 *
 * @param adminId - ID do operador criador.
 * @param quantidade - Quantidade inicial física em estoque.
 * @param custo - Custo unitário de aquisição.
 * @param venda - Preço padrão de venda.
 * @returns Projeção da peça técnica criada.
 */
function criarPecaControlada(
  adminId: string,
  quantidade: number,
  custo = 50,
  venda = 120,
) {
  const res = createTechnicalPart(
    {
      name: `Tela Teste ${randomUUID().slice(0, 6)}`,
      unlimitedStock: false,
      initialQuantity: quantidade,
      minStock: 1,
      currentCostPrice: custo,
      defaultSalePrice: venda,
    },
    {
      operatorId: adminId,
      operatorName: "Admin Teste",
      canViewFinancialData: true,
      idempotencyKey: randomUUID(),
    },
  );
  return res.part as { id: string; version: number; quantityOnHand: number; quantityReserved: number };
}

/**
 * Cria uma Ordem de Serviço inicial em status `RECEBIDO`.
 *
 * @param customerId - ID do cliente vinculado.
 * @param osNumber - Número sequencial da OS.
 * @param laborCost - Valor da mão de obra.
 * @returns Registro da `ServiceOrder` criada.
 */
async function criarOrdem(customerId: string, osNumber: number, laborCost = 100) {
  return prisma.serviceOrder.create({
    data: {
      id: `os-${randomUUID()}`,
      osNumber,
      customerId,
      equipmentType: "CELULAR",
      reportedDefect: "Tela trincada",
      partsCost: 0,
      laborCost,
      discount: 0,
      totalAmount: laborCost,
      status: "RECEBIDO",
      paymentMethod: "AGUARDANDO_PAGAMENTO",
    },
  });
}

describe("Estoque Técnico e Ciclo de Peças na O.S.", () => {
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

  test("reservar peça numa O.S. baixa o estoque disponível e atualiza os totais da O.S.", async () => {
    const peca = criarPecaControlada(adminId, 10, 80, 150);
    const os = await criarOrdem(customerId, 1, 100);

    const resp = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas`,
        "POST",
        {
          technicalPartId: peca.id,
          technicalPartVersion: peca.version,
          quantity: 3,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(resp.status, 201);
    const body = await resp.json();

    assert.equal(body.item.state, "RESERVED");
    assert.equal(body.item.quantity, 3);
    assert.equal(body.totals.partsCost, 450);
    assert.equal(body.totals.totalAmount, 550);

    const saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityOnHand, 10);
    assert.equal(saldo.quantityReserved, 3);
    assert.equal(saldo.quantityAvailable, 7);

    // Tentativa acima do saldo disponível restante (7) deve ser bloqueada sem alterar estoque.
    const respInsuficiente = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas`,
        "POST",
        {
          technicalPartId: peca.id,
          technicalPartVersion: Number(saldo.version),
          quantity: 8,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(respInsuficiente.status, 409);

    const saldoFinal = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldoFinal.quantityAvailable, 7);
    assert.equal(saldoFinal.quantityReserved, 3);
  });

  test("alterar quantidade reservada e liberar peça pela rota ajusta o estoque corretamente", async () => {
    const peca = criarPecaControlada(adminId, 10, 40, 100);
    const os = await criarOrdem(customerId, 2, 50);

    const respReserva = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: peca.id, technicalPartVersion: peca.version, quantity: 2 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    const { item } = await respReserva.json();
    let saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityAvailable, 8);

    const respAumenta = await pecaItemRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas/${item.id}`,
        "PATCH",
        {
          technicalPartVersion: Number(saldo.version),
          expectedQuantity: 2,
          newQuantity: 5,
          reason: "Ajuste para 5 unidades",
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id, itemId: item.id }) },
    );
    assert.equal(respAumenta.status, 200);
    saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityReserved, 5);
    assert.equal(saldo.quantityAvailable, 5);

    const respLibera = await pecaItemRoute.DELETE(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas/${item.id}`,
        "DELETE",
        {
          technicalPartVersion: Number(saldo.version),
          expectedQuantity: 5,
          reason: "Peça não será mais usada",
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id, itemId: item.id }) },
    );
    assert.equal(respLibera.status, 200);
    saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityOnHand, 10);
    assert.equal(saldo.quantityReserved, 0);
    assert.equal(saldo.quantityAvailable, 10);
  });

  test("estornar peça consumida devolve exatamente a quantidade e estornar duas vezes não devolve em dobro", async () => {
    const tecnico = await criarTecnico();
    const peca = criarPecaControlada(adminId, 10, 60, 140);
    const os = await criarOrdem(customerId, 3, 100);

    const respReserva = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: peca.id, technicalPartVersion: peca.version, quantity: 3 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(respReserva.status, 201);
    const { item } = await respReserva.json();

    // Marca OS como PRONTO para consumir as 3 unidades reservadas.
    const respPronto = await statusRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/status`,
        "PATCH",
        {
          status: "PRONTO",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
          technicianUserId: tecnico.id,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(respPronto.status, 200);

    let saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityOnHand, 7);
    assert.equal(saldo.quantityReserved, 0);
    assert.equal(saldo.quantityAvailable, 7);

    // Primeiro estorno manual devolve exatamente 3 unidades (7 -> 10).
    const chaveEstorno1 = randomUUID();
    const payloadEstorno = {
      technicalPartVersion: Number(saldo.version),
      expectedQuantity: 3,
      physicalReturnConfirmed: true,
      confirmation: true,
      reason: "Cliente desistiu da peça instalada",
    };

    const respEstorno1 = await estornarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas/${item.id}/estornar`,
        "PATCH",
        payloadEstorno,
        chaveEstorno1,
      ),
      { params: Promise.resolve({ id: os.id, itemId: item.id }) },
    );
    assert.equal(respEstorno1.status, 200);
    const bodyEstorno1 = await respEstorno1.json();
    assert.equal(bodyEstorno1.idempotentReplay, false);
    assert.equal(bodyEstorno1.item.state, "REVERSED");
    assert.equal(bodyEstorno1.totals.partsCost, 0);
    assert.equal(bodyEstorno1.totals.totalAmount, 100);

    saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityOnHand, 10);
    assert.equal(saldo.quantityReserved, 0);
    assert.equal(saldo.quantityAvailable, 10);

    // Tentativa 2A: mesma chave de idempotência -> replay sem devolver em dobro.
    const respReplay = await estornarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas/${item.id}/estornar`,
        "PATCH",
        payloadEstorno,
        chaveEstorno1,
      ),
      { params: Promise.resolve({ id: os.id, itemId: item.id }) },
    );
    assert.equal(respReplay.status, 200);
    const bodyReplay = await respReplay.json();
    assert.equal(bodyReplay.idempotentReplay, true);

    // Tentativa 2B: nova chave de idempotência -> deve rejeitar (409) e manter saldo em 10.
    const respSegundoEstorno = await estornarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/pecas-tecnicas/${item.id}/estornar`,
        "PATCH",
        {
          ...payloadEstorno,
          technicalPartVersion: Number(saldo.version),
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id, itemId: item.id }) },
    );
    assert.equal(respSegundoEstorno.status, 409);
    const bodySegundo = await respSegundoEstorno.json();
    assert.equal(bodySegundo.code, "SERVICE_ORDER_PART_NOT_CONSUMED");

    saldo = getTechnicalPartById(peca.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo.quantityOnHand, 10);
    assert.equal(saldo.quantityReserved, 0);

    const estornosCount = await prisma.technicalPartMovement.count({
      where: { serviceOrderPartId: item.id, type: "MANUAL_REVERSAL" },
    });
    assert.equal(estornosCount, 1);
  });

  test("cancelar O.S. devolve peças reservadas e peças já consumidas", async () => {
    const tecnico = await criarTecnico();
    const pecaA = criarPecaControlada(adminId, 10, 40, 100);
    const pecaB = criarPecaControlada(adminId, 8, 50, 120);

    // OS 1: cancelada ainda em RECEBIDO (peça apenas reservada).
    const os1 = await criarOrdem(customerId, 4, 80);
    const respResA = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os1.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: pecaA.id, technicalPartVersion: pecaA.version, quantity: 4 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os1.id }) },
    );
    assert.equal(respResA.status, 201);

    const respCancel1 = await cancelarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os1.id}/cancelar`,
        "PATCH",
        {
          motivo: "Cliente cancelou antes da conclusão do serviço",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os1.id }) },
    );
    assert.equal(respCancel1.status, 200);

    const saldoA = getTechnicalPartById(pecaA.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldoA.quantityOnHand, 10);
    assert.equal(saldoA.quantityReserved, 0);
    assert.equal(saldoA.quantityAvailable, 10);

    // OS 2: marcada PRONTO (peça consumida) e depois cancelada devolvendo ao estoque físico.
    const os2 = await criarOrdem(customerId, 5, 90);
    const respResB = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os2.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: pecaB.id, technicalPartVersion: pecaB.version, quantity: 3 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os2.id }) },
    );
    assert.equal(respResB.status, 201);

    const respPronto2 = await statusRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os2.id}/status`,
        "PATCH",
        {
          status: "PRONTO",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
          technicianUserId: tecnico.id,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os2.id }) },
    );
    assert.equal(respPronto2.status, 200);

    let saldoB = getTechnicalPartById(pecaB.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldoB.quantityOnHand, 5);
    assert.equal(saldoB.quantityReserved, 0);

    const respCancel2 = await cancelarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os2.id}/cancelar`,
        "PATCH",
        {
          motivo: "Cliente desistiu após reparo pronto",
          expectedCurrentStatus: "PRONTO",
          confirmation: true,
          returnConsumedParts: true,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os2.id }) },
    );
    assert.equal(respCancel2.status, 200);

    saldoB = getTechnicalPartById(pecaB.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldoB.quantityOnHand, 8);
    assert.equal(saldoB.quantityReserved, 0);
    assert.equal(saldoB.quantityAvailable, 8);
  });

  test("reabrir O.S. após entrega ou cancelamento não duplica movimentos de estoque", async () => {
    const tecnico = await criarTecnico();
    const peca1 = criarPecaControlada(adminId, 10, 30, 90);
    const peca2 = criarPecaControlada(adminId, 10, 30, 90);

    // Cenário A: OS entregue -> reaberta -> marcada PRONTO novamente.
    const osEntregue = await criarOrdem(customerId, 6, 100);
    const respRes1 = await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osEntregue.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: peca1.id, technicalPartVersion: peca1.version, quantity: 2 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osEntregue.id }) },
    );
    assert.equal(respRes1.status, 201);

    const respPronto1 = await statusRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osEntregue.id}/status`,
        "PATCH",
        {
          status: "PRONTO",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
          technicianUserId: tecnico.id,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osEntregue.id }) },
    );
    assert.equal(respPronto1.status, 200);

    const respFinalizar = await finalizarRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osEntregue.id}/finalizar`,
        "POST",
        {
          repairDescription: "Tela substituída",
          deliveredBy: "Atendente",
          finalAmount: 280,
          warrantyDays: 90,
          paymentMethod: "PIX",
        },
      ),
      { params: Promise.resolve({ id: osEntregue.id }) },
    );
    assert.equal(respFinalizar.status, 200);

    const movimentosAntesReabrir = await prisma.technicalPartMovement.findMany({
      where: { technicalPartId: peca1.id, type: { in: ["RESERVATION", "CONSUMPTION"] } },
    });
    assert.equal(movimentosAntesReabrir.length, 2);

    const respReabrir1 = await reabrirRoute.PATCH(
      new Request(`http://localhost:3000/api/ordens/${osEntregue.id}/reabrir`, { method: "PATCH" }),
      { params: Promise.resolve({ id: osEntregue.id }) },
    );
    assert.equal(respReabrir1.status, 200);

    // Marca PRONTO novamente após reabertura: não pode consumir em duplicidade.
    const respProntoNovamente = await statusRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osEntregue.id}/status`,
        "PATCH",
        {
          status: "PRONTO",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
          technicianUserId: tecnico.id,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osEntregue.id }) },
    );
    assert.equal(respProntoNovamente.status, 200);

    const saldo1 = getTechnicalPartById(peca1.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo1.quantityOnHand, 8);
    assert.equal(saldo1.quantityReserved, 0);

    const movimentosDepoisReabrir = await prisma.technicalPartMovement.findMany({
      where: { technicalPartId: peca1.id, type: { in: ["RESERVATION", "CONSUMPTION"] } },
    });
    assert.equal(movimentosDepoisReabrir.length, 2);

    // Cenário B: OS cancelada -> reaberta -> cancelada novamente.
    const osCancelada = await criarOrdem(customerId, 7, 50);
    await pecasTecnicasRoute.POST(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osCancelada.id}/pecas-tecnicas`,
        "POST",
        { technicalPartId: peca2.id, technicalPartVersion: peca2.version, quantity: 2 },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osCancelada.id }) },
    );
    await cancelarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osCancelada.id}/cancelar`,
        "PATCH",
        {
          motivo: "Cancelamento inicial para teste de reabertura",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osCancelada.id }) },
    );

    const respReabrir2 = await reabrirRoute.PATCH(
      new Request(`http://localhost:3000/api/ordens/${osCancelada.id}/reabrir`, { method: "PATCH" }),
      { params: Promise.resolve({ id: osCancelada.id }) },
    );
    assert.equal(respReabrir2.status, 200);

    const respCancelarDeNovo = await cancelarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${osCancelada.id}/cancelar`,
        "PATCH",
        {
          motivo: "Segundo cancelamento após reabertura da OS",
          expectedCurrentStatus: "RECEBIDO",
          confirmation: true,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: osCancelada.id }) },
    );
    assert.equal(respCancelarDeNovo.status, 200);

    const saldo2 = getTechnicalPartById(peca2.id, { canViewFinancialData: true }) as ReturnType<typeof getTechnicalPartById>;
    assert.equal(saldo2.quantityOnHand, 10);
    assert.equal(saldo2.quantityReserved, 0);

    const movimentosPeca2 = await prisma.technicalPartMovement.findMany({
      where: { technicalPartId: peca2.id, type: { in: ["RESERVATION", "RELEASE"] } },
    });
    assert.equal(movimentosPeca2.length, 2);

    const ordemParts = listTechnicalPartsForOrder(osCancelada.id, {
      states: ["RELEASED"],
      canViewFinancialData: true,
    });
    assert.equal(ordemParts.items.length, 1);
  });
});
