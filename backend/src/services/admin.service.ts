/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de service: aqui ficam as regras de negócio e o SQL. As funções recebem dados simples (ids e
 * objetos), nunca req ou res; por isso servem tanto para as rotas quanto para os testes automatizados.
 * Quando uma regra é violada, a função lança um AppError e para ali mesmo.
 * Este arquivo reúne as funções do painel do administrador: indicadores e CSV, aprovação de oficinas,
 * gestão de usuários, ranking, moderação de avaliações e notificações (usado por routes/admin.ts).
 */

import db from '../config/database';
import { AppError } from '../errors/AppError';
import { gerarCsv, CsvValue } from '../utils/csv';

import { recalcularNotaOficina } from './cliente.service';

// Regras do administrador: painel e CSV da plataforma, aprovação de oficinas,
// gestão de usuários, ranking, moderação de avaliações e notificações.

/**
 * Filtros opcionais para consulta e pesquisa de contas de clientes e oficinas no painel administrativo.
 */
export interface FiltrosUsuarios {
  tipo?: string;
  busca?: string;
  status?: string;
}

// ─── PAINEL E MÉTRICAS ──────────────────────────────

/**
 * Consolida e exporta as métricas operacionais e financeiras da plataforma TechMotors em formato CSV (`;`).
 * O relatório inclui indicadores globais (clientes, oficinas aprovadas/pendentes, agendamentos, taxa de conclusão,
 * avaliações visíveis e receita bruta estimada dos serviços concluídos), série histórica mensal, desempenho
 * por oficina e listagem detalhada de todos os agendamentos.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita soma o valor_estimado dos concluídos,
 * e não o total dos itens da OS.
 *
 * @returns Conteúdo completo do relatório gerencial formatado em CSV pronto para download.
 * @throws {Error} Caso ocorra falha nas consultas de agregação no SQLite.
 */
