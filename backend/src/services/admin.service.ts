import db from '../config/database';
import { AppError } from '../errors/AppError';
import { gerarCsv, CsvValue } from '../utils/csv';

import { recalcularNotaOficina } from './cliente.service';

// Regras do administrador: painel e CSV da plataforma, aprovação de oficinas,
// gestão de usuários, ranking, moderação de avaliações e notificações.

export interface FiltrosUsuarios {
  tipo?: string;
  busca?: string;
  status?: string;
}

// ─── PAINEL E MÉTRICAS ──────────────────────────────

// Indicadores, resumo mensal, oficinas e agendamentos em CSV (separador ";").
export function gerarCsvMetricas(): string {
  const totals = db
    .prepare(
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

// Totais da plataforma, taxa de conclusão, agendamentos por mês, melhores oficinas e últimos agendamentos.
export function carregarDashboard() {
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

export function listarOficinasPendentes() {
  return db
    .prepare(
      `SELECT o.*, u.nome, u.email, u.telefone, u.criado_em
       FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
       WHERE o.status_aprovacao='pendente' ORDER BY u.criado_em`
    )
    .all();
}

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

// Aprovar registra quem aprovou e quando, e ativa a conta da oficina.
export function aprovarOficina(adminId: number, oficinaId: number): void {
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const resultado = db
    .prepare("UPDATE oficinas SET status_aprovacao='aprovada', aprovado_por=?, aprovado_em=? WHERE usuario_id=?")
    .run(adminId, now, oficinaId);
  // Sem oficina com esse id, a conta não pode ser ativada (seria a de outro usuário).
  if (resultado.changes === 0) throw new AppError(404, 'Oficina não encontrada');
  db.prepare("UPDATE usuarios SET status='ativo' WHERE id=?").run(oficinaId);
}

export function rejeitarOficina(oficinaId: number, motivo?: string): void {
  const resultado = db
    .prepare("UPDATE oficinas SET status_aprovacao='rejeitada', motivo_rejeicao=? WHERE usuario_id=?")
    .run(motivo || '', oficinaId);
  if (resultado.changes === 0) throw new AppError(404, 'Oficina não encontrada');
}

// ─── USUÁRIOS ───────────────────────────────────────

// Lista clientes e oficinas (nunca administradores), com filtros opcionais.
export function listarUsuarios(filtros: FiltrosUsuarios) {
  const { tipo, busca, status } = filtros;
  let sql = "SELECT * FROM usuarios WHERE tipo<>'admin'";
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

// Detalhes completos de um usuário, com os dados específicos de cliente ou oficina.
export function buscarUsuario(usuarioId: number) {
  const user = db.prepare('SELECT * FROM usuarios WHERE id=?').get(usuarioId) as any;
  if (!user) throw new AppError(404, 'Usuário não encontrado');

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

// Contas de administrador ficam fora desta gestão: um admin não pode bloquear a si mesmo
// nem outro admin (a plataforma poderia ficar sem ninguém para administrá-la).
export function alterarStatusUsuario(adminId: number, usuarioId: number, status: string): void {
  if (!['ativo', 'inativo', 'bloqueado'].includes(status)) throw new AppError(400, 'Status inválido');

  const usuario = db.prepare('SELECT tipo FROM usuarios WHERE id=?').get(usuarioId) as { tipo: string } | undefined;
  if (!usuario) throw new AppError(404, 'Usuário não encontrado');
  if (usuarioId === adminId) throw new AppError(403, 'Você não pode alterar o status da sua própria conta.');
  if (usuario.tipo === 'admin') throw new AppError(403, 'Não é permitido alterar o status de outro administrador.');

  db.prepare('UPDATE usuarios SET status=? WHERE id=?').run(status, usuarioId);
}

// ─── RANKING ────────────────────────────────────────

export function carregarRanking() {
  const por_nota = db
    .prepare(
      `SELECT o.usuario_id, o.nome_fantasia, o.nota_media, o.total_avaliacoes, o.cidade, o.uf
       FROM oficinas o WHERE o.status_aprovacao='aprovada'
       ORDER BY o.nota_media DESC, o.total_avaliacoes DESC`
    )
    .all();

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

// Avaliação ocultada sai da nota média da oficina; restaurada, volta a contar.
function recalcularNotaDaAvaliacao(avaliacaoId: number): void {
  const av = db.prepare('SELECT oficina_id FROM avaliacoes WHERE id=?').get(avaliacaoId) as any;
  if (av) recalcularNotaOficina(av.oficina_id);
}

export function ocultarAvaliacao(avaliacaoId: number): void {
  db.prepare('UPDATE avaliacoes SET ocultada=1 WHERE id=?').run(avaliacaoId);
  recalcularNotaDaAvaliacao(avaliacaoId);
}

export function restaurarAvaliacao(avaliacaoId: number): void {
  db.prepare('UPDATE avaliacoes SET ocultada=0 WHERE id=?').run(avaliacaoId);
  recalcularNotaDaAvaliacao(avaliacaoId);
}

// ─── NOTIFICAÇÕES ───────────────────────────────────

export function listarNotificacoes(adminId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(adminId);
  const naoLidas = (
    db.prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0').get(adminId) as any
  ).total;
  return { notificacoes, nao_lidas: naoLidas };
}

export function marcarTodasComoLidas(adminId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(adminId);
}
