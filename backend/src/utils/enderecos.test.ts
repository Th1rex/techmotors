/**
 * utils/enderecos: lista das 27 UFs e validação da sigla (maiúsculas, espaços, valores inválidos).
 */
import { describe, expect, it } from 'vitest';

import { UFS_BRASIL, normalizarUf, ufValida } from './enderecos';

describe('UFS_BRASIL', () => {
  it('tem as 27 siglas, sem repetição', () => {
    expect(UFS_BRASIL).toHaveLength(27);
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
