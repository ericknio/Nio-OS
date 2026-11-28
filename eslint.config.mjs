import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // cloud-dashboard tem eslint próprio; release/ é saída do electron-builder.
    "cloud-dashboard/**",
    "release/**",
  ]),
  // Scripts Node e processo do Electron são CommonJS: require é o correto ali.
  {
    files: ["**/*.cjs", "scripts/**/*.js", "desktop/**/*.js"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
]);

export default eslintConfig;
