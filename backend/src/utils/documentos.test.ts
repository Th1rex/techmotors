/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de unidade: testa as funções de um único arquivo (o de mesmo nome, sem o .test),
 * sem banco de dados e sem servidor.
 */

/**
 * utils/documentos: validação de CPF e de CNPJ (numérico e alfanumérico), formatação dos documentos e
 * máscara do CPF exibido na ordem de serviço.
 */
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { describe, expect, it } from 'vitest';

import {
  cnpjValido,
  cpfValido,
  formatarCpf,
  formatarCnpj,
  mascararCpf,
  normalizarCpf,
  normalizarCnpj,
} from './documentos';

describe('validação de CPF', () => {
  it('aceita CPF válido com e sem máscara', () => {
    expect(cpfValido('529.982.247-25')).toBe(true);
    expect(cpfValido('52998224725')).toBe(true);
  });

  it('rejeita dígitos verificadores incorretos e sequências repetidas', () => {
    expect(cpfValido('529.982.247-24')).toBe(false);
    expect(cpfValido('111.111.111-11')).toBe(false);
  });
});

describe('validação de CNPJ', () => {
  it('aceita CNPJ numérico válido com e sem máscara', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true);
    expect(cnpjValido('11222333000181')).toBe(true);
  });

  it('aceita CNPJ alfanumérico com dígitos verificadores válidos', () => {
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true);
  });

  it('rejeita dígitos verificadores incorretos e sequências repetidas', () => {
    expect(cnpjValido('11.222.333/0001-80')).toBe(false);
    expect(cnpjValido('11.111.111/1111-11')).toBe(false);
  });
});

describe('formatação de documentos', () => {
  it('formata CPF e CNPJ sem remover letras válidas do CNPJ', () => {
    expect(formatarCpf('52998224725')).toBe('529.982.247-25');
    expect(formatarCnpj('12abc34501de35')).toBe('12.ABC.345/01DE-35');
    expect(normalizarCpf('52998224725')).toBe('529.982.247-25');
    expect(normalizarCnpj('12abc34501de35')).toBe('12.ABC.345/01DE-35');
  });

  it('mascara o CPF deixando visíveis apenas os dígitos centrais', () => {
    expect(mascararCpf('529.982.247-25')).toBe('***.982.247-**');
    expect(mascararCpf('52998224725')).toBe('***.982.247-**');
    expect(mascararCpf('123')).toBe('');
  });
});
