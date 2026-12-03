/**
 * utils/datas: datas de calendário no fuso de Brasília mesmo com o processo em UTC (hoje, mês atual,
 * segunda-feira da semana), soma de dias atravessando mês, ano e 29 de fevereiro e o formato dd/mm/aaaa.
 */
import { describe, expect, it } from 'vitest';

import { formatarDataBR, hoje, mesAtual, segundaFeiraDaSemana, somarDias } from './datas';

// Os instantes estão em UTC; Brasília fica 3 horas atrás (UTC-3).
describe('hoje', () => {
  it('usa a data de Brasília mesmo quando em UTC já é o dia seguinte', () => {
    expect(hoje(new Date('2026-11-08T01:30:00Z'))).toBe('2026-11-07'); // 22:30 de 07/11 em Brasília
    expect(hoje(new Date('2026-11-08T03:00:00Z'))).toBe('2026-11-08'); // meia-noite de 08/11
  });
});

describe('mesAtual', () => {
  it('só vira o mês à meia-noite de Brasília', () => {
    expect(mesAtual(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11');
    expect(mesAtual(new Date('2027-01-01T02:59:00Z'))).toBe('2026-12');
    expect(mesAtual(new Date('2027-01-01T03:00:00Z'))).toBe('2027-01');
  });
});

describe('segundaFeiraDaSemana', () => {
  it('domingo à noite em Brasília ainda pertence à semana que começou na segunda anterior', () => {
    expect(segundaFeiraDaSemana(new Date('2026-11-09T01:00:00Z'))).toBe('2026-11-02'); // dom 08/11 22:00
  });

  it('segunda e quarta-feira apontam para a mesma segunda', () => {
    expect(segundaFeiraDaSemana(new Date('2026-11-09T13:00:00Z'))).toBe('2026-11-09');
    expect(segundaFeiraDaSemana(new Date('2026-11-11T13:00:00Z'))).toBe('2026-11-09');
  });

  it('volta para o mês anterior quando a semana começa nele', () => {
    expect(segundaFeiraDaSemana(new Date('2026-12-01T13:00:00Z'))).toBe('2026-11-30');
  });
});

describe('somarDias', () => {
  it('soma dias atravessando mês, ano e 29 de fevereiro', () => {
    expect(somarDias('2026-11-02', 6)).toBe('2026-11-08');
    expect(somarDias('2026-12-28', 6)).toBe('2027-01-03');
    expect(somarDias('2028-02-28', 1)).toBe('2028-02-29');
    expect(somarDias('2026-03-01', -1)).toBe('2026-02-28');
  });
});

describe('formatarDataBR', () => {
  it('converte AAAA-MM-DD para dd/mm/aaaa', () => {
    expect(formatarDataBR('2026-12-08')).toBe('08/12/2026');
  });

  it('acrescenta " às HH:mm" quando há hora, informada à parte ou junto da data', () => {
    expect(formatarDataBR('2026-12-08', '10:00')).toBe('08/12/2026 às 10:00');
    expect(formatarDataBR('2026-12-08 14:30:00')).toBe('08/12/2026 às 14:30');
    expect(formatarDataBR('2026-12-08T09:15')).toBe('08/12/2026 às 09:15');
  });

  it('devolve o texto original quando não é uma data', () => {
    expect(formatarDataBR('amanhã')).toBe('amanhã');
  });
});