export function gerarCsvMetricas(): string {
  const totals = db
    .prepare(
      // Um SELECT com várias subconsultas (cada uma entre parênteses) devolve todos os totais numa única linha.
      `SELECT
           (SELECT COUNT(*) FROM usuarios WHERE tipo='cliente') AS total_clientes,
           (SELECT COUNT(*) FROM oficinas WHERE status_aprovacao='aprovada') AS total_oficinas,
           (SELECT COUNT(*) FROM oficinas WHERE status_aprovacao='pendente') AS pendentes,
           (SELECT COUNT(*) FROM agendamentos) AS total_agendamentos,
           (SELECT COUNT(*) FROM agendamentos WHERE status='concluido') AS concluidos,
           (SELECT COUNT(*) FROM avaliacoes WHERE ocultada=0) AS total_avaliacoes,
           (SELECT COALESCE(SUM(valor_estimado),0) FROM agendamentos WHERE status='concluido') AS receita_total`
    )
    .get() as Record<string, number>;
  // Operador ternário (condição ? valor1 : valor2): evita dividir por zero quando ainda não há agendamentos.
  // Math.round arredonda a porcentagem.
  const taxaConclusao =
    totals.total_agendamentos > 0 ? Math.round((totals.concluidos / totals.total_agendamentos) * 100) : 0;
  const rows: CsvValue[][] = [
    ['Indicador', 'Valor', '', '', '', '', '', ''],
    ['Clientes', totals.total_clientes, '', '', '', '', '', ''],
    ['Oficinas aprovadas', totals.total_oficinas, '', '', '', '', '', ''],
    ['Oficinas pendentes', totals.pendentes, '', '', '', '', '', ''],
    ['Agendamentos', totals.total_agendamentos, '', '', '', '', '', ''],
    ['Agendamentos concluídos', totals.concluidos, '', '', '', '', '', ''],
    ['Taxa de conclusão (%)', taxaConclusao, '', '', '', '', '', ''],
    ['Avaliações visíveis', totals.total_avaliacoes, '', '', '', '', '', ''],
    ['Receita total concluída (R$)', totals.receita_total, '', '', '', '', '', ''],
    ['', '', '', '', '', '', '', ''],
  ];

  const monthly = db
    .prepare(
      `SELECT substr(data_hora,1,7) AS mes, COUNT(*) AS total,
           SUM(CASE WHEN status='concluido' THEN 1 ELSE 0 END) AS concluidos,
           COALESCE(SUM(CASE WHEN status='concluido' THEN valor_estimado ELSE 0 END),0) AS receita
         FROM agendamentos
         GROUP BY substr(data_hora,1,7)
         ORDER BY mes`
    )
    .all() as Array<{ mes: string; total: number; concluidos: number; receita: number }>;
  rows.push(['Resumo mensal', '', '', '', '', '', '', '']);
  for (const month of monthly) {
    rows.push([month.mes, month.total, month.concluidos, month.receita, '', '', '', '']);
  }

  // LEFT JOIN mantém também as oficinas sem nenhum agendamento (com JOIN comum elas sumiriam da lista);
  // COUNT(DISTINCT a.id) conta os agendamentos de cada oficina.
  const workshops = db
    .prepare(
      `SELECT o.nome_fantasia, o.cidade, o.uf, o.nota_media, o.total_avaliacoes,
           u.status AS status_conta, o.status_aprovacao,
           COUNT(DISTINCT a.id) AS agendamentos
         FROM oficinas o
         JOIN usuarios u ON u.id=o.usuario_id
         LEFT JOIN agendamentos a ON a.oficina_id=o.usuario_id
         GROUP BY o.usuario_id
         ORDER BY o.nota_media DESC, o.total_avaliacoes DESC`
    )
    .all() as Array<{
    nome_fantasia: string;
    cidade: string | null;
    uf: string | null;
    nota_media: number;
    total_avaliacoes: number;
    status_conta: string;
    status_aprovacao: string;
    agendamentos: number;
  }>;
  rows.push(['Oficinas', '', '', '', '', '', '', '']);
  for (const workshop of workshops) {
    rows.push([
      workshop.nome_fantasia,
      workshop.cidade,
      workshop.uf,
      workshop.nota_media,
      workshop.total_avaliacoes,
      workshop.status_conta,
      workshop.status_aprovacao,
      workshop.agendamentos,
    ]);
  }

  const appointments = db
    .prepare(
      `SELECT a.data_hora, u.nome AS cliente, o.nome_fantasia, cs.nome AS servico,
           a.status, a.duracao_minutos, a.valor_estimado
         FROM agendamentos a
         JOIN usuarios u ON u.id=a.cliente_id
         JOIN oficinas o ON o.usuario_id=a.oficina_id
         JOIN catalogo_servicos cs ON cs.id=a.servico_id
         ORDER BY a.data_hora DESC`
    )
    .all() as Array<{
    data_hora: string;
    cliente: string;
    nome_fantasia: string;
    servico: string;
    status: string;
    duracao_minutos: number;
    valor_estimado: number | null;
  }>;
  rows.push(['Agendamentos', '', '', '', '', '', '', '']);
  for (const appointment of appointments) {
    rows.push([
      appointment.data_hora,
      appointment.cliente,
      appointment.nome_fantasia,
      appointment.servico,
      appointment.status,
      appointment.duracao_minutos,
      appointment.valor_estimado,
      '',
    ]);
  }

  return gerarCsv(
    [
      'Indicador / Data',
      'Valor / Agendamentos',
      'Concluídos',
      'Receita / Nota',
      'Avaliações',
      'Status da conta',
      'Status de aprovação',
      'Agendamentos',
    ],
    rows
  );
}

/**
 * Reúne os indicadores executivos exibidos no dashboard principal do administrador da TechMotors:
 * totais de clientes, oficinas aprovadas e aguardando aprovação, volume total e concluído de agendamentos,
 * avaliações visíveis, receita total estimada de serviços concluídos, taxa percentual de conclusão,
 * evolução dos últimos 6 meses, top 5 oficinas por nota média e os 10 agendamentos mais recentes.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita total soma o valor_estimado dos
 * concluídos, e não o total dos itens da OS.
 *
 * @returns Objeto consolidado com todas as métricas e listas resumidas do painel administrativo.
 * @throws {Error} Caso ocorra falha ao executar as consultas de agregação no banco de dados.
 */
