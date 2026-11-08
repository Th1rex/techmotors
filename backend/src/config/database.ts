import fs from 'fs';
import path from 'path';
import { DatabaseSync, StatementSync } from 'node:sqlite';

import bcrypt from 'bcryptjs';
// SQLite nativo do Node (>=22). Evita dependência nativa que exige compilação (node-gyp/Python).

// Silencia apenas o aviso "SQLite is an experimental feature" do node:sqlite,
// preservando os demais warnings do processo.
const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
  const message = typeof warning === 'string' ? warning : warning?.message;
  if (message && message.includes('SQLite is an experimental feature')) return;
  return (originalEmitWarning as (...a: unknown[]) => void)(warning, ...args);
}) as typeof process.emitWarning;

// Caminho do banco configurável via env (em produção aponta para o disco
// persistente). Fallback: pasta local backend/data/techmotors.db.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../../data/techmotors.db');

// Criar diretório data se não existir
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// ─── ADAPTADOR node:sqlite → API estilo better-sqlite3 ──────────────
// Mantém a interface usada pelas rotas (prepare/get/all/run, pragma,
// transaction, lastInsertRowid) sem exigir módulo nativo.

type RunResult = { changes: number; lastInsertRowid: number | bigint };

// node:sqlite não aceita `undefined` como bind; normalizamos para `null`.
function normalizeParams(params: unknown[]): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

class PreparedStatement {
  constructor(private stmt: StatementSync) {}

  run(...params: unknown[]): RunResult {
    const r = this.stmt.run(...(normalizeParams(params) as never[]));
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid as number | bigint };
  }

  get(...params: unknown[]): unknown {
    return this.stmt.get(...(normalizeParams(params) as never[]));
  }

  all(...params: unknown[]): unknown[] {
    return this.stmt.all(...(normalizeParams(params) as never[]));
  }
}

class DatabaseAdapter {
  private raw: DatabaseSync;

  constructor(dbPath: string) {
    this.raw = new DatabaseSync(dbPath);
  }

  prepare(sql: string): PreparedStatement {
    return new PreparedStatement(this.raw.prepare(sql));
  }

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  // Compat: better-sqlite3 usa db.pragma('chave = valor')
  pragma(source: string): void {
    this.raw.exec(`PRAGMA ${source}`);
  }

  // Compat: retorna uma função que executa fn dentro de uma transação.
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): T {
    const raw = this.raw;
    const wrapped = (...args: unknown[]): unknown => {
      raw.exec('BEGIN');
      try {
        const result = fn(...args);
        raw.exec('COMMIT');
        return result;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    };
    return wrapped as T;
  }
}

const db = new DatabaseAdapter(DB_PATH);

