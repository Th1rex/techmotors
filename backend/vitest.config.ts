/*
 * O QUE É ESTE ARQUIVO
 * Arquivo de configuração escrito em TypeScript (.ts). O Vitest é a ferramenta que executa os testes
 * automatizados (npm test). "export default" entrega o objeto de configuração que o Vitest lê ao iniciar.
 */

/**
 * Configuração do Vitest (npm test): roda os arquivos *.test.ts de src/ e de tests/ em ambiente Node.
 */
import path from 'path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  // resolve: como encontrar os módulos usados nos imports.
  resolve: {
    // O Vitest 1.x não resolve node:sqlite; o alias carrega o módulo real (ver tests/node-sqlite.ts).
    alias: { 'node:sqlite': path.resolve(__dirname, 'tests/node-sqlite.ts') },
  },
  test: {
    // globals: permite usar describe, it e expect sem importá-los. environment node: os testes rodam no Node, sem navegador.
    globals: true,
    environment: 'node',
    // Quais arquivos são testes: os *.test.ts de src/ (funções puras) e de tests/ (services e API).
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Define NODE_ENV=test e um JWT_SECRET de teste antes de cada arquivo.
    setupFiles: ['./tests/setup.ts'],
  },
});