export function carregarDashboard() {
  // Cada linha faz uma consulta de contagem; (... as any).c pega o campo c da linha devolvida.
  const total_clientes = (db.prepare("SELECT COUNT(*) as c FROM usuarios WHERE tipo='cliente'").get() as any).c;
  const total_oficinas = (
    db.prepare("SELECT COUNT(*) as c FROM oficinas WHERE status_aprovacao='aprovada'").get() as any
  ).c;
  const pendentes = (db.prepare("SELECT COUNT(*) as c FROM oficinas WHERE status_aprovacao='pendente'").get() as any).c;
  const total_agendamentos = (db.prepare('SELECT COUNT(*) as c FROM agendamentos').get() as any).c;
  const concluidos = (db.prepare("SELECT COUNT(*) as c FROM agendamentos WHERE status='concluido'").get() as any).c;
  const total_avaliacoes = (db.prepare('SELECT COUNT(*) as c FROM avaliacoes WHERE ocultada=0').get() as any).c;
  const receita_total = (
    db.prepare("SELECT COALESCE(SUM(valor_estimado),0) as t FROM agendamentos WHERE status='concluido'").get() as any
  ).t;

  // Taxa de conclusão
  const taxa_conclusao = total_agendamentos > 0 ? Math.round((concluidos / total_agendamentos) * 100) : 0;

  // Agendamentos por mês (últimos 6 meses)
  const por_mes = db
    .prepare(
      `SELECT substr(data_hora,1,7) as mes, COUNT(*) as total,
       SUM(CASE WHEN status='concluido' THEN 1 ELSE 0 END) as concluidos
       FROM agendamentos
       GROUP BY substr(data_hora,1,7)
       ORDER BY mes DESC LIMIT 6`
    )
    .all();

  // Top oficinas por nota
  const top_oficinas = db
    .prepare(
      `SELECT o.nome_fantasia, o.nota_media, o.total_avaliacoes
       FROM oficinas o WHERE o.status_aprovacao='aprovada' AND o.total_avaliacoes > 0
       ORDER BY o.nota_media DESC LIMIT 5`
    )
    .all();

  const recentes = db
    .prepare(
      `SELECT a.*, u.nome AS cliente, o.nome_fantasia, cs.nome AS servico
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id
       JOIN oficinas o ON o.usuario_id=a.oficina_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       ORDER BY a.criado_em DESC LIMIT 10`
    )
    .all();

  return {
    total_clientes,
    total_oficinas,
    pendentes,
    total_agendamentos,
    concluidos,
    total_avaliacoes,
    receita_total,
    taxa_conclusao,
    por_mes,
    top_oficinas,
    recentes,
  };
}

// ─── APROVAÇÃO DE OFICINAS ──────────────────────────

/**
 * Lista todas as oficinas recém-cadastradas com `status_aprovacao = 'pendente'`,
 * ordenadas por ordem cronológica de cadastro (fila FIFO de análise de credenciamento).
 *
 * @returns Lista de oficinas pendentes combinadas com os dados de contato do usuário responsável.
 * @throws {Error} Caso ocorra falha na consulta SQLite.
 */
export function listarOficinasPendentes() {
  return db
    .prepare(
      `SELECT o.*, u.nome, u.email, u.telefone, u.criado_em
       FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
       WHERE o.status_aprovacao='pendente' ORDER BY u.criado_em`
    )
    .all();
}

