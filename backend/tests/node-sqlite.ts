/*
 * O QUE É ESTE ARQUIVO
 * Arquivo auxiliar dos testes (não contém testes). Só existe para contornar uma limitação do Vitest 1.x,
 * explicada no comentário abaixo.
 */

// O Vitest 1.x remove o prefixo "node:" dos imports e não reconhece módulos nativos
// que só existem com o prefixo (como node:sqlite). O vitest.config.ts aponta
// node:sqlite para este arquivo, que carrega o módulo real pelo require do Node.
import { createRequire } from 'node:module';

// createRequire cria a função require do Node dentro deste módulo; com ela o node:sqlite verdadeiro é carregado.
const sqlite = createRequire(import.meta.url)('node:sqlite');

// Reexporta as mesmas peças que o config/database.ts usa (DatabaseSync e StatementSync).
export const { DatabaseSync, StatementSync } = sqlite;
export default sqlite;
