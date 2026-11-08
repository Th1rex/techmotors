import db from '../config/database';
import { AppError } from '../errors/AppError';
import { gerarCsv, CsvValue } from '../utils/csv';

// Regras da oficina: aprovação, perfil, serviços próprios, disponibilidade semanal,
// bloqueios de datas, métricas (painel e CSV) e notificações.

export interface DadosPerfilOficina {
  nome?: string;
  telefone?: string;
  nome_fantasia?: string;
  razao_social?: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
}

export interface DiaDisponibilidade {
  dia_semana: number;
  hora_inicio: string;
  hora_fim: string;
  ativo: boolean;
}

export interface DadosBloqueio {
  data_inicio?: string;
  data_fim?: string;
  motivo?: string;
}

export interface DadosServicoOficina {
  nome?: unknown;
  categoria?: unknown;
  descricao?: unknown;
  preco_modalidade?: unknown;
  preco?: unknown;
  duracao?: unknown;
}

// ─── APROVAÇÃO E PERFIL ─────────────────────────────

export function buscarStatus(oficinaId: number) {
  return db.prepare('SELECT * FROM oficinas WHERE usuario_id=?').get(oficinaId) || null;
}

// Só oficina aprovada pelo administrador acessa os recursos da área da oficina.
export function exigirOficinaAprovada(oficinaId: number): void {
  const oficina = db
    .prepare('SELECT status_aprovacao, motivo_rejeicao FROM oficinas WHERE usuario_id=?')
    .get(oficinaId) as { status_aprovacao: string; motivo_rejeicao: string | null } | undefined;

  if (!oficina || oficina.status_aprovacao !== 'aprovada') {
    throw new AppError(403, 'Sua oficina precisa ser aprovada pelo administrador para acessar este recurso.', {
      status_aprovacao: oficina?.status_aprovacao || 'pendente',
      motivo_rejeicao: oficina?.motivo_rejeicao || null,
    });
  }
}

export function buscarPerfil(oficinaId: number) {
  return db
    .prepare(
      `SELECT o.*, u.nome, u.email, u.telefone FROM oficinas o
       JOIN usuarios u ON u.id=o.usuario_id WHERE o.usuario_id=?`
    )
    .get(oficinaId);
}

export function atualizarPerfil(oficinaId: number, dados: DadosPerfilOficina): void {
  const { nome, telefone, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep } = dados;
  db.prepare('UPDATE usuarios SET nome=?, telefone=? WHERE id=?').run(nome, telefone, oficinaId);
  db.prepare(
    'UPDATE oficinas SET nome_fantasia=?, razao_social=?, logradouro=?, numero=?, bairro=?, cidade=?, uf=?, cep=? WHERE usuario_id=?'
  ).run(nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep, oficinaId);
}

// ─── DISPONIBILIDADE E BLOQUEIOS ────────────────────

export function listarDisponibilidade(oficinaId: number) {
  return db.prepare('SELECT * FROM disponibilidade WHERE oficina_id=?').all(oficinaId);
}

// Substitui a grade semanal inteira; dias inativos ou sem horário não são gravados.
export function salvarDisponibilidade(oficinaId: number, dias: DiaDisponibilidade[]): void {
  const transaction = db.transaction(() => {
    db.prepare('DELETE FROM disponibilidade WHERE oficina_id=?').run(oficinaId);
    for (const d of dias) {
      if (d.ativo && d.hora_inicio && d.hora_fim) {
        db.prepare(
          'INSERT INTO disponibilidade (oficina_id, dia_semana, hora_inicio, hora_fim, ativo) VALUES (?, ?, ?, ?, 1)'
        ).run(oficinaId, d.dia_semana, d.hora_inicio, d.hora_fim);
      }
    }
  });
  transaction();
}

export function listarBloqueios(oficinaId: number) {
  return db.prepare('SELECT * FROM bloqueios WHERE oficina_id=? ORDER BY data_inicio DESC').all(oficinaId);
}

