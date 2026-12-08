/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de unidade: testa as funções de um único arquivo (o de mesmo nome, sem o .test),
 * sem banco de dados e sem servidor.
 */

/**
 * utils/enderecos: lista das 27 UFs e validação da sigla (maiúsculas, espaços, valores inválidos).
 */
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { describe, expect, it } from 'vitest';

import { UFS_BRASIL, normalizarUf, ufValida } from './enderecos';

describe('UFS_BRASIL', () => {
  it('tem as 27 siglas, sem repetição', () => {
    expect(UFS_BRASIL).toHaveLength(27);
    // Set guarda valores sem repetição: se ele continuar com 27 itens, nenhuma sigla aparece duas vezes.
    expect(new Set(UFS_BRASIL).size).toBe(27);
    expect(UFS_BRASIL).toContain('DF');
  });
});

describe('ufValida', () => {
  it('aceita as siglas oficiais, inclusive em minúsculas ou com espaços', () => {
    expect(ufValida('DF')).toBe(true);
    expect(ufValida(' sp ')).toBe(true);
    expect(normalizarUf(' go ')).toBe('GO');
  });

  it('recusa sigla inexistente, incompleta, vazia ou que não seja texto', () => {
    for (const valor of ['XX', 'D', 'DFF', '', undefined, null, 12]) {
      expect(ufValida(valor)).toBe(false);
    }
  });
});