/**
 * Busca os dados cadastrais completos de uma oficina específica e o catálogo de serviços oferecidos por ela,
 * permitindo ao administrador inspecionar o estabelecimento antes de aprovar, rejeitar ou auditar a conta.
 *
 * @param oficinaId - ID de usuário (`usuario_id`) da oficina consultada.
 * @returns Objeto contendo os dados cadastrais da `oficina` e a lista de `servicos` vinculados.
 * @throws {AppError} 404 caso nenhuma oficina seja encontrada para o ID informado.
 */
export function buscarOficina(oficinaId: number) {
  const oficina = db
    .prepare(
      `SELECT o.*, u.nome, u.email, u.telefone, u.criado_em, u.status
       FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id WHERE o.usuario_id=?`
    )
    .get(oficinaId);
  if (!oficina) throw new AppError(404, 'Oficina não encontrada');
  const servicos = db
    .prepare(
      `SELECT os.*, cs.nome FROM oficina_servicos os JOIN catalogo_servicos cs ON cs.id=os.servico_id WHERE os.oficina_id=?`
    )
    .all(oficinaId);
  return { oficina, servicos };
}

/**
 * Aprova o credenciamento de uma oficina na TechMotors, registrando a auditoria (`aprovado_por` e `aprovado_em`)
 * e alterando o status da conta de usuário para `'ativo'`, tornando a oficina visível para agendamentos de clientes.
 *
 * @param adminId - ID do administrador que realizou a aprovação.
 * @param oficinaId - ID de usuário (`usuario_id`) da oficina a ser aprovada.
 * @returns Não retorna valor (`void`).
 * @throws {AppError} 404 caso o ID informado não pertença a uma oficina cadastrada.
 */
export function aprovarOficina(adminId: number, oficinaId: number): void {
  // aprovado_em é gravado em UTC (toISOString), diferente das demais datas, que usam o horário do processo.
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const resultado = db
    .prepare("UPDATE oficinas SET status_aprovacao='aprovada', aprovado_por=?, aprovado_em=? WHERE usuario_id=?")
    .run(adminId, now, oficinaId);
  // Sem oficina com esse id, a conta não pode ser ativada (seria a de outro usuário).
  if (resultado.changes === 0) throw new AppError(404, 'Oficina não encontrada');
  db.prepare("UPDATE usuarios SET status='ativo' WHERE id=?").run(oficinaId);
  // DESVIO CONHECIDO (Quadro 66 do TCC): a aprovação não gera notificação; a oficina só
  // descobre a decisão ao entrar no sistema (tela de aguardo, botão "Verificar aprovação").
}

/**
 * Rejeita o credenciamento de uma oficina pendente e armazena o motivo informado pelo administrador,
 * mantendo a oficina fora da vitrine pública de agendamentos da TechMotors.
 *
 * @param oficinaId - ID de usuário (`usuario_id`) da oficina a ser rejeitada.
 * @param motivo - Justificativa opcional da reprovação do cadastro.
 * @returns Não retorna valor (`void`).
 * @throws {AppError} 404 caso nenhuma oficina seja encontrada com o ID informado.
 */
export function rejeitarOficina(oficinaId: number, motivo?: string): void {
  const resultado = db
    .prepare("UPDATE oficinas SET status_aprovacao='rejeitada', motivo_rejeicao=? WHERE usuario_id=?")
    .run(motivo || '', oficinaId);
  if (resultado.changes === 0) throw new AppError(404, 'Oficina não encontrada');
  // DESVIO CONHECIDO (Quadro 66 do TCC): a rejeição também não gera notificação, e a conta
  // continua "pendente_aprovacao"; o motivo aparece na tela de aguardo quando a oficina faz login.
}

// ─── USUÁRIOS ───────────────────────────────────────

/**
 * Colunas de `usuarios` que o painel do administrador pode receber. Lista explícita em vez de `SELECT *`
 * para que o hash da senha nunca saia na resposta da API.
 */
const COLUNAS_USUARIO_ADMIN = 'id, nome, email, telefone, tipo, status, foto_url, criado_em, atualizado_em';