// Data e hora como envia o campo datetime-local (AAAA-MM-DDTHH:MM, segundos opcionais;
// aceita espaço no lugar do "T"). Devolve o instante em milissegundos ou null se for inválida.
function lerDataHora(valor: unknown): number | null {
  if (typeof valor !== 'string') return null;
  const partes = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(valor);
  if (!partes) return null;
  const [ano, mes, dia, hora, minuto, segundo] = partes.slice(1).map((p) => Number(p || 0));
  const instante = new Date(Date.UTC(ano, mes - 1, dia, hora, minuto, segundo));
  // O Date corrige datas impossíveis (31/02 vira 03/03): só é válida se nada mudou.
  const igual =
    instante.getUTCFullYear() === ano &&
    instante.getUTCMonth() === mes - 1 &&
    instante.getUTCDate() === dia &&
    instante.getUTCHours() === hora &&
    instante.getUTCMinutes() === minuto &&
    instante.getUTCSeconds() === segundo;
  return igual ? instante.getTime() : null;
}

export function criarBloqueio(oficinaId: number, dados: DadosBloqueio): void {
  const { data_inicio, data_fim, motivo } = dados;
  const inicio = lerDataHora(data_inicio);
  const fim = lerDataHora(data_fim);
  if (inicio === null || fim === null) {
    throw new AppError(422, 'Informe o início e o fim do bloqueio com data e hora válidas.');
  }
  if (fim <= inicio) throw new AppError(422, 'O fim do bloqueio deve ser depois do início.');

  db.prepare('INSERT INTO bloqueios (oficina_id, data_inicio, data_fim, motivo) VALUES (?, ?, ?, ?)').run(
    oficinaId,
    data_inicio,
    data_fim,
    motivo || ''
  );
}

export function removerBloqueio(oficinaId: number, bloqueioId: number): void {
  db.prepare('DELETE FROM bloqueios WHERE id=? AND oficina_id=?').run(bloqueioId, oficinaId);
}

// ─── SERVIÇOS PRÓPRIOS ──────────────────────────────

export function listarServicos(oficinaId: number) {
  const meus = db
    .prepare(
      `SELECT os.*, cs.nome AS servico_nome, cs.categoria, cs.descricao
         FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         WHERE os.oficina_id=?
         ORDER BY cs.categoria, cs.nome`
    )
    .all(oficinaId);
  const categorias = db
    .prepare(
      `SELECT DISTINCT cs.categoria FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         WHERE os.oficina_id=? AND cs.categoria IS NOT NULL
         ORDER BY cs.categoria`
    )
    .all(oficinaId);
  return { meus_servicos: meus, categorias };
}

// Nome (até 100), categoria (até 80), modalidade de preço, preço (exceto orçamento) e duração (1 a 1440 min).
function validarServicoOficina(servico: DadosServicoOficina): string | null {
  if (typeof servico.nome !== 'string' || !servico.nome.trim()) return 'Nome do serviço é obrigatório.';
  if (servico.nome.trim().length > 100) return 'O nome deve ter no máximo 100 caracteres.';
  if (typeof servico.categoria !== 'string' || !servico.categoria.trim()) return 'Categoria é obrigatória.';
  if (servico.categoria.trim().length > 80) return 'A categoria deve ter no máximo 80 caracteres.';
  if (!['fixo', 'a_partir_de', 'orcamento'].includes(servico.preco_modalidade as string)) {
    return 'Modalidade de preço inválida.';
  }
  if (servico.preco_modalidade !== 'orcamento') {
    const preco = Number(servico.preco);
    if (servico.preco === '' || servico.preco == null || !Number.isFinite(preco) || preco < 0) {
      return 'Informe um preço válido para este serviço.';
    }
  }
  const duracao = Number(servico.duracao);
  if (!Number.isInteger(duracao) || duracao < 1 || duracao > 1440) {
    return 'A duração deve ser um número entre 1 e 1440 minutos.';
  }
  return null;
}

// Cada oficina tem o próprio registro no catálogo, para editar nome e categoria sem afetar as demais.
export function criarServico(oficinaId: number, dados: DadosServicoOficina): void {
  const { nome, categoria, descricao, preco_modalidade, preco, duracao } = dados;
  const validationError = validarServicoOficina({ nome, categoria, preco_modalidade, preco, duracao });
  if (validationError) throw new AppError(400, validationError);

  const transaction = db.transaction(() => {
    const service = db
      .prepare('INSERT INTO catalogo_servicos (nome, categoria, descricao) VALUES (?, ?, ?)')
      .run(
        (nome as string).trim(),
        (categoria as string).trim(),
        typeof descricao === 'string' ? descricao.trim() : ''
      );
    db.prepare(
      'INSERT INTO oficina_servicos (oficina_id, servico_id, preco_modalidade, preco, duracao_minutos) VALUES (?, ?, ?, ?, ?)'
    ).run(
      oficinaId,
      service.lastInsertRowid,
      preco_modalidade,
      preco_modalidade === 'orcamento' ? null : Number(preco),
      Number(duracao)
    );
  });
  transaction();
}

