/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de banco de dados. O SQLite guarda todas as tabelas num único arquivo (.db). Este arquivo abre
 * esse banco, cria as tabelas na primeira execução, insere dados de demonstração (seed) e aplica as
 * migrações. SQL é a linguagem usada para conversar com o banco: SELECT lê, INSERT cria, UPDATE altera
 * e DELETE apaga registros.
 */

import fs from 'fs';
import path from 'path';
import { DatabaseSync, StatementSync } from 'node:sqlite';

import bcrypt from 'bcryptjs';
// SQLite nativo do Node (>=22). Evita dependência nativa que exige compilação (node-gyp/Python).

// Silencia apenas o aviso "SQLite is an experimental feature" do node:sqlite,
// preservando os demais warnings do processo.
// process.emitWarning é a função que imprime os avisos do Node. Ela é trocada por uma versão que ignora
// só o aviso de "recurso experimental" do SQLite e repassa todos os outros.
const originalEmitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
  const message = typeof warning === 'string' ? warning : warning?.message;
  if (message && message.includes('SQLite is an experimental feature')) return;
  return (originalEmitWarning as (...a: unknown[]) => void)(warning, ...args);
}) as typeof process.emitWarning;

// Caminho do banco configurável via env (DB_PATH pode apontar para um disco persistente).
// Fallback: pasta local backend/data/techmotors.db.
// DESVIO CONHECIDO (Quadro 66 do TCC): no plano gratuito do Render não há disco persistente
// (DB_PATH fica comentado no render.yaml), então banco e imagens enviadas são recriados a cada publicação.
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../../data/techmotors.db');

// Criar diretório data se não existir
const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

// O Node tem SQLite embutido (node:sqlite), mas o projeto usa o estilo da biblioteca better-sqlite3:
// db.prepare(sql) e depois .get() (uma linha), .all() (todas as linhas) ou .run() (INSERT, UPDATE, DELETE).
// As duas classes abaixo traduzem uma forma na outra. Os ? dentro do SQL recebem os valores separadamente,
// o que impede SQL Injection: o que o usuário digitou nunca é colado dentro do texto do comando.
// ─── ADAPTADOR node:sqlite → API estilo better-sqlite3 ──────────────
// Mantém a interface usada pelas rotas (prepare/get/all/run, pragma,
// transaction, lastInsertRowid) sem exigir módulo nativo.

/**
 * Resultado retornado pela execução de comandos de escrita (INSERT, UPDATE, DELETE) no SQLite.
 */
type RunResult = { changes: number; lastInsertRowid: number | bigint };

/**
 * Normaliza parâmetros de bind para o módulo nativo `node:sqlite`, convertendo `undefined` em `null`
 * para evitar erros de tipo em campos opcionais das queries da plataforma TechMotors.
 *
 * @param params - Lista de valores posicionais enviados para a instrução SQL preparada.
 * @returns Lista de parâmetros com valores `undefined` substituídos por `null`.
 */
function normalizeParams(params: unknown[]): unknown[] {
  return params.map((p) => (p === undefined ? null : p));
}

/**
 * Encapsula um `StatementSync` do `node:sqlite` expondo a mesma assinatura síncrona
 * do `better-sqlite3` utilizada pelos serviços da TechMotors.
 */
class PreparedStatement {
  /**
   * Inicializa o wrapper com a instrução SQL já compilada pelo driver nativo.
   *
   * @param stmt - Instrução síncrona compilada pelo `node:sqlite`.
   */
  constructor(private stmt: StatementSync) {}

  /**
   * Executa uma instrução SQL de escrita (INSERT, UPDATE ou DELETE) com parâmetros normalizados.
   *
   * @param params - Valores posicionais para bind na query SQL.
   * @returns Objeto contendo a quantidade de linhas afetadas (`changes`) e o ID gerado (`lastInsertRowid`).
   * @throws {Error} Caso ocorra violação de constraint (UNIQUE, FOREIGN KEY, CHECK) ou erro de sintaxe SQL.
   */
  run(...params: unknown[]): RunResult {
    const r = this.stmt.run(...(normalizeParams(params) as never[]));
    return { changes: Number(r.changes), lastInsertRowid: r.lastInsertRowid as number | bigint };
  }

