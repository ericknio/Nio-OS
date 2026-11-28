/**
 * @file route.ts
 * @description Endpoint para identificação da sessão do usuário atual e.
 * Utilizado pelos componentes de UI (AuthGuard, UsuarioLogadoBox) para carregar o perfil logado.
 */

import { NextResponse } from "next/server";
import { obterUsuarioLogado } from "@/lib/authSistema";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Retorna os dados do usuário autenticado a partir do cookie de sessão.
 * Se o cookie for inexistente ou inválido, retorna autenticado: false com status 200 para tratamento
 * suave no frontend.
 *
 * @returns JSON com dados do usuário e flag de autenticação
 */
export async function GET() {
  try {
    const usuario = await obterUsuarioLogado();

    if (!usuario) {
      return NextResponse.json(
        {
          autenticado: false,
          usuario: null,
        },
        {
          headers: {
            "Cache-Control": "no-store",
          },
        }
      );
    }

    return NextResponse.json(
      {
        autenticado: true,
        usuario,
      },
      {
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  } catch (error) {
    console.error("Erro ao buscar usuário logado:", error);

    return NextResponse.json(
      { message: "Erro ao buscar usuário logado." },
      {
        status: 500,
        headers: {
          "Cache-Control": "no-store",
        },
      }
    );
  }
}
