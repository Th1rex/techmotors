/**
 * agendamento.service: agendar em horário livre (com aviso à oficina) e as recusas no servidor (dados
 * incompletos, veículo de outro cliente, 422 fora da disponibilidade, data bloqueada ou passada, 409 por
 * horário ocupado ou sobreposto), cancelamento pelo cliente e reagendamento do horário liberado por
 * cancelamento ou recusa, com o banco ainda barrando dois agendamentos ativos no mesmo horário.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { beforeAll, describe, expect, it } from 'vitest';

// Banco temporário com o seed padrão: o teste nunca toca no banco local.
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-agendamento-'));

const OFICINA = 5; // JM Auto Centro (seed)
const CLIENTE = 2; // João Silva, dono dos veículos 1 e 2
const VEICULO = 1;

let db: any;
let agendamentoService: typeof import('../src/services/agendamento.service');
let AppError: typeof import('../src/errors/AppError').AppError;
let servicoId: number; // serviço de 40 minutos da oficina
let servicoLongoId: number; // serviço de 90 minutos da oficina

// Data local daqui a N dias (AAAA-MM-DD). Cada teste usa um dia diferente para não interferir nos outros.
function dataDaqui(dias: number): string {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function erroDe(fn: () => unknown): any {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('A função deveria ter lançado um erro.');
}

function criarAgendamento(status: string, data: string, hora = '09:00'): number {
  return Number(
    db
      .prepare(
        `INSERT INTO agendamentos (cliente_id, oficina_id, veiculo_id, servico_id, data_hora, duracao_minutos, status)
         VALUES (?, ?, ?, ?, ?, 60, ?)`
      )
      .run(CLIENTE, OFICINA, VEICULO, servicoId, `${data} ${hora}:00`, status).lastInsertRowid
  );
}

function dadosAgendamento(data: string, hora: string, extras: Record<string, unknown> = {}) {
  return { oficina_id: OFICINA, servico_ids: [servicoId], data, hora, veiculo_id: VEICULO, ...extras };
}

beforeAll(async () => {
  process.env.DB_PATH = path.join(pastaTeste, 'techmotors.db');
  const database = await import('../src/config/database');
  database.initDatabase();
  db = database.default;
  agendamentoService = await import('../src/services/agendamento.service');
  AppError = (await import('../src/errors/AppError')).AppError;

  servicoId = db
    .prepare('SELECT servico_id FROM oficina_servicos WHERE oficina_id=? AND duracao_minutos=40')
    .get(OFICINA).servico_id;
  servicoLongoId = db
    .prepare('SELECT servico_id FROM oficina_servicos WHERE oficina_id=? AND duracao_minutos=90')
    .get(OFICINA).servico_id;

  // A oficina passa a atender todos os dias das 08:00 às 18:00, para o teste não depender do dia da semana.
  db.prepare('DELETE FROM disponibilidade WHERE oficina_id=?').run(OFICINA);
  for (let dia = 0; dia <= 6; dia++) {
    db.prepare(
      "INSERT INTO disponibilidade (oficina_id, dia_semana, hora_inicio, hora_fim) VALUES (?, ?, '08:00', '18:00')"
    ).run(OFICINA, dia);
  }
});

describe('agendar', () => {
  it('agenda em horário livre, avisa a oficina e tira o horário da lista', () => {
    const data = dataDaqui(3);
    expect(agendamentoService.listarHorariosLivres(OFICINA, data, 60)).toContain('10:00');

    const id = agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00'));

    const agendamento = db.prepare('SELECT * FROM agendamentos WHERE id=?').get(id);
    expect(agendamento).toMatchObject({ status: 'solicitado', data_hora: `${data} 10:00:00`, veiculo_id: VEICULO });
    const aviso = db
      .prepare("SELECT mensagem FROM notificacoes WHERE usuario_id=? AND tipo='novo_agendamento' ORDER BY id DESC")
      .get(OFICINA);
    expect(aviso.mensagem).toContain(`${data} às 10:00`);
    expect(agendamentoService.listarHorariosLivres(OFICINA, data, 60)).not.toContain('10:00');
  });

  it('recusa dados incompletos e oficina inexistente', () => {
    expect(erroDe(() => agendamentoService.agendar(CLIENTE, { oficina_id: OFICINA })).status).toBe(400);
    const erro = erroDe(() =>
      agendamentoService.agendar(CLIENTE, dadosAgendamento(dataDaqui(3), '11:00', { oficina_id: 999 }))
    );
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(404);
  });

  it('recusa veículo de outro cliente', () => {
    const data = dataDaqui(9);
    const veiculoDaMaria = 3; // seed: veículo do cliente 3
    const erro = erroDe(() =>
      agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00', { veiculo_id: veiculoDaMaria }))
    );
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(404);
    expect(erro.message).toBe('Veículo não encontrado.');
    const agendamentosComVeiculoAlheio = db
      .prepare('SELECT COUNT(*) AS c FROM agendamentos WHERE veiculo_id=? AND cliente_id=?')
      .get(veiculoDaMaria, CLIENTE).c;
    expect(agendamentosComVeiculoAlheio).toBe(0);
  });

  it('recusa com 422 horário fora da disponibilidade da oficina', () => {
    const data = dataDaqui(6);
    for (const hora of ['07:00', '18:00', '10:30']) {
      const erro = erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, hora)));
      expect(erro).toBeInstanceOf(AppError);
      expect(erro.status).toBe(422);
    }
    // Serviço de 90 minutos às 17:00 terminaria depois do fechamento (18:00).
    const naoCabe = erroDe(() =>
      agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '17:00', { servico_ids: [servicoLongoId] }))
    );
    expect(naoCabe.status).toBe(422);
  });

  it('recusa com 422 data bloqueada pela oficina e data passada', () => {
    const data = dataDaqui(7);
    db.prepare('INSERT INTO bloqueios (oficina_id, data_inicio, data_fim, motivo) VALUES (?, ?, ?, ?)').run(
      OFICINA,
      `${data}T00:00`,
      `${data}T23:59`,
      'Feriado'
    );
    expect(erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00'))).status).toBe(422);
    expect(erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(dataDaqui(-1), '10:00'))).status).toBe(
      422
    );
  });

  it('recusa com 409 horário já ocupado, inclusive por sobreposição com outro agendamento', () => {
    const data = dataDaqui(8);
    criarAgendamento('confirmado', data, '10:00'); // ocupa 10:00–11:00

    const mesmoHorario = erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00')));
    expect(mesmoHorario).toBeInstanceOf(AppError);
    expect(mesmoHorario.status).toBe(409);
    // 09:00 com 90 minutos vai até 10:30 e invade o agendamento das 10:00.
    const sobreposto = erroDe(() =>
      agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '09:00', { servico_ids: [servicoLongoId] }))
    );
    expect(sobreposto.status).toBe(409);
  });
});

describe('cancelar pelo cliente', () => {
  it('só cancela agendamentos solicitados ou confirmados', () => {
    const data = dataDaqui(4);
    const solicitado = criarAgendamento('solicitado', data, '08:00');
    const confirmado = criarAgendamento('confirmado', data, '10:00');
    const emAndamento = criarAgendamento('em_andamento', data, '12:00');
    const concluido = criarAgendamento('concluido', data, '14:00');

    agendamentoService.cancelarPeloCliente(CLIENTE, solicitado);
    agendamentoService.cancelarPeloCliente(CLIENTE, confirmado, 'Viajei');

    for (const id of [emAndamento, concluido]) {
      const erro = erroDe(() => agendamentoService.cancelarPeloCliente(CLIENTE, id));
      expect(erro).toBeInstanceOf(AppError);
      expect(erro.status).toBe(400);
    }
    const status = (id: number) =>
      db.prepare('SELECT status, motivo_cancelamento FROM agendamentos WHERE id=?').get(id);
    expect(status(solicitado)).toEqual({ status: 'cancelado', motivo_cancelamento: 'Cancelado pelo cliente' });
    expect(status(confirmado)).toEqual({ status: 'cancelado', motivo_cancelamento: 'Viajei' });
    expect(status(emAndamento).status).toBe('em_andamento');
    expect(status(concluido).status).toBe('concluido');
  });

  it('não cancela agendamento de outro cliente', () => {
    const id = criarAgendamento('solicitado', dataDaqui(5));
    expect(erroDe(() => agendamentoService.cancelarPeloCliente(3, id)).status).toBe(400);
  });
});

describe('horário liberado por cancelamento ou recusa', () => {
  it('cancelar e reagendar o mesmo horário funciona', () => {
    const data = dataDaqui(10);
    const primeiro = agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00'));
    agendamentoService.cancelarPeloCliente(CLIENTE, Number(primeiro));
    expect(agendamentoService.listarHorariosLivres(OFICINA, data, 60)).toContain('10:00');

    const segundo = agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00'));

    const noHorario = db
      .prepare('SELECT id, status FROM agendamentos WHERE oficina_id=? AND data_hora=? ORDER BY id')
      .all(OFICINA, `${data} 10:00:00`);
    expect(noHorario).toEqual([
      { id: Number(primeiro), status: 'cancelado' },
      { id: Number(segundo), status: 'solicitado' },
    ]);
  });

  it('horário de agendamento recusado pela oficina também pode ser reagendado', () => {
    const data = dataDaqui(11);
    criarAgendamento('recusado', data, '14:00');
    expect(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '14:00'))).not.toThrow();
  });

  it('o banco continua impedindo dois agendamentos ativos no mesmo horário', () => {
    const data = dataDaqui(12);
    criarAgendamento('solicitado', data, '15:00');
    expect(() => criarAgendamento('confirmado', data, '15:00')).toThrow(/UNIQUE constraint failed/);
  });
});
