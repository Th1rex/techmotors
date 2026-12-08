/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de integração: usa um banco SQLite de verdade, criado numa pasta temporária com os dados
 * de demonstração (seed), e chama as funções do service diretamente, sem passar pelo HTTP.
 */

/**
 * oficina.service: bloqueios de datas (grava início e fim válidos no formato do datetime-local e
 * recusa com 422 fim anterior ou igual ao início).
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { beforeAll, describe, expect, it } from 'vitest';

// Banco temporário com o seed padrão: o teste nunca toca no banco local.
// mkdtempSync cria uma pasta temporária com nome único (os.tmpdir() é a pasta de temporários do sistema).
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-oficina-'));

const OFICINA = 5; // JM Auto Centro (seed)

let db: any;
// typeof import(...) só descreve o tipo do módulo para o TypeScript; o módulo de verdade é carregado no beforeAll.
let oficinaService: typeof import('../src/services/oficina.service');
let AppError: typeof import('../src/errors/AppError').AppError;

// Auxiliar: executa a função e devolve o erro que ela lançar. Se nenhum erro acontecer, o próprio teste falha.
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

// beforeAll roda uma vez, antes de todos os testes do arquivo. Primeiro aponta DB_PATH para o banco temporário
// e só depois carrega o database com await import(...). Um import no topo do arquivo abriria o banco antes,
// no caminho padrão (o banco local).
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

  // it.each roda o mesmo teste uma vez para cada linha da lista; o %s do título é trocado pelo primeiro valor da linha.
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