  /**
   * Executa uma consulta SQL e retorna apenas a primeira linha encontrada.
   *
   * @param params - Valores posicionais para bind nos filtros da consulta.
   * @returns Registro encontrado ou `undefined` quando não houver correspondência.
   * @throws {Error} Caso ocorra falha na execução da consulta pelo SQLite.
   */
  get(...params: unknown[]): unknown {
    return this.stmt.get(...(normalizeParams(params) as never[]));
  }

  /**
   * Executa uma consulta SQL e retorna todas as linhas resultantes.
   *
   * @param params - Valores posicionais para bind nos filtros da consulta.
   * @returns Lista de registros retornados pela consulta (vazia se não houver resultados).
   * @throws {Error} Caso ocorra falha na execução da consulta pelo SQLite.
   */
  all(...params: unknown[]): unknown[] {
    return this.stmt.all(...(normalizeParams(params) as never[]));
  }
}

/**
 * Adaptador sobre o `DatabaseSync` nativo do Node.js que preserva a API do `better-sqlite3`
 * (`prepare`, `exec`, `pragma` e `transaction`) para persistência de dados da TechMotors.
 */
class DatabaseAdapter {
  private raw: DatabaseSync;

  /**
   * Abre ou cria o arquivo de banco de dados SQLite no caminho informado.
   *
   * @param dbPath - Caminho absoluto do arquivo `.db` no sistema de arquivos.
   * @throws {Error} Caso o arquivo ou diretório não possa ser aberto pelo SQLite.
   */
  constructor(dbPath: string) {
    this.raw = new DatabaseSync(dbPath);
  }

  /**
   * Compila uma instrução SQL parametrizada para execução repetida ou segura contra SQL Injection.
   *
   * @param sql - Comando ou consulta SQL com placeholders (`?`).
   * @returns Instância de `PreparedStatement` pronta para execução (`run`, `get` ou `all`).
   * @throws {Error} Caso a instrução SQL contenha erro de sintaxe ou referencie tabela/coluna inexistente.
   */
  prepare(sql: string): PreparedStatement {
    return new PreparedStatement(this.raw.prepare(sql));
  }

  /**
   * Executa um ou mais comandos SQL diretamente sem retorno de linhas (ideal para DDL e scripts de migração).
   *
   * @param sql - Bloco de instruções SQL separadas por ponto e vírgula.
   * @returns Não retorna valor (`void`).
   * @throws {Error} Caso alguma instrução do lote falhe durante a execução.
   */
  exec(sql: string): void {
    this.raw.exec(sql);
  }

  /**
   * Executa uma diretiva `PRAGMA` no SQLite para configurar comportamento do motor (ex.: `WAL`, `foreign_keys`).
   *
   * @param source - Expressão do pragma no formato `'chave = valor'`.
   * @returns Não retorna valor (`void`).
   * @throws {Error} Caso a diretiva PRAGMA seja inválida ou falhe.
   */
  pragma(source: string): void {
    this.raw.exec(`PRAGMA ${source}`);
  }

