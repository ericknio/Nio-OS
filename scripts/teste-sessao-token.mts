// Uso: node --experimental-strip-types scripts/teste-sessao-token.mts
import assert from "node:assert/strict";

process.env.AUTH_SECRET = "teste-segredo-com-mais-de-32-caracteres-xyz";

const { criarTokenSessao, lerTokenSessao } = await import("../lib/sessaoToken.ts");
const { createHmac } = await import("node:crypto");

const token = criarTokenSessao("u1");
assert.deepEqual(lerTokenSessao(token), { userId: "u1" });

const [payload, assinatura] = token.split(".");
assert.equal(lerTokenSessao(`${payload}.${assinatura.slice(0, -2)}AA`), null);

// iat expirado, mas com assinatura válida: só o prazo deve rejeitar
const velho = Buffer.from(
  JSON.stringify({ userId: "u1", iat: Date.now() - 31 * 24 * 3600 * 1000 })
).toString("base64url");
const assVelho = createHmac("sha256", process.env.AUTH_SECRET).update(velho).digest("base64url");
assert.equal(lerTokenSessao(`${velho}.${assVelho}`), null);

console.log("sessaoToken OK");
