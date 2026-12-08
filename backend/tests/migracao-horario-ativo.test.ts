/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de migração: cria um banco no formato antigo, deixa o database.ts atualizá-lo ao iniciar
 * e confere se a estrutura mudou sem perder nenhum dado.
 */

/**
 * Migração horario_unico_so_ativos: troca a UNIQUE(oficina_id, data_hora) da tabela pelo índice único
 * parcial, preserva dados, tabelas filhas e a sequência de ids, libera o horário cancelado e continua
 * barrando dois agendamentos ativos no mesmo horário.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Banco temporário no esquema anterior à migração "horario_unico_so_ativos" (o que está em
// produção): agendamentos com UNIQUE(oficina_id, data_hora) declarada na própria tabela.
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-migracao-horario-'));
const dbPath = path.join(pastaTeste, 'techmotors.db');

let db: any;

// Cria as tabelas no formato anterior à migração, usando o SQLite direto (DatabaseSync), e insere registros.
function criarBancoAnterior() {
  const anterior = new DatabaseSync(dbPath);
  anterior.exec(`
    CREATE TABLE usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha TEXT NOT NULL,
      telefone TEXT, tipo TEXT NOT NULL, status TEXT DEFAULT 'ativo', foto_url TEXT,
      criado_em TEXT DEFAULT (datetime('now','localtime')), atualizado_em TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE clientes (
      usuario_id INTEGER PRIMARY KEY, cpf TEXT NOT NULL UNIQUE,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );
    CREATE TABLE oficinas (
      usuario_id INTEGER PRIMARY KEY, cnpj TEXT NOT NULL UNIQUE, nome_fantasia TEXT NOT NULL,
      status_aprovacao TEXT DEFAULT 'aprovada',
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );
    CREATE TABLE veiculos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, placa TEXT NOT NULL UNIQUE,
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id) ON DELETE CASCADE
    );
    CREATE TABLE catalogo_servicos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, categoria TEXT, descricao TEXT, ativo INTEGER DEFAULT 1
    );
    CREATE TABLE migracoes (nome TEXT PRIMARY KEY);
    CREATE TABLE agendamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL,
      veiculo_id INTEGER NOT NULL,
      servico_id INTEGER NOT NULL,
      data_hora TEXT NOT NULL,
      duracao_minutos INTEGER DEFAULT 60,
      status TEXT DEFAULT 'solicitado' CHECK(status IN ('solicitado','confirmado','em_andamento','concluido','cancelado','recusado')),
      motivo_cancelamento TEXT,
      valor_estimado REAL,
      numero_os INTEGER,
      defeito_reclamado TEXT,
      descricao_servicos TEXT,
      iniciado_em TEXT,
      concluido_em TEXT,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id),
      FOREIGN KEY (veiculo_id) REFERENCES veiculos(id),
      FOREIGN KEY (servico_id) REFERENCES catalogo_servicos(id),
      UNIQUE(oficina_id, data_hora)
    );
    CREATE UNIQUE INDEX idx_agendamentos_numero_os ON agendamentos(oficina_id, numero_os);
    CREATE TABLE agendamento_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT, agendamento_id INTEGER NOT NULL,
      tipo TEXT NOT NULL CHECK(tipo IN ('peca_instalada','peca_retirada','produto','mao_de_obra')),
      codigo TEXT, descricao TEXT NOT NULL, quantidade REAL NOT NULL DEFAULT 1, unidade TEXT NOT NULL DEFAULT 'un',
      valor_unitario REAL, criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id) ON DELETE CASCADE
    );
    CREATE TABLE avaliacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, agendamento_id INTEGER NOT NULL UNIQUE, cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL, qtd_estrelas INTEGER NOT NULL, comentario TEXT, ocultada INTEGER DEFAULT 0,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id)
    );

    -- As migrações anteriores já rodaram neste banco.
    INSERT INTO migracoes (nome) VALUES ('servicos_proprios_por_oficina'), ('fluxo_atendimento_os');
    INSERT INTO usuarios (id, nome, email, senha, tipo) VALUES
      (1, 'Oficina', 'oficina@teste.com', 'x', 'oficina'), (2, 'Cliente', 'cliente@teste.com', 'x', 'cliente');
    INSERT INTO clientes (usuario_id, cpf) VALUES (2, '529.982.247-25');
    INSERT INTO oficinas (usuario_id, cnpj, nome_fantasia) VALUES (1, '11.222.333/0001-81', 'Oficina');
    INSERT INTO veiculos (id, cliente_id, placa) VALUES (1, 2, 'ABC1D23');
    INSERT INTO catalogo_servicos (id, nome) VALUES (1, 'Troca de Óleo');
    INSERT INTO agendamentos (id, cliente_id, oficina_id, veiculo_id, servico_id, data_hora, status, motivo_cancelamento,
        valor_estimado, numero_os, defeito_reclamado, descricao_servicos, iniciado_em, concluido_em) VALUES
      (1, 2, 1, 1, 1, '2026-10-01 09:00:00', 'concluido', NULL, 80, 1, 'Barulho no motor', 'Troca de óleo',
        '2026-10-01 09:05:00', '2026-10-01 10:00:00'),
      (2, 2, 1, 1, 1, '2026-12-01 10:00:00', 'cancelado', 'Viagem', 80, NULL, NULL, NULL, NULL, NULL);
    INSERT INTO agendamento_itens (agendamento_id, tipo, descricao, valor_unitario) VALUES (1, 'mao_de_obra', 'Troca', 80);
    INSERT INTO avaliacoes (agendamento_id, cliente_id, oficina_id, qtd_estrelas) VALUES (1, 2, 1, 5);
    UPDATE sqlite_sequence SET seq=25 WHERE name='agendamentos';
  `);
  anterior.close();
}

function inserirAgendamento(status: string, dataHora = '2026-12-01 10:00:00') {
  return db
    .prepare(
      'INSERT INTO agendamentos (cliente_id, oficina_id, veiculo_id, servico_id, data_hora, status) VALUES (2, 1, 1, 1, ?, ?)'
    )
    .run(dataHora, status);
}

// beforeAll roda uma vez, antes de todos os testes: cria o banco antigo e chama initDatabase, que aplica a migração.
beforeAll(async () => {
  criarBancoAnterior();
  process.env.DB_PATH = dbPath;
  const database = await import('../src/config/database');
  database.initDatabase();
  db = database.default;
});

// afterAll roda uma vez, depois de todos os testes: apaga a pasta temporária.
afterAll(() => {
  try {
    fs.rmSync(pastaTeste, { recursive: true, force: true });
  } catch {
    // No Windows o arquivo do banco pode continuar aberto até o fim do processo.
  }
});

describe('migração horario_unico_so_ativos', () => {
  it('troca a UNIQUE da tabela pelo índice parcial e mantém o índice da OS', () => {
    // sqlite_master é a tabela interna do SQLite que guarda o comando CREATE de cada tabela e índice.
    const tabela = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agendamentos'").get().sql;
    expect(tabela).not.toMatch(/UNIQUE\s*\(\s*oficina_id\s*,\s*data_hora\s*\)/i);

    const indices = db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type='index' AND tbl_name='agendamentos'")
      .all();
    const horario = indices.find((i: any) => i.name === 'idx_agendamentos_horario_ativo');
    expect(horario.sql).toMatch(/WHERE status NOT IN \('cancelado','recusado'\)/);
    expect(indices.map((i: any) => i.name)).toContain('idx_agendamentos_numero_os');
    expect(db.prepare("SELECT nome FROM migracoes WHERE nome='horario_unico_so_ativos'").get()).toBeTruthy();
  });

  it('preserva todos os dados, as tabelas filhas e a sequência de ids', () => {
    expect(db.prepare('SELECT * FROM agendamentos WHERE id=1').get()).toMatchObject({
      status: 'concluido',
      numero_os: 1,
      defeito_reclamado: 'Barulho no motor',
      descricao_servicos: 'Troca de óleo',
      iniciado_em: '2026-10-01 09:05:00',
      concluido_em: '2026-10-01 10:00:00',
      valor_estimado: 80,
    });
    expect(db.prepare('SELECT status, motivo_cancelamento FROM agendamentos WHERE id=2').get()).toEqual({
      status: 'cancelado',
      motivo_cancelamento: 'Viagem',
    });
    expect(db.prepare('SELECT agendamento_id FROM avaliacoes').get().agendamento_id).toBe(1);
    expect(db.prepare('SELECT agendamento_id FROM agendamento_itens').get().agendamento_id).toBe(1);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='agendamentos'").get().seq).toBe(25);
    expect(db.prepare('SELECT foreign_keys FROM pragma_foreign_keys').get().foreign_keys).toBe(1);
  });

  it('libera o horário cancelado e continua barrando dois agendamentos ativos', () => {
    const novo = inserirAgendamento('solicitado');
    expect(Number(novo.lastInsertRowid)).toBe(26);
    // expect(() => ...).toThrow(padrão): a função precisa lançar um erro com a mensagem indicada.
    expect(() => inserirAgendamento('confirmado')).toThrow(
      /UNIQUE constraint failed: agendamentos.oficina_id, agendamentos.data_hora/
    );
    expect(() => inserirAgendamento('recusado')).not.toThrow();
  });
});
