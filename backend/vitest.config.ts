/**
 * Configuração do Vitest (npm test): roda os arquivos *.test.ts de src/ e de tests/ em ambiente Node.
 */
import path from 'path';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // O Vitest 1.x não resolve node:sqlite; o alias carrega o módulo real (ver tests/node-sqlite.ts).
    alias: { 'node:sqlite': path.resolve(__dirname, 'tests/node-sqlite.ts') },
  },
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.test.ts', 'tests/**/*.test.ts'],
    // Define NODE_ENV=test e um JWT_SECRET de teste antes de cada arquivo.
    setupFiles: ['./tests/setup.ts'],
  },
});