/**
 * Lista todos os usuários da plataforma que não são administradores (`cliente` e `oficina`),
 * permitindo filtragem combinada por tipo de perfil, status da conta e busca textual parcial por nome ou e-mail.
 *
 * @param filtros - Critérios opcionais de filtragem (`tipo`, `status` e termo de `busca`).
 * @returns Lista de registros de usuários ordenada dos mais recentes para os mais antigos.
 * @throws {Error} Caso ocorra falha na execução da consulta SQL.
 */
export function listarUsuarios(filtros: FiltrosUsuarios) {
  const { tipo, busca, status } = filtros;
  // Consulta montada aos poucos: cada filtro preenchido acrescenta um trecho ao SQL e o valor dele em params.
  // LIKE com % procura o texto em qualquer parte do nome ou do e-mail.
  let sql = `SELECT ${COLUNAS_USUARIO_ADMIN} FROM usuarios WHERE tipo<>'admin'`;
  const params: any[] = [];
  if (tipo) {
    sql += ' AND tipo=?';
    params.push(tipo);
  }
  if (status) {
    sql += ' AND status=?';
    params.push(status);
  }
  if (busca) {
    sql += ' AND (nome LIKE ? OR email LIKE ?)';
    params.push(`%${busca}%`, `%${busca}%`);
  }
  sql += ' ORDER BY criado_em DESC';
  return db.prepare(sql).all(...params);
}

/**
 * Carrega o dossiê completo de um usuário para inspeção administrativa.
 * Para clientes, agrega CPF, veículos cadastrados, histórico dos últimos 20 agendamentos e avaliações feitas;
 * para oficinas, agrega dados empresariais, catálogo de serviços, últimos 20 agendamentos e avaliações recebidas.
 *
 * @param usuarioId - ID do usuário a ser inspecionado.
 * @returns Objeto contendo os dados base da conta (`user`) e as entidades relacionadas (`extra`).
 * @throws {AppError} 404 caso o usuário não exista no banco de dados.
 */
export function buscarUsuario(usuarioId: number) {
  const user = db.prepare(`SELECT ${COLUNAS_USUARIO_ADMIN} FROM usuarios WHERE id=?`).get(usuarioId) as any;
  if (!user) throw new AppError(404, 'Usuário não encontrado');

  // extra muda conforme o perfil: cliente recebe CPF, veículos, agendamentos e avaliações feitas;
  // oficina recebe dados da empresa, serviços, agendamentos e avaliações recebidas.
  const extra: any = {};
  if (user.tipo === 'cliente') {
    extra.cpf = (db.prepare('SELECT cpf FROM clientes WHERE usuario_id=?').get(usuarioId) as any)?.cpf;
    extra.veiculos = db.prepare('SELECT * FROM veiculos WHERE cliente_id=?').all(usuarioId);
    extra.agendamentos = db
      .prepare(
        `SELECT a.*, o.nome_fantasia, cs.nome AS servico FROM agendamentos a
         JOIN oficinas o ON o.usuario_id=a.oficina_id JOIN catalogo_servicos cs ON cs.id=a.servico_id
         WHERE a.cliente_id=? ORDER BY a.data_hora DESC LIMIT 20`
      )
      .all(usuarioId);
    extra.avaliacoes = db
      .prepare(
        `SELECT av.*, o.nome_fantasia FROM avaliacoes av JOIN oficinas o ON o.usuario_id=av.oficina_id WHERE av.cliente_id=?`
      )
      .all(usuarioId);
  } else if (user.tipo === 'oficina') {
    extra.oficina = db.prepare('SELECT * FROM oficinas WHERE usuario_id=?').get(usuarioId);
    extra.servicos = db
      .prepare(
        `SELECT os.*, cs.nome, cs.categoria FROM oficina_servicos os JOIN catalogo_servicos cs ON cs.id=os.servico_id WHERE os.oficina_id=?`
      )
      .all(usuarioId);
    extra.agendamentos = db
      .prepare(
        `SELECT a.*, u.nome AS cliente_nome, cs.nome AS servico FROM agendamentos a
         JOIN usuarios u ON u.id=a.cliente_id JOIN catalogo_servicos cs ON cs.id=a.servico_id
         WHERE a.oficina_id=? ORDER BY a.data_hora DESC LIMIT 20`
      )
      .all(usuarioId);
    extra.avaliacoes = db
      .prepare(
        `SELECT av.*, u.nome AS cliente_nome FROM avaliacoes av JOIN usuarios u ON u.id=av.cliente_id WHERE av.oficina_id=?`
      )
      .all(usuarioId);
  }

  return { user, extra };
}

