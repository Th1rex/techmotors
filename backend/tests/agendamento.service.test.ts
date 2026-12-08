/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de integração: usa um banco SQLite de verdade, criado numa pasta temporária com os dados
 * de demonstração (seed), e chama as funções do service diretamente, sem passar pelo HTTP.
 */

/**
 * agendamento.service: agendar em horário livre (com aviso à oficina e data em dd/mm/aaaa) e as recusas no
 * servidor (cliente sem veículo, dados incompletos, veículo de outro cliente, 422 fora da disponibilidade ou
 * data passada, 409 por bloqueio da oficina com o motivo, 409 por horário ocupado ou sobreposto), grade do dia
 * com horários livres, ocupados e bloqueados, calendário do mês com dias bloqueados, cancelamento pelo cliente
 * e reagendamento do horário liberado por cancelamento ou recusa, com o banco ainda barrando dois
 * agendamentos ativos no mesmo horário.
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
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-agendamento-'));

const OFICINA = 5; // JM Auto Centro (seed)
const CLIENTE = 2; // João Silva, dono dos veículos 1 e 2
const VEICULO = 1;

let db: any;
// typeof import(...) só descreve o tipo do módulo para o TypeScript; o módulo de verdade é carregado no beforeAll.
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

// AAAA-MM-DD -> dd/mm/aaaa, como aparece nas mensagens.
function emPortugues(data: string): string {
  return data.split('-').reverse().join('/');
}

function bloquear(inicio: string, fim: string, motivo: string | null) {
  db.prepare('INSERT INTO bloqueios (oficina_id, data_inicio, data_fim, motivo) VALUES (?, ?, ?, ?)').run(
    OFICINA,
    inicio,
    fim,
    motivo
  );
}

// Auxiliar: executa a função e devolve o erro que ela lançar. Se nenhum erro acontecer, o próprio teste falha.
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

// beforeAll roda uma vez, antes de todos os testes do arquivo. Primeiro aponta DB_PATH para o banco temporário
// e só depois carrega o database com await import(...). Um import no topo do arquivo abriria o banco antes,
// no caminho padrão (o banco local).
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
    expect(aviso.mensagem).toContain(`${emPortugues(data)} às 10:00`);
    expect(aviso.mensagem).not.toContain(data);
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

  it('recusa com 400 cliente sem nenhum veículo cadastrado', () => {
    const semVeiculo = Number(
      db
        .prepare(
          "INSERT INTO usuarios (nome, email, senha, tipo) VALUES ('Novo Cliente', 'novo@teste.com', 'x', 'cliente')"
        )
        .run().lastInsertRowid
    );
    db.prepare("INSERT INTO clientes (usuario_id, cpf) VALUES (?, '52998224725')").run(semVeiculo);

    // Mesmo que tente usar o veículo de outro cliente, a resposta é a orientação para cadastrar um veículo.
    const erro = erroDe(() => agendamentoService.agendar(semVeiculo, dadosAgendamento(dataDaqui(9), '10:00')));
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(400);
    expect(erro.message).toBe('Cadastre um veículo antes de agendar um serviço.');
    expect(erro.extras).toEqual({ codigo: 'sem_veiculo' });
  });

  it('recusa com 400 veículo de outro cliente', () => {
    const data = dataDaqui(9);
    const veiculoDaMaria = 3; // seed: veículo do cliente 3
    const erro = erroDe(() =>
      agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00', { veiculo_id: veiculoDaMaria }))
    );
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(400);
    expect(erro.message).toMatch(/Veículo inválido/);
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

  it('recusa com 409 data bloqueada pela oficina, devolvendo o motivo', () => {
    const data = dataDaqui(7);
    bloquear(`${data}T00:00`, `${data}T23:59`, 'Feriado interno');

    const erro = erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00')));
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.status).toBe(409);
    expect(erro.message).toContain(emPortugues(data));
    expect(erro.message).toContain('Feriado interno');
    expect(erro.extras).toEqual({ bloqueado: true, motivo: 'Feriado interno' });
    // Também fora da grade (10:30) a recusa é pelo bloqueio, e nada é gravado.
    expect(erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:30'))).status).toBe(409);
    expect(db.prepare('SELECT COUNT(*) AS c FROM agendamentos WHERE DATE(data_hora)=?').get(data).c).toBe(0);
  });

  it('recusa com 409 horário que invade um bloqueio parcial e aceita o horário fora dele', () => {
    const data = dataDaqui(14);
    bloquear(`${data}T10:30`, `${data}T12:00`, null);

    // 10:00 com 60 minutos termina às 11:00 e invade o bloqueio das 10:30.
    const erro = erroDe(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '10:00')));
    expect(erro.status).toBe(409);
    expect(erro.extras).toEqual({ bloqueado: true, motivo: null });
    expect(erro.message).toContain('dia indisponível');
    expect(() => agendamentoService.agendar(CLIENTE, dadosAgendamento(data, '12:00'))).not.toThrow();
  });

  it('recusa com 422 data passada', () => {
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

describe('grade de horários do dia', () => {
  it('mostra livres, ocupados e bloqueados (com o motivo) sem marcar o dia inteiro', () => {
    const data = dataDaqui(15);
    criarAgendamento('confirmado', data, '15:00');
    bloquear(`${data}T10:30`, `${data}T12:00`, 'Treinamento da equipe');

    const grade = agendamentoService.consultarHorarios(OFICINA, data, 60);
    const situacao = (hora: string) => grade.horarios.find((h) => h.hora === hora);

    expect(grade.expediente).toBe(true);
    expect(grade.bloqueio_dia).toBeNull();
    expect(situacao('09:00')).toEqual({ hora: '09:00', situacao: 'livre', motivo: null });
    expect(situacao('10:00')).toEqual({ hora: '10:00', situacao: 'bloqueado', motivo: 'Treinamento da equipe' });
    expect(situacao('11:00')).toEqual({ hora: '11:00', situacao: 'bloqueado', motivo: 'Treinamento da equipe' });
    expect(situacao('15:00')?.situacao).toBe('ocupado');
    expect(grade.slots).toContain('12:00');
    expect(grade.slots).not.toContain('10:00');
    expect(grade.slots).not.toContain('15:00');
  });

  it('marca o dia inteiro como bloqueado quando o bloqueio cobre todo o expediente', () => {
    const data = dataDaqui(16);
    bloquear(`${data}T08:00`, `${data}T18:00`, 'Feriado interno');

    const grade = agendamentoService.consultarHorarios(OFICINA, data, 60);
    expect(grade.bloqueio_dia).toEqual({ motivo: 'Feriado interno' });
    expect(grade.slots).toEqual([]);
    expect(grade.horarios.every((h) => h.situacao === 'bloqueado')).toBe(true);
  });

  it('recusa data em formato inválido', () => {
    expect(erroDe(() => agendamentoService.consultarHorarios(OFICINA, '10/12/2026', 60)).status).toBe(400);
  });
});

describe('calendário do mês', () => {
  it('pinta como bloqueado o dia que a oficina bloqueou, com o motivo, e deixa os outros livres', () => {
    const data = dataDaqui(17);
    bloquear(`${data}T00:00`, `${data}T23:59`, 'Feriado interno');

    const { mes, dias } = agendamentoService.montarCalendario(OFICINA, data.substring(0, 7));
    expect(mes).toBe(data.substring(0, 7));
    expect(dias.find((d) => d.data === data)).toEqual({ data, situacao: 'bloqueado', motivo: 'Feriado interno' });
    expect(dias.filter((d) => d.situacao === 'bloqueado').map((d) => d.data)).toContain(data);
  });

  it('dia sem expediente sai como fechado e dia anterior a hoje como passado', () => {
    const data = dataDaqui(18);
    const diaDaSemana = new Date(`${data}T12:00:00`).getDay();
    db.prepare('UPDATE disponibilidade SET ativo=0 WHERE oficina_id=? AND dia_semana=?').run(OFICINA, diaDaSemana);
    try {
      const { dias } = agendamentoService.montarCalendario(OFICINA, data.substring(0, 7));
      expect(dias.find((d) => d.data === data)?.situacao).toBe('fechado');
    } finally {
      db.prepare('UPDATE disponibilidade SET ativo=1 WHERE oficina_id=? AND dia_semana=?').run(OFICINA, diaDaSemana);
    }

    const ontem = dataDaqui(-1);
    const { dias } = agendamentoService.montarCalendario(OFICINA, ontem.substring(0, 7));
    expect(dias.find((d) => d.data === ontem)?.situacao).toBe('passado');
  });

  it('recusa mês em formato inválido', () => {
    expect(erroDe(() => agendamentoService.montarCalendario(OFICINA, '2026-13')).status).toBe(400);
    expect(erroDe(() => agendamentoService.montarCalendario(OFICINA, undefined)).status).toBe(400);
  });
});
