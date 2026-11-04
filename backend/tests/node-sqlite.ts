// O Vitest 1.x remove o prefixo "node:" dos imports e não reconhece módulos nativos
// que só existem com o prefixo (como node:sqlite). O vitest.config.ts aponta
// node:sqlite para este arquivo, que carrega o módulo real pelo require do Node.
import { createRequire } from 'node:module';

const sqlite = createRequire(import.meta.url)('node:sqlite');

export const { DatabaseSync, StatementSync } = sqlite;
export default sqlite;