/**
 * Altera o status operacional da conta de um cliente ou oficina (`'ativo'`, `'inativo'` ou `'bloqueado'`).
 * Aplica trava de segurança que impede que um administrador desative ou bloqueie a própria conta
 * ou a conta de outro administrador, evitando que a plataforma fique sem governança.
 * DESVIO CONHECIDO (Quadro 66 do TCC): só "bloqueado" impede o acesso (login e
 * middleware autenticar); "inativo" é gravado, mas não restringe o uso do sistema.
 *
 * @param adminId - ID do administrador que está executando a alteração.
 * @param usuarioId - ID do usuário-alvo cujo status será modificado.
 * @param status - Novo status da conta (`'ativo'`, `'inativo'` ou `'bloqueado'`).
 * @returns Não retorna valor (`void`).
 * @throws {AppError} 400 para status inválido; 404 se usuário não existir; 403 se o alvo for um administrador.
 */
export function alterarStatusUsuario(adminId: number, usuarioId: number, status: string): void {
  // Ordem das checagens: status válido, usuário existe, não é a própria conta, não é outro admin. Só então grava.
  if (!['ativo', 'inativo', 'bloqueado'].includes(status)) throw new AppError(400, 'Status inválido');

  const usuario = db.prepare('SELECT tipo FROM usuarios WHERE id=?').get(usuarioId) as { tipo: string } | undefined;
  if (!usuario) throw new AppError(404, 'Usuário não encontrado');
  if (usuarioId === adminId) throw new AppError(403, 'Você não pode alterar o status da sua própria conta.');
  if (usuario.tipo === 'admin') throw new AppError(403, 'Não é permitido alterar o status de outro administrador.');

  db.prepare('UPDATE usuarios SET status=? WHERE id=?').run(status, usuarioId);
}

// ─── RANKING ────────────────────────────────────────

/**
 * Gera os dois rankings comparativos de desempenho das oficinas aprovadas na TechMotors:
 * classificação por reputação (`por_nota`, ordenada por nota média e volume de avaliações)
 * e classificação por volume (`por_volume`, ordenada pelo total de agendamentos e exibindo também concluídos
 * e receita).
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita do ranking soma o valor_estimado dos concluídos.
 *
 * @returns Objeto contendo as listas `por_nota` e `por_volume`.
 * @throws {Error} Caso ocorra falha nas consultas de agregação no SQLite.
 */
export function carregarRanking() {
  const por_nota = db
    .prepare(
      `SELECT o.usuario_id, o.nome_fantasia, o.nota_media, o.total_avaliacoes, o.cidade, o.uf
       FROM oficinas o WHERE o.status_aprovacao='aprovada'
       ORDER BY o.nota_media DESC, o.total_avaliacoes DESC`
    )
    .all();

  // Segunda lista do ranking: a mesma base de oficinas, agora ordenada pelo número de agendamentos.
  const por_volume = db
    .prepare(
      `SELECT o.usuario_id, o.nome_fantasia, COUNT(a.id) as total_agendamentos,
       SUM(CASE WHEN a.status='concluido' THEN 1 ELSE 0 END) as concluidos,
       COALESCE(SUM(CASE WHEN a.status='concluido' THEN a.valor_estimado ELSE 0 END), 0) as receita
       FROM oficinas o LEFT JOIN agendamentos a ON a.oficina_id=o.usuario_id
       WHERE o.status_aprovacao='aprovada'
       GROUP BY o.usuario_id
       ORDER BY total_agendamentos DESC`
    )
    .all();

  return { por_nota, por_volume };
}