// Configurações de performance
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  // Criar tabelas
  db.exec(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      senha TEXT NOT NULL,
      telefone TEXT,
      tipo TEXT NOT NULL CHECK(tipo IN ('cliente','oficina','admin')),
      status TEXT DEFAULT 'ativo' CHECK(status IN ('ativo','inativo','bloqueado','pendente_aprovacao')),
      foto_url TEXT,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT DEFAULT (datetime('now','localtime'))
    );

    CREATE TABLE IF NOT EXISTS clientes (
      usuario_id INTEGER PRIMARY KEY,
      cpf TEXT NOT NULL UNIQUE,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS oficinas (
      usuario_id INTEGER PRIMARY KEY,
      cnpj TEXT NOT NULL UNIQUE,
      nome_fantasia TEXT NOT NULL,
      razao_social TEXT,
      logradouro TEXT,
      numero TEXT,
      bairro TEXT,
      cidade TEXT,
      uf TEXT,
      cep TEXT,
      latitude REAL,
      longitude REAL,
      nota_media REAL DEFAULT 0,
      total_avaliacoes INTEGER DEFAULT 0,
      status_aprovacao TEXT DEFAULT 'pendente' CHECK(status_aprovacao IN ('pendente','aprovada','rejeitada')),
      motivo_rejeicao TEXT,
      aprovado_por INTEGER,
      aprovado_em TEXT,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE,
      FOREIGN KEY (aprovado_por) REFERENCES usuarios(id)
    );

    CREATE TABLE IF NOT EXISTS veiculos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL,
      placa TEXT NOT NULL UNIQUE,
      marca TEXT,
      modelo TEXT,
      ano INTEGER,
      tipo TEXT DEFAULT 'carro' CHECK(tipo IN ('carro','moto')),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS catalogo_servicos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nome TEXT NOT NULL,
      categoria TEXT,
      descricao TEXT,
      ativo INTEGER DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS migracoes (
      nome TEXT PRIMARY KEY
    );

    CREATE TABLE IF NOT EXISTS oficina_servicos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      oficina_id INTEGER NOT NULL,
      servico_id INTEGER NOT NULL,
      preco_modalidade TEXT DEFAULT 'a_partir_de' CHECK(preco_modalidade IN ('fixo','a_partir_de','orcamento')),
      preco REAL,
      duracao_minutos INTEGER DEFAULT 60,
      ativo INTEGER DEFAULT 1,
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id) ON DELETE CASCADE,
      FOREIGN KEY (servico_id) REFERENCES catalogo_servicos(id),
      UNIQUE(oficina_id, servico_id)
    );

    CREATE TABLE IF NOT EXISTS disponibilidade (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      oficina_id INTEGER NOT NULL,
      dia_semana INTEGER NOT NULL,
      hora_inicio TEXT NOT NULL,
      hora_fim TEXT NOT NULL,
      ativo INTEGER DEFAULT 1,
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS bloqueios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      oficina_id INTEGER NOT NULL,
      data_inicio TEXT NOT NULL,
      data_fim TEXT NOT NULL,
      motivo TEXT,
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id) ON DELETE CASCADE
    );

    ${sqlTabelaAgendamentos('agendamentos')}

    -- Registro do atendimento feito pela oficina (fotos, peças, produtos e mão de obra)
    CREATE TABLE IF NOT EXISTS agendamento_fotos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agendamento_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agendamento_itens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agendamento_id INTEGER NOT NULL,
      tipo TEXT NOT NULL CHECK(tipo IN ('peca_instalada','peca_retirada','produto','mao_de_obra')),
      codigo TEXT,
      descricao TEXT NOT NULL,
      quantidade REAL NOT NULL DEFAULT 1,
      unidade TEXT NOT NULL DEFAULT 'un',
      valor_unitario REAL,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_agendamento_fotos_agendamento ON agendamento_fotos(agendamento_id);
    CREATE INDEX IF NOT EXISTS idx_agendamento_itens_agendamento ON agendamento_itens(agendamento_id);

    CREATE TABLE IF NOT EXISTS avaliacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agendamento_id INTEGER NOT NULL UNIQUE,
      cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL,
      qtd_estrelas INTEGER NOT NULL CHECK(qtd_estrelas BETWEEN 1 AND 5),
      comentario TEXT,
      ocultada INTEGER DEFAULT 0,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id)
    );

    CREATE TABLE IF NOT EXISTS favoritos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id) ON DELETE CASCADE,
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id) ON DELETE CASCADE,
      UNIQUE(cliente_id, oficina_id)
    );

    CREATE TABLE IF NOT EXISTS notificacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL,
      tipo TEXT NOT NULL,
      titulo TEXT NOT NULL,
      mensagem TEXT NOT NULL,
      lida INTEGER DEFAULT 0,
      link TEXT,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );
  `);

  // Seed data se o banco estiver vazio
  const count = db.prepare('SELECT COUNT(*) as c FROM usuarios').get() as any;
  if (count.c === 0) {
    seedDatabase();
  }

  migrateServicesToWorkshops();
  migrateAppointmentWorkflow();
  migrateHorarioUnicoSoParaAtivos();
}

// Isolado porque as migrações do agendamento recriam a tabela: o SQLite não permite
// alterar a CHECK constraint de uma coluna nem remover uma UNIQUE declarada na tabela.
// A unicidade do horário fica no índice parcial idx_agendamentos_horario_ativo.
function sqlTabelaAgendamentos(nomeTabela: string): string {
  return `
    CREATE TABLE IF NOT EXISTS ${nomeTabela} (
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
      FOREIGN KEY (servico_id) REFERENCES catalogo_servicos(id)
    );`;
}

// Procedimento recomendado pelo SQLite para alterar uma tabela: criar a nova, copiar,
// apagar a antiga e renomear. Precisa rodar dentro de transação e com foreign_keys
// desligado: com ele ligado o DROP faria um DELETE implícito nas tabelas filhas
// (avaliações), e o PRAGMA não tem efeito dentro de transação.
function recriarTabelaAgendamentos(colunas: string, migrationName: string) {
  const sequence = db.prepare("SELECT seq FROM sqlite_sequence WHERE name='agendamentos'").get() as
    | { seq: number }
    | undefined;

  db.exec('DROP TABLE IF EXISTS agendamentos_nova');
  db.exec(sqlTabelaAgendamentos('agendamentos_nova'));
  db.exec(`INSERT INTO agendamentos_nova (${colunas}) SELECT ${colunas} FROM agendamentos`);
  db.exec('DROP TABLE agendamentos');
  db.exec('ALTER TABLE agendamentos_nova RENAME TO agendamentos');
  // Mantém o AUTOINCREMENT de onde parou, sem reaproveitar ids já usados.
  if (sequence) {
    const atualizada = db
      .prepare("UPDATE sqlite_sequence SET seq=MAX(seq, ?) WHERE name='agendamentos'")
      .run(sequence.seq);
    if (!atualizada.changes) {
      db.prepare("INSERT INTO sqlite_sequence (name, seq) VALUES ('agendamentos', ?)").run(sequence.seq);
    }
  }

  for (const table of ['agendamentos', 'avaliacoes', 'agendamento_fotos', 'agendamento_itens']) {
    if (db.prepare(`PRAGMA foreign_key_check(${table})`).all().length) {
      throw new Error(`Migração ${migrationName}: chave estrangeira inválida em ${table}.`);
    }
  }
}

function migrateAppointmentWorkflow() {
  const migrationName = 'fluxo_atendimento_os';
  if (!db.prepare('SELECT nome FROM migracoes WHERE nome=?').get(migrationName)) {
    const current = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agendamentos'").get() as {
      sql: string;
    };
    const needsRebuild = !current.sql.includes("'em_andamento'");

    db.pragma('foreign_keys = OFF');
    try {
      const transaction = db.transaction(() => {
        if (needsRebuild) {
          recriarTabelaAgendamentos(
            'id, cliente_id, oficina_id, veiculo_id, servico_id, data_hora, duracao_minutos, status, motivo_cancelamento, valor_estimado, criado_em, atualizado_em',
            migrationName
          );
        }
        db.prepare('INSERT INTO migracoes (nome) VALUES (?)').run(migrationName);
      });
      transaction();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  // Número da OS sequencial por oficina (NULL enquanto o atendimento não começa).
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_numero_os ON agendamentos(oficina_id, numero_os)');
}

// Agendamentos cancelados ou recusados liberam o horário: a unicidade passa a valer só
// para os demais status. Bancos criados antes desta migração têm UNIQUE(oficina_id, data_hora)
// declarada na tabela, que só sai recriando a tabela (todos os dados são copiados).
function migrateHorarioUnicoSoParaAtivos() {
  const migrationName = 'horario_unico_so_ativos';
  const sqlIndiceHorario = `CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_horario_ativo
    ON agendamentos(oficina_id, data_hora) WHERE status NOT IN ('cancelado','recusado')`;

  if (!db.prepare('SELECT nome FROM migracoes WHERE nome=?').get(migrationName)) {
    const current = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agendamentos'").get() as {
      sql: string;
    };
    const needsRebuild = /UNIQUE\s*\(\s*oficina_id\s*,\s*data_hora\s*\)/i.test(current.sql);

    db.pragma('foreign_keys = OFF');
    try {
      const transaction = db.transaction(() => {
        if (needsRebuild) {
          recriarTabelaAgendamentos(
            'id, cliente_id, oficina_id, veiculo_id, servico_id, data_hora, duracao_minutos, status, motivo_cancelamento, valor_estimado, numero_os, defeito_reclamado, descricao_servicos, iniciado_em, concluido_em, criado_em, atualizado_em',
            migrationName
          );
          // Recriar a tabela apaga os índices dela.
          db.exec(
            'CREATE UNIQUE INDEX IF NOT EXISTS idx_agendamentos_numero_os ON agendamentos(oficina_id, numero_os)'
          );
        }
        db.exec(sqlIndiceHorario);
        db.prepare('INSERT INTO migracoes (nome) VALUES (?)').run(migrationName);
      });
      transaction();
    } finally {
      db.pragma('foreign_keys = ON');
    }
  }

  db.exec(sqlIndiceHorario);
}

function migrateServicesToWorkshops() {
  const migrationName = 'servicos_proprios_por_oficina';
  if (db.prepare('SELECT nome FROM migracoes WHERE nome=?').get(migrationName)) return;

  const transaction = db.transaction(() => {
    const offerings = db
      .prepare(
        `SELECT os.id, cs.nome, cs.categoria, cs.descricao, cs.ativo
         FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         ORDER BY os.id`
      )
      .all() as Array<{
      id: number;
      nome: string;
      categoria: string | null;
      descricao: string | null;
      ativo: number;
    }>;
    const insertService = db.prepare(
      'INSERT INTO catalogo_servicos (nome, categoria, descricao, ativo) VALUES (?, ?, ?, ?)'
    );
    const updateOffering = db.prepare('UPDATE oficina_servicos SET servico_id=? WHERE id=?');

    for (const offering of offerings) {
      const service = insertService.run(offering.nome, offering.categoria, offering.descricao, offering.ativo);
      updateOffering.run(service.lastInsertRowid, offering.id);
    }

    db.prepare('INSERT INTO migracoes (nome) VALUES (?)').run(migrationName);
  });

  transaction();
}

function seedDatabase() {
  const hash = bcrypt.hashSync('Senha@123', 10);

  const insertUser = db.prepare(
    'INSERT INTO usuarios (nome, email, senha, telefone, tipo, status) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertCliente = db.prepare('INSERT INTO clientes (usuario_id, cpf) VALUES (?, ?)');
  const insertOficina = db.prepare(
    'INSERT INTO oficinas (usuario_id, cnpj, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep, latitude, longitude, nota_media, total_avaliacoes, status_aprovacao, aprovado_por, aprovado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insertVeiculo = db.prepare(
    'INSERT INTO veiculos (cliente_id, placa, marca, modelo, ano, tipo) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const insertCatalogo = db.prepare('INSERT INTO catalogo_servicos (nome, categoria, descricao) VALUES (?, ?, ?)');
  const insertOfServico = db.prepare(
    'INSERT INTO oficina_servicos (oficina_id, servico_id, preco_modalidade, preco, duracao_minutos) VALUES (?, ?, ?, ?, ?)'
  );
  const insertDisp = db.prepare(
    'INSERT INTO disponibilidade (oficina_id, dia_semana, hora_inicio, hora_fim) VALUES (?, ?, ?, ?)'
  );
  const insertAgend = db.prepare(
    'INSERT INTO agendamentos (cliente_id, oficina_id, veiculo_id, servico_id, data_hora, duracao_minutos, status, valor_estimado) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const insertAval = db.prepare(
    'INSERT INTO avaliacoes (agendamento_id, cliente_id, oficina_id, qtd_estrelas, comentario) VALUES (?, ?, ?, ?, ?)'
  );

  const transaction = db.transaction(() => {
    // Admin
    insertUser.run('Administrador TechMotors', 'admin@techmotors.com', hash, '(61) 99999-0000', 'admin', 'ativo');
    // Clientes
    insertUser.run('João Silva', 'joao@email.com', hash, '(61) 98888-1111', 'cliente', 'ativo');
    insertUser.run('Maria Souza', 'maria@email.com', hash, '(61) 98888-2222', 'cliente', 'ativo');
    insertUser.run('Pedro Lima', 'pedro@email.com', hash, '(61) 98888-3333', 'cliente', 'ativo');

    insertCliente.run(2, '111.111.111-11');
    insertCliente.run(3, '222.222.222-22');
    insertCliente.run(4, '333.333.333-33');

    insertVeiculo.run(2, 'ABC-1D34', 'Honda', 'Civic', 2019, 'carro');
    insertVeiculo.run(2, 'XYZ-9K88', 'Yamaha', 'Fazer 250', 2021, 'moto');
    insertVeiculo.run(3, 'DEF-2E56', 'Toyota', 'Corolla', 2020, 'carro');
    insertVeiculo.run(4, 'GHI-3F78', 'Volkswagen', 'Gol', 2018, 'carro');

    // Catálogo
    insertCatalogo.run('Troca de Óleo', 'Manutenção Preventiva', 'Troca de óleo do motor e filtro');
    insertCatalogo.run('Troca de Filtros', 'Manutenção Preventiva', 'Filtros de ar, combustível e cabine');
    insertCatalogo.run('Troca de Velas', 'Manutenção Preventiva', 'Substituição de velas de ignição');
    insertCatalogo.run('Troca de Correias', 'Manutenção Preventiva', 'Correia dentada e acessórios');
    insertCatalogo.run('Alinhamento', 'Suspensão', 'Alinhamento de direção');
    insertCatalogo.run('Balanceamento', 'Suspensão', 'Balanceamento de rodas');
    insertCatalogo.run('Revisão de Freios', 'Freios', 'Verificação e troca de pastilhas/discos');
    insertCatalogo.run('Troca de Pneus', 'Pneus', 'Substituição e montagem de pneus');
    insertCatalogo.run('Verificação Elétrica', 'Elétrica', 'Diagnóstico do sistema elétrico');
    insertCatalogo.run('Ar Condicionado', 'Climatização', 'Higienização e recarga');

    // Oficinas
    insertUser.run('JM Auto Centro', 'jm@oficina.com', hash, '(61) 3333-1000', 'oficina', 'ativo');
    insertUser.run('High Torque Asa Sul', 'high@oficina.com', hash, '(61) 3333-2000', 'oficina', 'ativo');
    insertUser.run('Mecânica do Zé', 'ze@oficina.com', hash, '(61) 3333-3000', 'oficina', 'ativo');
    insertUser.run(
      'Auto Center Brasília',
      'autocenter@oficina.com',
      hash,
      '(61) 3333-4000',
      'oficina',
      'pendente_aprovacao'
    );
    insertUser.run('Oficina Taguá', 'tagua@oficina.com', hash, '(61) 3333-5000', 'oficina', 'pendente_aprovacao');

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    insertOficina.run(
      5,
      '11.111.111/0001-11',
      'JM Auto Centro',
      'JM Auto Centro LTDA',
      'SIA Trecho 3',
      '45',
      'SIA',
      'Brasília',
      'DF',
      '71200-030',
      -15.806,
      -47.945,
      4.8,
      213,
      'aprovada',
      1,
      now
    );
    insertOficina.run(
      6,
      '22.222.222/0001-22',
      'High Torque Asa Sul',
      'High Torque Mecânica LTDA',
      'SCS Quadra 7',
      '120',
      'Asa Sul',
      'Brasília',
      'DF',
      '70307-900',
      -15.798,
      -47.892,
      4.6,
      87,
      'aprovada',
      1,
      now
    );
    insertOficina.run(
      7,
      '33.333.333/0001-33',
      'Mecânica do Zé',
      'Zé Auto Serviços ME',
      'QNM 28 Conj. A',
      '10',
      'Ceilândia',
      'Brasília',
      'DF',
      '72215-281',
      -15.825,
      -48.107,
      4.3,
      45,
      'aprovada',
      1,
      now
    );
    insertOficina.run(
      8,
      '44.444.444/0001-44',
      'Auto Center Brasília',
      'Auto Center Brasília SA',
      'SGAN 904',
      'S/N',
      'Asa Norte',
      'Brasília',
      'DF',
      '70790-040',
      -15.766,
      -47.88,
      0,
      0,
      'pendente',
      null,
      null
    );
    insertOficina.run(
      9,
      '55.555.555/0001-55',
      'Oficina Taguá',
      'Oficina Taguá ME',
      'CSA 9 Lote 17',
      '17',
      'Taguatinga',
      'Brasília',
      'DF',
      '72015-100',
      -15.832,
      -48.041,
      0,
      0,
      'pendente',
      null,
      null
    );

    // Serviços por oficina
    insertOfServico.run(5, 1, 'a_partir_de', 80.0, 40);
    insertOfServico.run(5, 2, 'fixo', 60.0, 30);
    insertOfServico.run(5, 5, 'fixo', 120.0, 60);
    insertOfServico.run(5, 6, 'fixo', 80.0, 45);
    insertOfServico.run(5, 7, 'a_partir_de', 180.0, 90);
    insertOfServico.run(6, 1, 'a_partir_de', 95.0, 40);
    insertOfServico.run(6, 3, 'fixo', 150.0, 60);
    insertOfServico.run(6, 5, 'fixo', 130.0, 60);
    insertOfServico.run(6, 7, 'a_partir_de', 200.0, 90);
    insertOfServico.run(6, 10, 'a_partir_de', 180.0, 60);
    insertOfServico.run(7, 1, 'fixo', 70.0, 40);
    insertOfServico.run(7, 2, 'fixo', 50.0, 30);
    insertOfServico.run(7, 4, 'orcamento', null, 120);
    insertOfServico.run(7, 8, 'a_partir_de', 150.0, 45);

    // Disponibilidade
    for (let d = 1; d <= 5; d++) insertDisp.run(5, d, '08:00', '18:00');
    insertDisp.run(5, 6, '08:00', '12:00');
    for (let d = 1; d <= 5; d++) insertDisp.run(6, d, '08:00', '18:00');
    for (let d = 1; d <= 5; d++) insertDisp.run(7, d, '08:00', '17:00');
    insertDisp.run(7, 6, '08:00', '12:00');

    // Agendamentos
    insertAgend.run(2, 5, 1, 1, '2026-08-13 09:00:00', 40, 'solicitado', 80.0);
    insertAgend.run(2, 5, 1, 5, '2026-08-15 10:00:00', 60, 'confirmado', 120.0);
    insertAgend.run(3, 6, 3, 7, '2026-08-10 14:00:00', 90, 'confirmado', 200.0);
    insertAgend.run(4, 7, 4, 2, '2026-07-28 11:00:00', 30, 'concluido', 50.0);
    insertAgend.run(2, 6, 2, 3, '2026-08-20 15:00:00', 60, 'solicitado', 150.0);

    // Avaliação
    insertAval.run(4, 4, 7, 5, 'Atendimento ótimo, recomendo!');
  });

  transaction();
  console.log('📦 Banco de dados criado com dados de teste!');
}

export default db;
