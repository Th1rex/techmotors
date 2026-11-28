/**
 * oficina.service: bloqueios de datas (grava início e fim válidos no formato do datetime-local e
 * recusa com 422 fim anterior ou igual ao início).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { beforeAll, describe, expect, it } from 'vitest';

// Banco temporário com o seed padrão: o teste nunca toca no banco local.
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-oficina-'));

const OFICINA = 5; // JM Auto Centro (seed)

let db: any;
let oficinaService: typeof import('../src/services/oficina.service');
let AppError: typeof import('../src/errors/AppError').AppError;

function erroDe(fn: () => unknown): any {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('A função deveria ter lançado um erro.');
}

function totalDeBloqueios(): number {
  return db.prepare('SELECT COUNT(*) AS c FROM bloqueios WHERE oficina_id=?').get(OFICINA).c;
}

beforeAll(async () => {
  process.env.DB_PATH = path.join(pastaTeste, 'techmotors.db');
  const database = await import('../src/config/database');
  database.initDatabase();
  db = database.default;
  oficinaService = await import('../src/services/oficina.service');
  AppError = (await import('../src/errors/AppError')).AppError;
});

describe('bloqueios de datas', () => {
  it('grava bloqueio com início e fim válidos (formato do datetime-local)', () => {
    const antes = totalDeBloqueios();
    oficinaService.criarBloqueio(OFICINA, {
      data_inicio: '2026-12-24T12:00',
      data_fim: '2026-12-26T08:00',
      motivo: 'Natal',
    });
    oficinaService.criarBloqueio(OFICINA, { data_inicio: '2026-12-31 08:00:00', data_fim: '2026-12-31 18:00:00' });
    expect(totalDeBloqueios()).toBe(antes + 2);
  });

  it.each([
    ['sem datas', undefined, undefined],
    ['texto vazio', '', ''],
    ['só a data, sem hora', '2026-12-24', '2026-12-25'],
    ['formato brasileiro', '24/12/2026 08:00', '25/12/2026 08:00'],
    ['mês inexistente', '2026-13-01T08:00', '2026-13-02T08:00'],
    ['dia inexistente', '2026-02-30T08:00', '2026-03-01T08:00'],
    ['hora inexistente', '2026-12-24T25:00', '2026-12-25T08:00'],
    ['data que não é texto', 20261224, 20261225],
  ])('recusa com 422: %s', (_caso, data_inicio, data_fim) => {
    const antes = totalDeBloqueios();
    const erro = erroDe(() => oficinaService.criarBloqueio(OFICINA, { data_inicio, data_fim } as any));
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(422);
    expect(totalDeBloqueios()).toBe(antes);
  });

  it('recusa com 422 fim antes do início ou igual a ele', () => {
    for (const data_fim of ['2026-12-24T07:59', '2026-12-24T08:00']) {
      const erro = erroDe(() => oficinaService.criarBloqueio(OFICINA, { data_inicio: '2026-12-24T08:00', data_fim }));
      expect(erro.status).toBe(422);
      expect(erro.message).toBe('O fim do bloqueio deve ser depois do início.');
    }
  });
});
