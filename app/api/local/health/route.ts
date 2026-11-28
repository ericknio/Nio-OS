/**
 * @file route.ts
 * @description Endpoint de Health Check e identidade criptográfica do servidor local Nio-OS.
 * Usado na descoberta de instâncias locais em rede (LAN), fornecendo o fingerprint do servidor derivado
 * de AUTH_SECRET, e versão de protocolo.
 */

import { createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Versão do protocolo de comunicação de rede local do Nio-OS. */
const PROTOCOL_VERSION = 1;

/** Contexto fixo para derivação da identidade única da instância servidora. */
const IDENTITY_CONTEXT = "nio-os-server-identity-v1";

/**
 * Calcula a identidade criptográfica do servidor local via HMAC-SHA256 sobre AUTH_SECRET.
 * @returns Hash hexadecimal único do servidor ou vazio se secret indisponível
 */
function serverIdentity() {
  const secret = String(process.env.AUTH_SECRET || "").trim();

  if (secret.length < 32) return "";

  return createHmac("sha256", secret)
    .update(IDENTITY_CONTEXT)
    .digest("hex");
}

/**
 * Retorna o status de integridade (Health), identidade única e timestamp do servidor local.
 * 
 * @param request - Requisição HTTP recebida
 * @returns JSON com telemetria do servidor local ou status 503 caso AUTH_SECRET não esteja configurado
 */
export async function GET(request: Request) {
  const identity = serverIdentity();
  const url = new URL(request.url);

  if (!identity) {
    return NextResponse.json(
      {
        ok: false,
        app: "Nio-OS",
        service: "nio-os-local-server",
        mode: "server",
        protocolVersion: PROTOCOL_VERSION,
        code: "SERVER_IDENTITY_UNAVAILABLE",
      },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      app: "Nio-OS",
      service: "nio-os-local-server",
      mode: "server",
      protocolVersion: PROTOCOL_VERSION,
      identity,
      // Clientes LAN <= 0.1.4 recusam servidor sem este campo.
      licenseActive: true,
      origin: url.origin,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
