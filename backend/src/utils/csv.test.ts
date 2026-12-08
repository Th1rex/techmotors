/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de unidade: testa as funções de um único arquivo (o de mesmo nome, sem o .test),
 * sem banco de dados e sem servidor.
 */

/**
 * utils/csv: aspas e escape dos campos e neutralização de fórmulas (=, +, - e @) em células de texto.
 */
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { describe, expect, it } from 'vitest';

import { gerarCsv } from './csv';

describe('gerarCsv', () => {
  it('quotes fields, escapes quotes, and preserves empty values', () => {
    expect(gerarCsv(['Nome', 'Observação', 'Valor'], [['Oficina', 'Revisão "completa"', null]])).toBe(
      '"Nome";"Observação";"Valor"\r\n"Oficina";"Revisão ""completa""";""'
    );
  });

  it('neutralizes spreadsheet formulas in untrusted text cells', () => {
    expect(gerarCsv(['Texto', 'Número'], [['=1+1', -12]])).toBe('"Texto";"Número"\r\n"\'=1+1";"-12"');
  });
});
