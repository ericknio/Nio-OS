/**
 * @file lib/authSistema.ts
 * @description Módulo central de criptografia, hash de senhas e gerenciamento de sessões do Nio-OS.
 * 
 * Funcionalidades de Segurança:
 * - Hashing de senhas seguro utilizando PBKDF2 com salt aleatório (100.000 iterações de SHA-512).
 * - Verificação de senhas e assinaturas em tempo constante (`timingSafeEqual`) contra ataques de temporização (timing attacks).
 * - Emissão de tokens de sessão compactos e assinados com HMAC-SHA256 (`COOKIE_NAME = "nio_os_session"`).
 * - Gestão de cookies HTTP-only seguros para terminais locais e suporte futuro a HTTPS.
 * - Resolução do usuário logado diretamente pelo banco de dados com suas respectivas permissões.
 */

import crypto from "crypto";
import { cookies } from "next/headers";
import { SystemUserRole, SystemUserStatus } from "@prisma/client";
import { TODAS_PERMISSOES } from "@/lib/permissoesSistema";
import { prisma } from "@/lib/prisma";
import {
  COOKIE_NAME,
  SESSION_MAX_AGE_SECONDS,
  criarTokenSessao,
  lerTokenSessao,
} from "@/lib/sessaoToken";

export { COOKIE_NAME, criarTokenSessao, lerTokenSessao };

function variavelBooleana(valor: string | undefined, fallback: boolean) {
  const texto = String(valor || "").trim().toLowerCase();

  if (!texto) return fallback;

  return ["1", "true", "sim", "s", "yes", "y"].includes(texto);
}

function cookieSeguro() {
  // Em instalação local/LAN o Next roda em production, mas o acesso é por HTTP/IP.
  // COOKIE_SECURE=true fica reservado para implantação futura com HTTPS.
  return variavelBooleana(process.env.COOKIE_SECURE, false);
}


/**
 * Cria um hash criptográfico seguro para a senha informada utilizando PBKDF2 com salt aleatório de 16 bytes.
 * 
 * @param senha Senha em texto puro a ser criptografada.
 * @returns String formatada no padrão "salt:hashHex" para persistência no banco.
 */
export function criarHashSenha(senha: string) {
  const senhaLimpa = String(senha || "");
  const salt = crypto.randomBytes(16).toString("hex");

  const hash = crypto
    .pbkdf2Sync(senhaLimpa, salt, 100000, 64, "sha512")
    .toString("hex");

  return `${salt}:${hash}`;
}

/**
 * Valida se uma senha informada corresponde ao hash gravado no banco de dados.
 * A comparação é feita em tempo constante (`timingSafeEqual`) para proteção contra timing attacks.
 * 
 * @param senha Senha em texto puro fornecida na tentativa de login.
 * @param passwordHash Hash "salt:hashHex" armazenado no cadastro do usuário.
 * @returns `true` se a senha conferir, `false` caso contrário.
 */
export function verificarSenha(senha: string, passwordHash: string) {
  const [salt, hashOriginal] = String(passwordHash || "").split(":");

  if (!salt || !hashOriginal) return false;

  const hashTeste = crypto
    .pbkdf2Sync(String(senha || ""), salt, 100000, 64, "sha512")
    .toString("hex");

  const bufferOriginal = Buffer.from(hashOriginal, "hex");
  const bufferTeste = Buffer.from(hashTeste, "hex");

  if (bufferOriginal.length !== bufferTeste.length) return false;

  return crypto.timingSafeEqual(bufferOriginal, bufferTeste);
}

/**
 * Grava o cookie de sessão autenticada com flags de segurança (HttpOnly, SameSite=Lax).
 * 
 * @param userId ID do usuário autenticado no banco.
 */
export async function definirSessaoUsuario(userId: string) {
  const token = criarTokenSessao(userId);
  const cookieStore = await cookies();

  cookieStore.set(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSeguro(),
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/**
 * Remove o cookie de sessão do navegador expirando sua validade (`maxAge: 0`).
 */
export async function limparSessaoUsuario() {
  const cookieStore = await cookies();

  cookieStore.set(COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: cookieSeguro(),
    path: "/",
    maxAge: 0,
  });
}

/**
 * Identifica e carrega os dados do usuário autenticado a partir do cookie HTTP da requisição atual.
 * Verifica no banco se o usuário permanece ativo e carrega sua lista de permissões granulares.
 * 
 * @returns Dados do usuário ativo com suas permissões, ou `null` se não autenticado/inativo.
 */
export async function obterUsuarioLogado() {
  const cookieStore = await cookies();
  const token = cookieStore.get(COOKIE_NAME)?.value;

  const sessao = lerTokenSessao(token);

  if (!sessao) return null;

  const usuario = await prisma.systemUser.findUnique({
    where: {
      id: sessao.userId,
    },
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      role: true,
      status: true,
      lastLoginAt: true,
      createdAt: true,
      permissions: {
        select: {
          key: true,
        },
      },
    },
  });

  if (!usuario || usuario.status !== SystemUserStatus.ATIVO) {
    return null;
  }

  const { permissions, ...dadosUsuario } = usuario;

  const permissoes =
    dadosUsuario.role === SystemUserRole.ADMIN && permissions.length === 0
      ? [...TODAS_PERMISSOES]
      : permissions.map((item) => item.key);

  return {
    ...dadosUsuario,
    permissions: permissoes,
  };
}