  /**
   * Envolve uma função de negócio em uma transação atômica (`BEGIN` / `COMMIT` / `ROLLBACK`),
   * garantindo consistência em operações que alteram múltiplas tabelas da TechMotors.
   *
   * @param fn - Função síncrona contendo as operações de banco que devem executar atomicamente.
   * @returns Função encapsulada com a mesma assinatura de `fn` que gerencia a transação automaticamente.
   * @throws {Error} Propaga qualquer erro lançado por `fn` após desfazer a transação com `ROLLBACK`.
   */
  transaction<T extends (...args: unknown[]) => unknown>(fn: T): T {
    const raw = this.raw;
    const wrapped = (...args: unknown[]): unknown => {
      // Transação: BEGIN abre; se tudo der certo, COMMIT grava tudo de uma vez; se algo falhar, ROLLBACK desfaz
      // o que foi feito desde o BEGIN. Ou grava tudo, ou não grava nada.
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

/**
 * Instância singleton do adaptador SQLite compartilhada por todos os serviços da TechMotors.
 */
const db = new DatabaseAdapter(DB_PATH);

// Configurações de performance
// PRAGMA ajusta o comportamento do SQLite. WAL permite ler enquanto se grava. foreign_keys = ON faz o banco
// recusar referências a registros inexistentes (no SQLite isso vem desligado por padrão).
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

/**
 * Inicializa o esquema completo do banco de dados da TechMotors (usuários, clientes, oficinas,
 * veículos, catálogo de serviços, disponibilidade, bloqueios, agendamentos, fotos/itens de OS,
 * avaliações, favoritos e notificações), popula dados iniciais de demonstração quando vazio
 * e executa as migrações incrementais pendentes.
 * São 15 tabelas; a tabela migracoes apenas registra quais migrações já rodaram.
 * DESVIO CONHECIDO (Quadro 66 do TCC): os DEFAULT datetime('now','localtime') usam o fuso
 * do processo (UTC no Render), por isso as datas de criação aparecem adiantadas em produção.
 *
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha na criação das tabelas, no seed inicial ou nas migrações de schema.
 */
export function initDatabase() {
  // Como ler o SQL abaixo:
  // - CREATE TABLE IF NOT EXISTS: cria a tabela só se ela ainda não existir (seguro rodar a cada inicialização).
  // - INTEGER PRIMARY KEY AUTOINCREMENT: identificador numérico gerado pelo próprio banco.
  // - NOT NULL: campo obrigatório. UNIQUE: valor não pode se repetir. DEFAULT: valor usado quando nada é informado.
  // - CHECK(campo IN (...)): só aceita os valores da lista.
  // - FOREIGN KEY ... REFERENCES: o valor precisa existir na outra tabela; ON DELETE CASCADE apaga junto os dependentes.
  // - clientes e oficinas usam usuario_id como chave: cada uma completa um registro de usuarios (relação 1 para 1).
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
  // get() devolve a primeira linha do resultado. "as any" pede ao TypeScript que não confira o tipo dessa linha.
  const count = db.prepare('SELECT COUNT(*) as c FROM usuarios').get() as any;
  if (count.c === 0) {
    seedDatabase();
  }

  // Migrações idempotentes: cada uma consulta a tabela migracoes e só roda uma vez, na ordem em que o
  // esquema evoluiu (serviços próprios por oficina, fluxo de atendimento com OS, horário único só para ativos).
  migrateServicesToWorkshops();
  migrateAppointmentWorkflow();
  migrateHorarioUnicoSoParaAtivos();
}

/**
 * Gera o comando DDL `CREATE TABLE` para a tabela de agendamentos (ou sua tabela temporária durante migrações).
 * Isolado porque o SQLite não suporta `ALTER TABLE` para modificar `CHECK` constraints de status
 * ou remover `UNIQUE` constraints declaradas diretamente na tabela; a unicidade de horário ativo
 * é garantida separadamente pelo índice parcial `idx_agendamentos_horario_ativo`.
 *
 * @param nomeTabela - Nome da tabela a ser criada (`'agendamentos'` ou `'agendamentos_nova'`).
 * @returns String SQL contendo a instrução `CREATE TABLE IF NOT EXISTS` completa com campos de OS e atendimento.
 */
function sqlTabelaAgendamentos(nomeTabela: string): string {
  // Template string (texto entre crases): aceita ${...} para inserir valores; aqui, o nome da tabela.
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

/**
 * Recria a tabela `agendamentos` preservando os registros existentes, a sequência do `AUTOINCREMENT`
 * e a integridade referencial com tabelas filhas (`avaliacoes`, `agendamento_fotos` e `agendamento_itens`).
 * Deve ser executada dentro de uma transação com `PRAGMA foreign_keys = OFF` definido antes da transação,
 * evitando que o `DROP TABLE` acione exclusões em cascata nas avaliações e itens da Ordem de Serviço.
 *
 * @param colunas - Lista de colunas separadas por vírgula a serem copiadas da tabela antiga para a nova.
 * @param migrationName - Identificador da migração para diagnóstico em caso de erro de chave estrangeira.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso a verificação `PRAGMA foreign_key_check` detecte inconsistência referencial após a recriação.
 */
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

  // Valida integridade referencial de todas as tabelas dependentes do agendamento antes do COMMIT.
  for (const table of ['agendamentos', 'avaliacoes', 'agendamento_fotos', 'agendamento_itens']) {
    if (db.prepare(`PRAGMA foreign_key_check(${table})`).all().length) {
      throw new Error(`Migração ${migrationName}: chave estrangeira inválida em ${table}.`);
    }
  }
}

/**
 * Executa a migração `fluxo_atendimento_os`, atualizando a tabela `agendamentos` para suportar
 * o status `'em_andamento'`, numeração sequencial de Ordem de Serviço (`numero_os`) por oficina
 * e campos de registro técnico (`defeito_reclamado`, `descricao_servicos`, `iniciado_em`, `concluido_em`).
 *
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha ao recriar a tabela `agendamentos` ou criar o índice único de OS.
 */
function migrateAppointmentWorkflow() {
  // Padrão de toda migração: 1) procura o nome dela na tabela migracoes; 2) se não achar, aplica a mudança
  // dentro de uma transação e grava o nome; 3) nas próximas inicializações ela é pulada.
  // Assim um banco antigo é atualizado sem perder os dados que já tem.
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

/**
 * Executa a migração `horario_unico_so_ativos`, removendo a restrição legada `UNIQUE(oficina_id, data_hora)`
 * da definição da tabela `agendamentos` e substituindo-a pelo índice único parcial `idx_agendamentos_horario_ativo`.
 * Permite que horários de agendamentos `'cancelado'` ou `'recusado'` fiquem livres para novos agendamentos na oficina.
 *
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso a reconstrução da tabela ou criação do índice parcial falhe.
 */
function migrateHorarioUnicoSoParaAtivos() {
  const migrationName = 'horario_unico_so_ativos';
  // Índice único parcial: impede dois agendamentos na mesma oficina e horário, mas ignora os cancelados
  // e recusados, para que esse horário volte a ficar livre. É a garantia final no banco, além da checagem
  // feita em agendar(); a violação vira 409 ("Esse horário acabou de ser ocupado").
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

/**
 * Executa a migração `servicos_proprios_por_oficina`, desvinculando as ofertas de `oficina_servicos`
 * de registros compartilhados em `catalogo_servicos`. Clona cada entrada do catálogo para que cada oficina
 * possa editar nome, categoria e descrição de seus próprios serviços sem afetar outras oficinas.
 *
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha durante a duplicação dos serviços na transação.
 */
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

    // Cria um registro exclusivo em catalogo_servicos para cada vínculo oficina-serviço existente.
    for (const offering of offerings) {
      const service = insertService.run(offering.nome, offering.categoria, offering.descricao, offering.ativo);
      updateOffering.run(service.lastInsertRowid, offering.id);
    }

    db.prepare('INSERT INTO migracoes (nome) VALUES (?)').run(migrationName);
  });

  transaction();
}

/**
 * Popula o banco de dados recém-criado com dados iniciais de demonstração da TechMotors:
 * conta de administrador, clientes com veículos (carros e motos), catálogo base de serviços automotivos,
 * oficinas aprovadas e pendentes no DF, grade de disponibilidade, agendamentos e avaliações.
 * Só roda com o banco vazio. As contas criadas aqui são as exibidas na tela de login
 * (DESVIO CONHECIDO (Quadro 66 do TCC): a tela mostra as contas e a senha de demonstração).
 *
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha de inserção dentro da transação de seed.
 */
function seedDatabase() {
  // Senhas nunca são gravadas como texto: o bcrypt gera um hash (resumo que não pode ser desfeito).
  // No login, a senha digitada passa pelo mesmo cálculo e os resultados são comparados.
  // O 10 é o custo: quanto maior, mais lento fica para um invasor testar senhas em massa.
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
    // Os ids são gerados em ordem (1, 2, 3...); por isso os inserts seguintes usam números fixos:
    // 1 é o admin, 2 a 4 são os clientes e 5 a 9 são as oficinas.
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

// Exporta a conexão única: todos os services fazem import db from '../config/database'.
export default db;