export function atualizarServico(oficinaId: number, ofertaId: number, dados: DadosServicoOficina): void {
  const { nome, categoria, descricao, preco_modalidade, preco, duracao } = dados;
  const validationError = validarServicoOficina({ nome, categoria, preco_modalidade, preco, duracao });
  if (validationError) throw new AppError(400, validationError);

  const offering = db
    .prepare('SELECT servico_id FROM oficina_servicos WHERE id=? AND oficina_id=?')
    .get(ofertaId, oficinaId) as { servico_id: number } | undefined;
  if (!offering) throw new AppError(404, 'Serviço não encontrado.');

  const transaction = db.transaction(() => {
    db.prepare('UPDATE catalogo_servicos SET nome=?, categoria=?, descricao=? WHERE id=?').run(
      (nome as string).trim(),
      (categoria as string).trim(),
      typeof descricao === 'string' ? descricao.trim() : '',
      offering.servico_id
    );
    db.prepare(
      'UPDATE oficina_servicos SET preco_modalidade=?, preco=?, duracao_minutos=? WHERE id=? AND oficina_id=?'
    ).run(
      preco_modalidade,
      preco_modalidade === 'orcamento' ? null : Number(preco),
      Number(duracao),
      ofertaId,
      oficinaId
    );
  });
  transaction();
}

export function removerServico(oficinaId: number, ofertaId: number): void {
  const result = db.prepare('DELETE FROM oficina_servicos WHERE id=? AND oficina_id=?').run(ofertaId, oficinaId);
  if (!result.changes) throw new AppError(404, 'Serviço não encontrado.');
}

// ─── MÉTRICAS ───────────────────────────────────────

