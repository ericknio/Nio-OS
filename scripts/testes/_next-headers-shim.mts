/**
 * @file scripts/testes/_next-headers-shim.mts
 * @description Simulação mínima de `next/headers` para executar Route Handlers do Next.js
 * diretamente no test runner nativo do Node.js sem subir servidor HTTP.
 */

type CookieRecord = { name: string; value: string };

const globalScope = globalThis as typeof globalThis & {
  __NIO_TEST_COOKIES__?: Record<string, string>;
  __NIO_TEST_HEADERS__?: Record<string, string>;
};

/**
 * Retorna uma interface compatível com `cookies()` do Next.js lendo do escopo global de teste.
 *
 * @returns Objeto com método `get(name)` para leitura do cookie de sessão de teste.
 */
export async function cookies() {
  const store = globalScope.__NIO_TEST_COOKIES__ ?? {};
  return {
    get(name: string): CookieRecord | undefined {
      const value = store[name];
      return typeof value === "string" ? { name, value } : undefined;
    },
    getAll(): CookieRecord[] {
      return Object.entries(store).map(([name, value]) => ({ name, value }));
    },
    has(name: string): boolean {
      return typeof store[name] === "string";
    },
  };
}

/**
 * Retorna uma interface mínima compatível com `headers()` do Next.js para testes unitários.
 *
 * @returns Instância de `Headers` preenchida com os cabeçalhos simulados do teste.
 */
export async function headers() {
  return new Headers(globalScope.__NIO_TEST_HEADERS__ ?? {});
}