// ─── MODERAÇÃO DE AVALIAÇÕES ────────────────────────

/**
 * Lista todas as avaliações registradas pelos clientes sobre os atendimentos das oficinas
 * (incluindo as visíveis e as ocultadas pela moderação), ordenadas da mais recente para a mais antiga.
 *
 * @returns Lista de avaliações enriquecida com o nome do cliente autor e o nome fantasia da oficina avaliada.
 * @throws {Error} Caso ocorra falha na execução da consulta SQL.
 */
export function listarAvaliacoes() {
  return db
    .prepare(
      `SELECT av.*, u_cli.nome AS cliente_nome, o.nome_fantasia
       FROM avaliacoes av
       JOIN usuarios u_cli ON u_cli.id=av.cliente_id
       JOIN oficinas o ON o.usuario_id=av.oficina_id
       ORDER BY av.criado_em DESC`
    )
    .all();
}

/**
 * Identifica a oficina vinculada a uma avaliação moderada e recalcula imediatamente sua nota média
 * e seu total de avaliações visíveis, garantindo que avaliações ocultadas não impactem o ranking.
 *
 * @param avaliacaoId - ID da avaliação que teve a visibilidade alterada.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha ao consultar a avaliação ou atualizar as métricas da oficina.
 */
function recalcularNotaDaAvaliacao(avaliacaoId: number): void {
  const av = db.prepare('SELECT oficina_id FROM avaliacoes WHERE id=?').get(avaliacaoId) as any;
  if (av) recalcularNotaOficina(av.oficina_id);
}

/**
 * Oculta uma avaliação inadequada ou ofensiva (`ocultada = 1`) na vitrine pública da oficina
 * e recalcula a nota média do estabelecimento desconsiderando essa avaliação.
 *
 * @param avaliacaoId - ID da avaliação a ser ocultada pelo administrador.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha na atualização do registro ou no recálculo da média da oficina.
 */
export function ocultarAvaliacao(avaliacaoId: number): void {
  // A avaliação não é apagada, só escondida (ocultada = 1): o administrador pode restaurá-la depois.
  // A nota da oficina é recalculada sem ela.
  db.prepare('UPDATE avaliacoes SET ocultada=1 WHERE id=?').run(avaliacaoId);
  recalcularNotaDaAvaliacao(avaliacaoId);
}

/**
 * Restaura a visibilidade pública de uma avaliação previamente ocultada (`ocultada = 0`)
 * e recalcula a nota média e o total de avaliações da oficina para voltar a contabilizá-la.
 *
 * @param avaliacaoId - ID da avaliação a ser restaurada pelo administrador.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha na atualização do registro ou no recálculo da média da oficina.
 */
export function restaurarAvaliacao(avaliacaoId: number): void {
  db.prepare('UPDATE avaliacoes SET ocultada=0 WHERE id=?').run(avaliacaoId);
  recalcularNotaDaAvaliacao(avaliacaoId);
}

// ─── NOTIFICAÇÕES ───────────────────────────────────

/**
 * Recupera as 50 notificações mais recentes destinadas ao administrador (ex.: alertas de novas oficinas
 * aguardando aprovação) e contabiliza o total de notificações ainda não lidas.
 *
 * @param adminId - ID do usuário administrador autenticado.
 * @returns Objeto contendo a lista de `notificacoes` e o contador `nao_lidas`.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarNotificacoes(adminId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(adminId);
  const naoLidas = (
    db.prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0').get(adminId) as any
  ).total;
  return { notificacoes, nao_lidas: naoLidas };
}

/**
 * Marca todas as notificações do administrador autenticado como lidas (`lida = 1`).
 *
 * @param adminId - ID do usuário administrador autenticado.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha ao atualizar os registros no SQLite.
 */
export function marcarTodasComoLidas(adminId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(adminId);
}
