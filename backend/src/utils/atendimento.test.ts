/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de unidade: testa as funções de um único arquivo (o de mesmo nome, sem o .test),
 * sem banco de dados e sem servidor.
 */

/**
 * utils/atendimento: transições permitidas (TRANSICOES_ATENDIMENTO), validação e normalização dos itens
 * da OS, limites dos textos do registro e totais calculados em centavos, sem cobrar peças retiradas.
 */
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { describe, expect, it } from 'vitest';

import {
  calcularTotaisAtendimento,
  obterTransicaoAtendimento,
  validarItemAtendimento,
  validarRegistroAtendimento,
} from './atendimento';

describe('fluxo de atendimento', () => {
  it('só permite avançar a partir das etapas previstas', () => {
    expect(obterTransicaoAtendimento('iniciar')).toEqual({ de: ['confirmado'], para: 'em_andamento' });
    expect(obterTransicaoAtendimento('concluir')?.de).toEqual(['em_andamento']);
    expect(obterTransicaoAtendimento('cancelar')?.de).toEqual(['confirmado', 'em_andamento']);
  });

  it('rejeita ações desconhecidas, inclusive nomes herdados de Object', () => {
    expect(obterTransicaoAtendimento('apagar')).toBeNull();
    // "constructor" existe em todo objeto do JavaScript; o teste garante que ele não é aceito como ação.
    expect(obterTransicaoAtendimento('constructor')).toBeNull();
    expect(obterTransicaoAtendimento(undefined)).toBeNull();
  });
});

describe('validação de itens do atendimento', () => {
  it('normaliza produto com quantidade fracionada, código e valor', () => {
    expect(
      validarItemAtendimento({
        tipo: 'produto',
        codigo: ' 5W30 ',
        descricao: ' Óleo do motor 5W30 ',
        quantidade: '3.5',
        unidade: 'L',
        valor_unitario: '58.5',
      })
    ).toEqual({
      dados: {
        tipo: 'produto',
        codigo: '5W30',
        descricao: 'Óleo do motor 5W30',
        quantidade: 3.5,
        unidade: 'L',
        valor_unitario: 58.5,
      },
    });
  });

  it('usa "un" como unidade padrão e descarta o valor de peça retirada', () => {
    expect(
      validarItemAtendimento({
        tipo: 'peca_retirada',
        descricao: 'Filtro de óleo usado',
        quantidade: 1,
        valor_unitario: 35,
      })
    ).toEqual({
      dados: {
        tipo: 'peca_retirada',
        codigo: null,
        descricao: 'Filtro de óleo usado',
        quantidade: 1,
        unidade: 'un',
        valor_unitario: null,
      },
    });
  });

  it('rejeita tipo, descrição, quantidade, unidade e valor inválidos', () => {
    const base = { tipo: 'peca_instalada', descricao: 'Filtro de ar', quantidade: 1 };
    expect(validarItemAtendimento({ ...base, tipo: 'brinde' })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, descricao: '   ' })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, quantidade: 0 })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, quantidade: '' })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, quantidade: 0.001 })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, unidade: 'caixa' })).toHaveProperty('error');
    expect(validarItemAtendimento({ ...base, valor_unitario: -1 })).toHaveProperty('error');
  });
});

describe('registro do atendimento', () => {
  it('apara os textos e grava campo vazio como nulo', () => {
    expect(
      validarRegistroAtendimento({ defeito_reclamado: '  Luz do airbag acesa ', descricao_servicos: '  ' })
    ).toEqual({
      dados: { defeito_reclamado: 'Luz do airbag acesa', descricao_servicos: null },
    });
  });

  it('limita o tamanho dos textos', () => {
    expect(validarRegistroAtendimento({ descricao_servicos: 'x'.repeat(2001) })).toHaveProperty('error');
    expect(validarRegistroAtendimento({ defeito_reclamado: 42 })).toHaveProperty('error');
  });
});

describe('totais da ordem de serviço', () => {
  it('separa peças/produtos e mão de obra, sem cobrar peças retiradas', () => {
    // Mesmos valores do modelo de OS em papel: total de R$ 472,50.
    const itens = [
      { tipo: 'produto', quantidade: 3, valor_unitario: 58.5 },
      { tipo: 'peca_instalada', quantidade: 1, valor_unitario: 35 },
      { tipo: 'peca_instalada', quantidade: 1, valor_unitario: 36 },
      { tipo: 'produto', quantidade: 3, valor_unitario: 2 },
      { tipo: 'peca_retirada', quantidade: 1, valor_unitario: null },
      { tipo: 'mao_de_obra', quantidade: 1, valor_unitario: 220 },
    ];
    expect(calcularTotaisAtendimento(itens)).toEqual({ pecas_produtos: 252.5, mao_de_obra: 220, geral: 472.5 });
  });

  it('não acumula erro de ponto flutuante e ignora itens sem valor', () => {
    const itens = [
      { tipo: 'produto', quantidade: 1, valor_unitario: 0.1 },
      { tipo: 'produto', quantidade: 1, valor_unitario: 0.2 },
      { tipo: 'mao_de_obra', quantidade: 1, valor_unitario: null },
    ];
    expect(calcularTotaisAtendimento(itens)).toEqual({ pecas_produtos: 0.3, mao_de_obra: 0, geral: 0.3 });
  });
});