// Indicadores e histórico de atendimentos concluídos em CSV (separador ";").
export function gerarCsvMetricas(oficinaId: number): string {
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS total_agendamentos,
           SUM(CASE WHEN status='solicitado' THEN 1 ELSE 0 END) AS solicitados,
           SUM(CASE WHEN status='confirmado' THEN 1 ELSE 0 END) AS confirmados,
           SUM(CASE WHEN status='em_andamento' THEN 1 ELSE 0 END) AS em_andamento,
           SUM(CASE WHEN status='concluido' THEN 1 ELSE 0 END) AS concluidos,
           SUM(CASE WHEN status='cancelado' THEN 1 ELSE 0 END) AS cancelados,
           SUM(CASE WHEN status='recusado' THEN 1 ELSE 0 END) AS recusados,
           COALESCE(SUM(CASE WHEN status='concluido' THEN valor_estimado ELSE 0 END),0) AS receita_total,
           COALESCE(SUM(CASE WHEN status='concluido' AND substr(data_hora,1,7)=? THEN valor_estimado ELSE 0 END),0) AS receita_mes,
           SUM(CASE WHEN substr(data_hora,1,7)=? THEN 1 ELSE 0 END) AS agendamentos_mes
         FROM agendamentos WHERE oficina_id=?`
    )
    .get(new Date().toISOString().substring(0, 7), new Date().toISOString().substring(0, 7), oficinaId) as Record<
    string,
    number | null
  >;
  const workshop = db
    .prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?')
    .get(oficinaId) as { nota_media: number; total_avaliacoes: number };
  const rows: CsvValue[][] = [
    ['Indicador', 'Valor', '', '', '', '', ''],
    ['Agendamentos totais', totals.total_agendamentos, '', '', '', '', ''],
    ['Solicitados', totals.solicitados, '', '', '', '', ''],
    ['Confirmados', totals.confirmados, '', '', '', '', ''],
    ['Em andamento', totals.em_andamento, '', '', '', '', ''],
    ['Concluídos', totals.concluidos, '', '', '', '', ''],
    ['Cancelados', totals.cancelados, '', '', '', '', ''],
    ['Recusados', totals.recusados, '', '', '', '', ''],
    ['Receita total concluída (R$)', totals.receita_total, '', '', '', '', ''],
    ['Receita do mês (R$)', totals.receita_mes, '', '', '', '', ''],
    ['Agendamentos do mês', totals.agendamentos_mes, '', '', '', '', ''],
    ['Nota média', workshop.nota_media, '', '', '', '', ''],
    ['Total de avaliações', workshop.total_avaliacoes, '', '', '', '', ''],
    ['', '', '', '', '', '', ''],
  ];

  const history = db
    .prepare(
      `SELECT a.data_hora, u.nome AS cliente, u.telefone AS telefone_cliente,
           cs.nome AS servico, v.placa, v.marca, v.modelo, a.valor_estimado,
           av.qtd_estrelas AS avaliacao, av.comentario AS comentario_avaliacao
         FROM agendamentos a
         JOIN usuarios u ON u.id=a.cliente_id
         JOIN catalogo_servicos cs ON cs.id=a.servico_id
         JOIN veiculos v ON v.id=a.veiculo_id
         LEFT JOIN avaliacoes av ON av.agendamento_id=a.id
         WHERE a.oficina_id=? AND a.status='concluido'
         ORDER BY a.data_hora DESC`
    )
    .all(oficinaId) as Array<{
    data_hora: string;
    cliente: string;
    telefone_cliente: string | null;
    servico: string;
    placa: string;
    marca: string | null;
    modelo: string | null;
    valor_estimado: number | null;
    avaliacao: number | null;
    comentario_avaliacao: string | null;
  }>;
  rows.push(['Histórico de atendimentos concluídos', '', '', '', '', '', '']);
  for (const appointment of history) {
    rows.push([
      appointment.data_hora,
      appointment.cliente,
      appointment.telefone_cliente,
      appointment.servico,
      appointment.placa,
      `${appointment.marca || ''} ${appointment.modelo || ''}`.trim(),
      appointment.valor_estimado,
    ]);
    rows.push(['Avaliação', appointment.avaliacao, appointment.comentario_avaliacao, '', '', '', '']);
  }

  return gerarCsv(
    ['Indicador / Data', 'Valor / Cliente', 'Telefone / Comentário', 'Serviço', 'Placa', 'Veículo', 'Valor (R$)'],
    rows
  );
}

// Painel da oficina: totais por status, receita (total e do mês), nota, agendamentos de hoje e pendentes.
export function calcularMetricas(oficinaId: number) {
  const porStatus = db
    .prepare('SELECT status, COUNT(*) as c FROM agendamentos WHERE oficina_id=? GROUP BY status')
    .all(oficinaId) as any[];
  const receita = (
    db
      .prepare(
        `SELECT COALESCE(SUM(valor_estimado),0) as total FROM agendamentos WHERE oficina_id=? AND status='concluido'`
      )
      .get(oficinaId) as any
  ).total;
  const oficina = db
    .prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?')
    .get(oficinaId) as any;
  const mesAtual = new Date().toISOString().substring(0, 7); // YYYY-MM
  const mes = (
    db
      .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND substr(data_hora,1,7)=?`)
      .get(oficinaId, mesAtual) as any
  ).c;
  const receitaMes = (
    db
      .prepare(
        `SELECT COALESCE(SUM(valor_estimado),0) as total FROM agendamentos WHERE oficina_id=? AND status='concluido' AND substr(data_hora,1,7)=?`
      )
      .get(oficinaId, mesAtual) as any
  ).total;

  // Agendamentos de hoje
  const hoje = new Date().toISOString().split('T')[0];
  const agendamentosHoje = db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, cs.nome AS servico, v.placa
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.oficina_id=? AND DATE(a.data_hora)=? AND a.status IN ('confirmado','solicitado','em_andamento')
       ORDER BY a.data_hora ASC`
    )
    .all(oficinaId, hoje);

  // Pendentes
  const pendentes = (
    db
      .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND status='solicitado'`)
      .get(oficinaId) as any
  ).c;

  const statusMap: any = {};
  for (const r of porStatus) statusMap[r.status] = r.c;

  return {
    por_status: statusMap,
    receita,
    receita_mes: receitaMes,
    nota_media: oficina?.nota_media || 0,
    total_avaliacoes: oficina?.total_avaliacoes || 0,
    mes_total: mes,
    agendamentos_hoje: agendamentosHoje,
    pendentes,
  };
}

// ─── NOTIFICAÇÕES ───────────────────────────────────

export function listarNotificacoes(oficinaId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(oficinaId);
  const naoLidas = (
    db.prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0').get(oficinaId) as any
  ).total;
  return { notificacoes, nao_lidas: naoLidas };
}

export function marcarTodasComoLidas(oficinaId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(oficinaId);
}
