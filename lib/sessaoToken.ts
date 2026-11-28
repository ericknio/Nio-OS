/**
 * @file lib/sessaoToken.ts
 * @description Token de sessão assinado (HMAC-SHA256) sem dependências de next/headers ou prisma,
 * para ser usado tanto pelo proxy.ts (runtime Node.js) quanto por lib/authSistema.ts.
 */

import crypto from "crypto";
import fs from "fs";
import path from "path";
import { raizDadosRuntime } from "./runtimeStorage.ts";

/**
 * Nome do cookie HTTP-only que armazena o token assinado da sessão.
 */
export const COOKIE_NAME = "nio_os_session";

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;
const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_SECONDS * 1000;

function base64Url(input: Buffer | string) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

let cachedSessionSecret: string | null = null;

function sessionSecret() {
  if (cachedSessionSecret) return cachedSessionSecret;

  const envSecret = String(process.env.AUTH_SECRET || "").trim();
  const isDefaultHardcoded =
    envSecret === "nio-os-auth-local-2026-trocar-na-versao-final" ||
    envSecret === "nio-os-dev-secret-change-this";

  if (envSecret.length >= 32 && !isDefaultHardcoded) {
    cachedSessionSecret = envSecret;
    return cachedSessionSecret;
  }

  try {
    const secretFile = path.join(raizDadosRuntime(), "auth-session.key");
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, "utf8").trim();
      if (saved.length >= 32) {
        cachedSessionSecret = saved;
        return cachedSessionSecret;
      }
    }
    const generated = crypto.randomBytes(32).toString("hex");
    fs.mkdirSync(path.dirname(secretFile), { recursive: true });
    fs.writeFileSync(secretFile, generated, "utf8");
    cachedSessionSecret = generated;
    return cachedSessionSecret;
  } catch {
    cachedSessionSecret = crypto.randomBytes(32).toString("hex");
    return cachedSessionSecret;
  }
}

function assinar(valor: string) {
  return crypto
    .createHmac("sha256", sessionSecret())
    .update(valor)
    .digest("base64url");
}

function compararTextoSeguro(a: string, b: string) {
  const bufferA = Buffer.from(a);
  const bufferB = Buffer.from(b);

  if (bufferA.length !== bufferB.length) return false;

  return crypto.timingSafeEqual(bufferA, bufferB);
}

/**
 * Gera um token de sessão assinado contendo o ID do usuário e timestamp de emissão.
 *
 * @param userId ID do usuário autenticado.
 * @returns Token no formato "payloadBase64.assinaturaHmac".
 */
export function criarTokenSessao(userId: string) {
  const payload = {
    userId,
    iat: Date.now(),
  };

  const payloadBase64 = base64Url(JSON.stringify(payload));
  const assinatura = assinar(payloadBase64);

  return `${payloadBase64}.${assinatura}`;
}

/**
 * Decodifica e valida a assinatura criptográfica de um token de sessão.
 * Checa expiração e tolerância de clock skew (+5 min).
 *
 * @param token String do token recebido via cookie.
 * @returns Objeto com `userId` se válido, ou `null` se inválido/expirado.
 */
export function lerTokenSessao(token?: string | null) {
  if (!token) return null;

  const [payloadBase64, assinatura] = token.split(".");

  if (!payloadBase64 || !assinatura) return null;

  const assinaturaEsperada = assinar(payloadBase64);

  if (!compararTextoSeguro(assinatura, assinaturaEsperada)) return null;

  try {
    const payload = JSON.parse(
      Buffer.from(payloadBase64, "base64url").toString("utf8")
    );

    if (!payload?.userId) return null;

    const criadoEm = Number(payload.iat);

    if (!Number.isFinite(criadoEm)) return null;

    const agora = Date.now();

    if (criadoEm > agora + 1000 * 60 * 5) return null;
    if (agora - criadoEm > SESSION_MAX_AGE_MS) return null;

    return {
      userId: String(payload.userId),
    };
  } catch {
    return null;
  }
}
