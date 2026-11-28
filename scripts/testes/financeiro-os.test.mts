/**
 * @file scripts/testes/financeiro-os.test.mts
 * @description Testes automatizados da lógica financeira das Ordens de Serviço:
 * pagamentos parciais, bloqueio de excesso acima de 100%, estorno em cancelamento,
 * finalização com pagamento residual, cálculo de lucro (`valor - custo das peças`)
 * e comissão por técnico (`technicianProfitPercentSnapshot` e `/api/relatorios`).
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

const banco = criarBancoTemporario("nio-os-financeiro-");

const { prisma } = await import("../../lib/prisma.ts");
const { COOKIE_NAME, criarTokenSessao } = await import("../../lib/authSistema.ts");
const { reconciliarEstornosOrdensCanceladas } = await import(
  "../../lib/reconciliarEstornos.ts"
);
const {
  createTechnicalPart,
  reserveTechnicalPartForOrder,
  markServiceOrderReadyAndConsumeTechnicalParts,
} = await import("../../lib/estoqueTecnico/index.ts");
const pagamentoRoute = await import("../../app/api/ordens/[id]/pagamento/route.ts");
const finalizarRoute = await import("../../app/api/ordens/[id]/finalizar/route.ts");
const cancelarRoute = await import("../../app/api/ordens/[id]/cancelar/route.ts");
const relatoriosRoute = await import("../../app/api/relatorios/route.ts");

/**
 * Monta uma `Request` JSON para invocar Route Handlers nos testes financeiros.
 *
 * @param url - URL alvo.
 * @param method - Método HTTP (`PATCH`, `POST`).
 * @param body - Payload JSON.
 * @param idempotencyKey - Chave UUID opcional no cabeçalho `Idempotency-Key`.
 * @returns Objeto `Request` configurado.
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
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  return new Request(url, {
    method,
    headers,
    body: JSON.stringify(body),
  });
}

describe("Pagamentos Parciais, Lucro e Comissão por Técnico", () => {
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

  test("pagamentos parciais somam certo e não ultrapassam 100% do total", async () => {
    const os = await prisma.serviceOrder.create({
      data: {
        id: `os-${randomUUID()}`,
        osNumber: 1,
        customerId,
        equipmentType: "NOTEBOOK",
        reportedDefect: "Não liga",
        partsCost: 0,
        laborCost: 200,
        discount: 0,
        totalAmount: 200,
        status: "RECEBIDO",
      },
    });

    // Pagamento 1: 30% -> R$ 60,00
    const r1 = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "PIX",
        paymentPercent: 30,
        note: "Entrada",
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(r1.status, 200);
    const b1 = await r1.json();
    assert.equal(Number(b1.paidAmount), 60);
    assert.equal(b1.paymentPercent, 30);

    // Pagamento 2: 40% -> R$ 80,00 (acumulado 70% = R$ 140,00)
    const r2 = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "DINHEIRO",
        paymentPercent: 40,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(r2.status, 200);
    const b2 = await r2.json();
    assert.equal(Number(b2.paidAmount), 140);
    assert.equal(b2.paymentPercent, 70);

    // Pagamento 3 inválido: 31% excede 100%
    const rExcede = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "CARTAO",
        paymentPercent: 31,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(rExcede.status, 400);

    // Pagamento 3 válido: 30% fecha 100% -> R$ 200,00
    const r3 = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "CARTAO",
        paymentPercent: 30,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(r3.status, 200);
    const b3 = await r3.json();
    assert.equal(Number(b3.paidAmount), 200);
    assert.equal(b3.paymentPercent, 100);

    // Pagamento 4 após 100%: bloqueado
    const rExtra = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "PIX",
        paymentPercent: 10,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(rExtra.status, 400);

    const pagamentos = await prisma.serviceOrderPayment.findMany({
      where: { serviceOrderId: os.id },
    });
    assert.equal(pagamentos.length, 3);
    const somaPagamentos = pagamentos.reduce((acc, p) => acc + Number(p.amount), 0);
    assert.equal(somaPagamentos, 200);
  });

  test("pagamentos parciais em valor com centavos não geram diferença na soma do total", async () => {
    const os = await prisma.serviceOrder.create({
      data: {
        id: `os-${randomUUID()}`,
        osNumber: 2,
        customerId,
        equipmentType: "CELULAR",
        reportedDefect: "Conector",
        partsCost: 0,
        laborCost: 10.01,
        discount: 0,
        totalAmount: 10.01,
        status: "RECEBIDO",
      },
    });

    for (const pct of [33, 33, 34]) {
      const resp = await pagamentoRoute.PATCH(
        criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
          paymentMethod: "PIX",
          paymentPercent: pct,
        }),
        { params: Promise.resolve({ id: os.id }) },
      );
      assert.equal(resp.status, 200);
    }

    const ordemAtual = await prisma.serviceOrder.findUniqueOrThrow({
      where: { id: os.id },
      include: { payments: true },
    });
    const somaPagamentos = Number(
      ordemAtual.payments.reduce((acc, p) => acc + Number(p.amount), 0).toFixed(2),
    );
    assert.equal(Number(ordemAtual.paidAmount), 10.01);
    assert.equal(somaPagamentos, 10.01);
  });

  test("pagamento parcial com percentual decimal não retorna erro 500", async () => {
    const os = await prisma.serviceOrder.create({
      data: {
        id: `os-${randomUUID()}`,
        osNumber: 20,
        customerId,
        equipmentType: "CELULAR",
        reportedDefect: "Troca de tela",
        partsCost: 0,
        laborCost: 100,
        discount: 0,
        totalAmount: 100,
        status: "RECEBIDO",
      },
    });

    const resp = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "PIX",
        paymentPercent: 33.5,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.notEqual(resp.status, 500);
  });

  test("finalizar O.S. com pagamento parcial quita exatamente o restante e cancelamento estorna pagamento", async () => {
    const tecnico = await prisma.systemUser.create({
      data: {
        id: `tec-${randomUUID()}`,
        name: "Carlos Técnico",
        username: `carlos_${randomUUID().slice(0, 6)}`,
        passwordHash: "hash",
        role: "TECNICO",
        status: "ATIVO",
      },
    });

    const os = await prisma.serviceOrder.create({
      data: {
        id: `os-${randomUUID()}`,
        osNumber: 3,
        customerId,
        equipmentType: "NOTEBOOK",
        reportedDefect: "Troca SSD",
        partsCost: 0,
        laborCost: 250,
        discount: 0,
        totalAmount: 250,
        status: "PRONTO",
        technicianUserId: tecnico.id,
        technicianResponsible: tecnico.name,
        technicianProfitPercentSnapshot: 0,
      },
    });

    const rPag = await pagamentoRoute.PATCH(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/pagamento`, "PATCH", {
        paymentMethod: "PIX",
        paymentPercent: 40,
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(rPag.status, 200);

    const rFin = await finalizarRoute.POST(
      criarRequestJson(`http://localhost:3000/api/ordens/${os.id}/finalizar`, "POST", {
        repairDescription: "SSD instalado",
        deliveredBy: "Atendente",
        finalAmount: 250,
        warrantyDays: 90,
        paymentMethod: "CARTAO",
      }),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(rFin.status, 200);

    const pagamentos = await prisma.serviceOrderPayment.findMany({
      where: { serviceOrderId: os.id },
      orderBy: { createdAt: "asc" },
    });
    assert.equal(pagamentos.length, 2);
    assert.equal(Number(pagamentos[0].amount), 100);
    assert.equal(Number(pagamentos[1].amount), 150);

    // Cancelar OS paga deve gerar lançamento negativo de estorno e zerar paidAmount.
    const rCancel = await cancelarRoute.PATCH(
      criarRequestJson(
        `http://localhost:3000/api/ordens/${os.id}/cancelar`,
        "PATCH",
        {
          motivo: "Devolução integral solicitada pelo cliente",
          expectedCurrentStatus: "ENTREGUE",
          confirmation: true,
        },
        randomUUID(),
      ),
      { params: Promise.resolve({ id: os.id }) },
    );
    assert.equal(rCancel.status, 200);

    const aposCancel = await prisma.serviceOrder.findUniqueOrThrow({
      where: { id: os.id },
      include: { payments: true },
    });
    assert.equal(Number(aposCancel.paidAmount), 0);
    assert.equal(aposCancel.paymentPercent, 0);
    const saldoCaixaOs = Number(
      aposCancel.payments.reduce((acc, p) => acc + Number(p.amount), 0).toFixed(2),
    );
    assert.equal(saldoCaixaOs, 0);

    // Reconciliação posterior não deve duplicar estorno.
    const rec = await reconciliarEstornosOrdensCanceladas();
    assert.equal(rec.reconciliadas, 0);
    assert.equal(rec.totalEstornado, 0);
  });

  test("lucro = valor - custo das peças e comissão por técnico no relatório", async () => {
    const tecA = await prisma.systemUser.create({
      data: {
        id: `tecA-${randomUUID()}`,
        name: "Ana Técnica",
        username: `ana_${randomUUID().slice(0, 6)}`,
        passwordHash: "hash",
        role: "TECNICO",
        status: "ATIVO",
        profitShareEnabled: true,
        profitSharePercent: 30,
      },
    });
    const tecB = await prisma.systemUser.create({
      data: {
        id: `tecB-${randomUUID()}`,
        name: "Bruno Técnico",
        username: `bruno_${randomUUID().slice(0, 6)}`,
        passwordHash: "hash",
        role: "TECNICO",
        status: "ATIVO",
        profitShareEnabled: true,
        profitSharePercent: 15,
      },
    });
    const tecSemComissao = await prisma.systemUser.create({
      data: {
        id: `tecC-${randomUUID()}`,
        name: "Caio Sem Comissão",
        username: `caio_${randomUUID().slice(0, 6)}`,
        passwordHash: "hash",
        role: "TECNICO",
        status: "ATIVO",
        profitShareEnabled: false,
        profitSharePercent: 50,
      },
    });

    const peca = createTechnicalPart(
      {
        name: "Bateria Original",
        unlimitedStock: false,
        initialQuantity: 20,
        minStock: 2,
        currentCostPrice: 75.5,
        defaultSalePrice: 150,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    ).part as { id: string; version: number };

    // OS 1 (Ana, 30%): 2 peças (venda 300, custo 151) + mão de obra 100 - desconto 20 = total 380.
    // Lucro = 380 - 151 = 229. Comissão Ana = 229 * 30% = 68.70. Lucro loja = 160.30.
    const os1 = await prisma.serviceOrder.create({
      data: {
        id: `os1-${randomUUID()}`,
        osNumber: 10,
        customerId,
        equipmentType: "CELULAR",
        reportedDefect: "Bateria viciada",
        laborCost: 100,
        discount: 20,
        totalAmount: 80,
        status: "EM_REPARO",
      },
    });
    const res1 = reserveTechnicalPartForOrder(
      os1.id,
      {
        technicalPartId: peca.id,
        technicalPartVersion: peca.version,
        quantity: 2,
        unitPrice: 150,
        confirmReplaceLegacyPartsCost: false,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    );
    assert.equal(res1.totals.partsCost, 300);
    assert.equal(res1.totals.totalAmount, 380);

    markServiceOrderReadyAndConsumeTechnicalParts(
      os1.id,
      {
        expectedCurrentStatus: "EM_REPARO",
        confirmation: true,
        technicianUserId: tecA.id,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    );

    // Alterar o percentual no cadastro do técnico após PRONTO não pode alterar o snapshot da OS 1.
    await prisma.systemUser.update({
      where: { id: tecA.id },
      data: { profitSharePercent: 10 },
    });

    // OS 2 (Bruno, 15%): 1 peça (venda 150, custo 75.50) + mão de obra 50 = total 200.
    // Lucro = 200 - 75.50 = 124.50. Comissão Bruno = 124.50 * 15% = 18.68. Lucro loja = 105.82.
    const pecaAtual = (await prisma.technicalPart.findUniqueOrThrow({ where: { id: peca.id } })).version;
    const os2 = await prisma.serviceOrder.create({
      data: {
        id: `os2-${randomUUID()}`,
        osNumber: 11,
        customerId,
        equipmentType: "CELULAR",
        reportedDefect: "Troca bateria",
        laborCost: 50,
        discount: 0,
        totalAmount: 50,
        status: "EM_REPARO",
      },
    });
    reserveTechnicalPartForOrder(
      os2.id,
      {
        technicalPartId: peca.id,
        technicalPartVersion: pecaAtual,
        quantity: 1,
        unitPrice: 150,
        confirmReplaceLegacyPartsCost: false,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    );
    markServiceOrderReadyAndConsumeTechnicalParts(
      os2.id,
      {
        expectedCurrentStatus: "EM_REPARO",
        confirmation: true,
        technicianUserId: tecB.id,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    );

    // OS 3 (Caio sem comissão habilitada): mão de obra 100, sem peças -> lucro 100, comissão 0.
    const os3 = await prisma.serviceOrder.create({
      data: {
        id: `os3-${randomUUID()}`,
        osNumber: 12,
        customerId,
        equipmentType: "NOTEBOOK",
        reportedDefect: "Formatação",
        laborCost: 100,
        discount: 0,
        totalAmount: 100,
        status: "EM_REPARO",
      },
    });
    markServiceOrderReadyAndConsumeTechnicalParts(
      os3.id,
      {
        expectedCurrentStatus: "EM_REPARO",
        confirmation: true,
        technicianUserId: tecSemComissao.id,
      },
      {
        operatorId: adminId,
        operatorName: "Admin Teste",
        canViewFinancialData: true,
        idempotencyKey: randomUUID(),
      },
    );

    const respRelatorio = await relatoriosRoute.GET(
      new Request("http://localhost:3000/api/relatorios"),
    );
    assert.equal(respRelatorio.status, 200);
    const relatorio = await respRelatorio.json();

    // Totais: receitaLiquida = 380 + 200 + 100 = 680; custoPecas = 151 + 75.50 = 226.50; lucroBruto = 453.50.
    assert.equal(relatorio.resumo.receitaLiquida, 680);
    assert.equal(relatorio.resumo.custoPecas, 226.5);
    assert.equal(relatorio.resumo.lucroBruto, 453.5);
    // Comissões: 68.70 + 18.68 + 0 = 87.38; Lucro loja: 160.30 + 105.82 + 100 = 366.12.
    assert.equal(relatorio.resumo.participacaoTecnicos, 87.38);
    assert.equal(relatorio.resumo.lucroLoja, 366.12);

    const ana = relatorio.tecnicosFinanceiros.find(
      (t: Record<string, unknown>) => t.technicianKey === tecA.id,
    );
    const bruno = relatorio.tecnicosFinanceiros.find(
      (t: Record<string, unknown>) => t.technicianKey === tecB.id,
    );
    const caio = relatorio.tecnicosFinanceiros.find(
      (t: Record<string, unknown>) => t.technicianKey === tecSemComissao.id,
    );

    assert.equal(ana.grossProfitGenerated, 229);
    assert.equal(ana.technicianProfitShare, 68.7);
    assert.equal(ana.storeProfit, 160.3);

    assert.equal(bruno.grossProfitGenerated, 124.5);
    assert.equal(bruno.technicianProfitShare, 18.68);
    assert.equal(bruno.storeProfit, 105.82);

    assert.equal(caio.grossProfitGenerated, 100);
    assert.equal(caio.technicianProfitShare, 0);
    assert.equal(caio.storeProfit, 100);
  });
});
