import fs from 'fs';
import path from 'path';

import db from '../config/database';
import { AppError } from '../errors/AppError';
import {
  calcularTotaisAtendimento,
  obterTransicaoAtendimento,
  validarItemAtendimento,
  validarRegistroAtendimento,
  valorTotalItem,
} from '../utils/atendimento';
import { mascararCpf } from '../utils/documentos';

// Regras do agendamento: horários livres, solicitação e cancelamento pelo cliente,
// fluxo de atendimento da oficina (confirmar, recusar, iniciar, concluir, cancelar),
// registro do atendimento (textos, fotos e itens) e ordem de serviço.

// Fotos do atendimento ficam em frontend/uploads/atendimentos (servidas como estáticos).
export const PASTA_FOTOS_ATENDIMENTO = path.join(__dirname, '../../../frontend/uploads/atendimentos');
if (!fs.existsSync(PASTA_FOTOS_ATENDIMENTO)) fs.mkdirSync(PASTA_FOTOS_ATENDIMENTO, { recursive: true });

const LIMITE_FOTOS_ATENDIMENTO = 20;
const LIMITE_ITENS_ATENDIMENTO = 60;
const LIMITE_CONCLUIDOS_QUADRO = 20;

export interface DadosAgendamento {
  oficina_id?: number;
  servico_ids?: number[];
  data?: string;
  hora?: string;
  veiculo_id?: number;
}

// ─── CLIENTE ────────────────────────────────────────

// Só oficinas aprovadas e com conta ativa ficam visíveis para o cliente.
export function garantirOficinaVisivel(oficinaId: number): void {
  const oficinaVisivel = db
    .prepare(
      `SELECT o.usuario_id FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
         WHERE o.usuario_id=? AND o.status_aprovacao='aprovada' AND u.status='ativo'`
    )
    .get(oficinaId);
  if (!oficinaVisivel) throw new AppError(404, 'Oficina não encontrada.');
}

// Gera os horários livres de um dia: grade da disponibilidade da oficina, de hora em hora,
// sem horários passados, bloqueados ou que colidam com agendamentos ativos.
// Com considerarAgendamentos=false devolve só a grade (usado para distinguir "ocupado" de "fora da agenda").
function gerarHorariosDisponiveis(
  oficina_id: number,
  data: string,
  duracao: number = 60,
  considerarAgendamentos: boolean = true
): string[] {
  const dayOfWeek = new Date(data + 'T12:00:00').getDay();
  const regra = db
    .prepare('SELECT hora_inicio, hora_fim FROM disponibilidade WHERE oficina_id=? AND dia_semana=? AND ativo=1')
    .get(oficina_id, dayOfWeek) as any;
  if (!regra) return [];

  const bloqueios = db
    .prepare(
      'SELECT data_inicio, data_fim FROM bloqueios WHERE oficina_id=? AND DATE(data_inicio)<=? AND DATE(data_fim)>=?'
    )
    .all(oficina_id, data, data) as any[];
  const ocupados = considerarAgendamentos
    ? (db
        .prepare(
          `SELECT data_hora, duracao_minutos FROM agendamentos WHERE oficina_id=? AND DATE(data_hora)=? AND status IN('solicitado','confirmado','em_andamento')`
        )
        .all(oficina_id, data) as any[])
    : [];

  const slots: string[] = [];
  const inicio = new Date(`${data}T${regra.hora_inicio}`).getTime();
  const fim = new Date(`${data}T${regra.hora_fim}`).getTime();
  const now = Date.now();

  for (let t = inicio; t + duracao * 60000 <= fim; t += 3600000) {
    if (t <= now) continue;
    let livre = true;

    for (const b of bloqueios) {
      const bi = new Date(b.data_inicio).getTime();
      const bf = new Date(b.data_fim).getTime();
      if (t >= bi && t < bf) {
        livre = false;
        break;
      }
    }
    if (livre) {
      for (const o of ocupados) {
        const oi = new Date(o.data_hora).getTime();
        const of2 = oi + o.duracao_minutos * 60000;
        if (t < of2 && t + duracao * 60000 > oi) {
          livre = false;
          break;
        }
      }
    }
    if (livre) {
      const d = new Date(t);
      slots.push(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
    }
  }
  return slots;
}

export function listarHorariosLivres(oficinaId: number, data: string, duracao: number): string[] {
  garantirOficinaVisivel(oficinaId);
  return gerarHorariosDisponiveis(oficinaId, data, duracao);
}

// Cria a solicitação de agendamento e avisa a oficina. Retorna o id do agendamento.
export function agendar(clienteId: number, dados: DadosAgendamento): number | bigint {
  const { oficina_id, servico_ids, data, hora, veiculo_id } = dados;
  if (!oficina_id || !Array.isArray(servico_ids) || !servico_ids.length || !data || !hora || !veiculo_id) {
    throw new AppError(400, 'Dados incompletos');
  }

  garantirOficinaVisivel(oficina_id);

  // O veículo precisa pertencer ao cliente que está agendando.
  const veiculo = db.prepare('SELECT id FROM veiculos WHERE id=? AND cliente_id=?').get(veiculo_id, clienteId);
  if (!veiculo) throw new AppError(404, 'Veículo não encontrado.');

  const placeholders = servico_ids.map(() => '?').join(',');
  const totals = db
    .prepare(
      `SELECT SUM(os.duracao_minutos) as total_dur, SUM(IFNULL(os.preco,0)) as total_preco,
         COUNT(DISTINCT os.servico_id) as total_servicos
         FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         WHERE os.oficina_id=? AND os.ativo=1 AND cs.ativo=1 AND os.servico_id IN (${placeholders})`
    )
    .get(oficina_id, ...servico_ids) as any;

  if (totals.total_servicos !== new Set(servico_ids.map(Number)).size) {
    throw new AppError(400, 'Um ou mais serviços não estão disponíveis nesta oficina.');
  }

  const dur = totals?.total_dur || 60;
  const preco = totals?.total_preco || null;
  const datahora = `${data} ${hora}:00`;

  // O horário precisa estar entre os horários livres da oficina para a duração total dos serviços.
  if (!gerarHorariosDisponiveis(oficina_id, data, dur).includes(hora)) {
    const horarioNaGrade = gerarHorariosDisponiveis(oficina_id, data, dur, false).includes(hora);
    if (horarioNaGrade) throw new AppError(409, 'Esse horário acabou de ser ocupado. Escolha outro.');
    throw new AppError(422, 'Horário indisponível na agenda da oficina. Escolha um dos horários livres.');
  }

  const result = db
    .prepare(
      `INSERT INTO agendamentos (cliente_id, oficina_id, veiculo_id, servico_id, data_hora, duracao_minutos, status, valor_estimado)
       VALUES (?, ?, ?, ?, ?, ?, 'solicitado', ?)`
    )
    .run(clienteId, oficina_id, veiculo_id, servico_ids[0], datahora, dur, preco);

  // Notificação para a oficina
  const clienteNome = (db.prepare('SELECT nome FROM usuarios WHERE id=?').get(clienteId) as any)?.nome || 'Cliente';
  db.prepare('INSERT INTO notificacoes (usuario_id, tipo, titulo, mensagem, link) VALUES (?, ?, ?, ?, ?)').run(
    oficina_id,
    'novo_agendamento',
    '📅 Nova solicitação de agendamento',
    `${clienteNome} solicitou um agendamento para ${data} às ${hora}.`,
    '#oficina-solicitacoes'
  );

  return result.lastInsertRowid;
}

export function listarAgendamentosDoCliente(clienteId: number) {
  return db
    .prepare(
      `SELECT a.*, o.nome_fantasia, cs.nome AS servico, v.placa, v.marca, v.modelo
       FROM agendamentos a
       JOIN oficinas o ON o.usuario_id=a.oficina_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.cliente_id=? ORDER BY a.data_hora DESC`
    )
    .all(clienteId);
}

// O cliente só cancela enquanto o atendimento não começou (solicitado ou confirmado).
export function cancelarPeloCliente(clienteId: number, agendamentoId: number, motivo?: string): void {
  const result = db
    .prepare(
      `UPDATE agendamentos SET status='cancelado', motivo_cancelamento=?
       WHERE id=? AND cliente_id=? AND status IN('solicitado','confirmado')`
    )
    .run(motivo || 'Cancelado pelo cliente', agendamentoId, clienteId);
  if (result.changes === 0) throw new AppError(400, 'Não pode ser cancelado');

  // Notificação para a oficina
  const ag = db.prepare('SELECT oficina_id FROM agendamentos WHERE id=?').get(agendamentoId) as any;
  const clienteNome = (db.prepare('SELECT nome FROM usuarios WHERE id=?').get(clienteId) as any)?.nome || 'Cliente';
  if (ag) {
    db.prepare('INSERT INTO notificacoes (usuario_id, tipo, titulo, mensagem, link) VALUES (?, ?, ?, ?, ?)').run(
      ag.oficina_id,
      'cancelado',
      '❌ Agendamento cancelado pelo cliente',
      `${clienteNome} cancelou um agendamento.`,
      '#oficina-solicitacoes?status=cancelado'
    );
  }
}

export function listarHistoricoDoCliente(clienteId: number, veiculoId: number | null) {
  let sql = `SELECT a.*, o.nome_fantasia, cs.nome AS servico, cs.categoria, v.placa, v.marca, v.modelo, v.ano,
       av.qtd_estrelas
       FROM agendamentos a
       JOIN oficinas o ON o.usuario_id=a.oficina_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       LEFT JOIN avaliacoes av ON av.agendamento_id=a.id
       WHERE a.cliente_id=? AND a.status='concluido'`;
  const params: any[] = [clienteId];

  if (veiculoId) {
    sql += ' AND a.veiculo_id=?';
    params.push(veiculoId);
  }
  sql += ' ORDER BY a.data_hora DESC';

  return db.prepare(sql).all(...params);
}

export function buscarComprovante(clienteId: number, agendamentoId: number) {
  const ag = db
    .prepare(
      `SELECT a.*, o.nome_fantasia, o.cnpj, o.logradouro, o.numero, o.bairro, o.cidade, o.uf,
       cs.nome AS servico, cs.categoria, v.placa, v.marca, v.modelo, v.ano,
       u_cli.nome AS cliente_nome, u_cli.email AS cliente_email, u_ofi.telefone AS oficina_telefone
       FROM agendamentos a
       JOIN oficinas o ON o.usuario_id=a.oficina_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       JOIN usuarios u_cli ON u_cli.id=a.cliente_id
       JOIN usuarios u_ofi ON u_ofi.id=a.oficina_id
       WHERE a.id=? AND a.cliente_id=?`
    )
    .get(agendamentoId, clienteId) as any;
  if (!ag) throw new AppError(404, 'Agendamento não encontrado');
  return ag;
}

// ─── OFICINA: AGENDA E QUADRO ───────────────────────

function segundaFeiraAtual(): string {
  const d = new Date();
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  return new Date(d.setDate(diff)).toISOString().split('T')[0];
}

function somarDias(date: string, days: number): string {
  const d = new Date(date + 'T12:00:00');
  d.setDate(d.getDate() + days);
  return d.toISOString().split('T')[0];
}

// Agenda semanal (segunda a domingo) sem os agendamentos cancelados ou recusados.
export function listarAgendaDaSemana(oficinaId: number, inicioInformado?: string) {
  const inicio = inicioInformado || segundaFeiraAtual();
  const fim = somarDias(inicio, 6);
  const agendamentos = db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, cs.nome AS servico, v.placa
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.oficina_id=? AND DATE(a.data_hora) BETWEEN ? AND ?
       AND a.status NOT IN('cancelado','recusado') ORDER BY a.data_hora`
    )
    .all(oficinaId, inicio, fim);
  const pendentes = (
    db
      .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND status='solicitado'`)
      .get(oficinaId) as any
  ).c;
  return { agendamentos, pendentes, inicio, fim };
}

export function listarSolicitacoes(oficinaId: number, status?: string) {
  return db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, u.telefone AS cliente_tel,
        cs.nome AS servico, v.placa, v.marca, v.modelo, v.ano
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.oficina_id=? AND a.status=? ORDER BY a.data_hora`
    )
    .all(oficinaId, status || 'solicitado');
}

// Agendamentos agrupados nas colunas do fluxo de atendimento (quadro kanban).
export function montarQuadro(oficinaId: number) {
  const select = `SELECT a.*, u.nome AS cliente_nome, u.telefone AS cliente_tel,
        cs.nome AS servico, v.placa, v.marca, v.modelo, v.ano,
        (SELECT COUNT(*) FROM agendamento_fotos f WHERE f.agendamento_id=a.id) AS total_fotos,
        (SELECT COUNT(*) FROM agendamento_itens i WHERE i.agendamento_id=a.id) AS total_itens
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id`;
  const ativos = db
    .prepare(
      `${select} WHERE a.oficina_id=? AND a.status IN ('solicitado','confirmado','em_andamento') ORDER BY a.data_hora`
    )
    .all(oficinaId) as any[];
  const concluidos = db
    .prepare(
      `${select} WHERE a.oficina_id=? AND a.status='concluido'
         ORDER BY COALESCE(a.concluido_em, a.data_hora) DESC LIMIT ?`
    )
    .all(oficinaId, LIMITE_CONCLUIDOS_QUADRO);

  const colunas: Record<string, unknown[]> = {
    solicitado: [],
    confirmado: [],
    em_andamento: [],
    concluido: concluidos,
  };
  for (const a of ativos) colunas[a.status].push(a);

  const totais: Record<string, number> = {};
  const porStatus = db
    .prepare('SELECT status, COUNT(*) as c FROM agendamentos WHERE oficina_id=? GROUP BY status')
    .all(oficinaId) as any[];
  for (const r of porStatus) totais[r.status] = r.c;

  return { colunas, totais };
}

// Avança o agendamento no fluxo de atendimento (confirmar, recusar, iniciar, concluir, cancelar)
// e notifica o cliente. As transições permitidas ficam em utils/atendimento.ts. Retorna o novo status.
export function executarAcaoAtendimento(oficinaId: number, agendamentoId: number, acao: unknown, motivo: unknown) {
  const transicao = obterTransicaoAtendimento(acao);
  if (!transicao) throw new AppError(400, 'Ação inválida');

  const check = db
    .prepare('SELECT status FROM agendamentos WHERE id=? AND oficina_id=?')
    .get(agendamentoId, oficinaId) as { status: string } | undefined;
  if (!check) throw new AppError(404, 'Agendamento não encontrado');
  if (!(transicao.de as string[]).includes(check.status)) {
    throw new AppError(409, 'Esta ação não está disponível na etapa atual do agendamento. Atualize a tela.');
  }

  const motivoTexto = typeof motivo === 'string' ? motivo.trim() : '';
  const transaction = db.transaction(() => {
    if (acao === 'iniciar') {
      // Abre a OS: número sequencial da oficina e o serviço agendado como relato inicial e mão de obra.
      db.prepare(
        `UPDATE agendamentos SET status='em_andamento', iniciado_em=datetime('now','localtime'),
             atualizado_em=datetime('now','localtime'),
             numero_os=COALESCE(numero_os, (SELECT COALESCE(MAX(numero_os), 0) + 1 FROM agendamentos WHERE oficina_id=?)),
             defeito_reclamado=COALESCE(defeito_reclamado, (SELECT nome FROM catalogo_servicos WHERE id=agendamentos.servico_id))
           WHERE id=? AND status=?`
      ).run(oficinaId, agendamentoId, check.status);
      db.prepare(
        `INSERT INTO agendamento_itens (agendamento_id, tipo, descricao, quantidade, unidade, valor_unitario)
           SELECT a.id, 'mao_de_obra', cs.nome, 1, 'un', a.valor_estimado
           FROM agendamentos a JOIN catalogo_servicos cs ON cs.id=a.servico_id
           WHERE a.id=? AND NOT EXISTS (SELECT 1 FROM agendamento_itens WHERE agendamento_id=a.id AND tipo='mao_de_obra')`
      ).run(agendamentoId);
    } else if (acao === 'concluir') {
      db.prepare(
        `UPDATE agendamentos SET status=?, concluido_em=datetime('now','localtime'),
             atualizado_em=datetime('now','localtime') WHERE id=? AND status=?`
      ).run(transicao.para, agendamentoId, check.status);
    } else if (acao === 'recusar' || acao === 'cancelar') {
      db.prepare(
        `UPDATE agendamentos SET status=?, motivo_cancelamento=?,
             atualizado_em=datetime('now','localtime') WHERE id=? AND status=?`
      ).run(
        transicao.para,
        motivoTexto || (acao === 'cancelar' ? 'Cancelado pela oficina' : ''),
        agendamentoId,
        check.status
      );
    } else {
      db.prepare(
        `UPDATE agendamentos SET status=?, atualizado_em=datetime('now','localtime') WHERE id=? AND status=?`
      ).run(transicao.para, agendamentoId, check.status);
    }
  });
  transaction();

  // Criar notificação para o cliente
  const ag = db
    .prepare(
      'SELECT a.cliente_id, o.nome_fantasia FROM agendamentos a JOIN oficinas o ON o.usuario_id=a.oficina_id WHERE a.id=?'
    )
    .get(agendamentoId) as any;
  if (ag) {
    const notifMap: any = {
      confirmar: {
        tipo: 'confirmado',
        titulo: 'Agendamento confirmado! ✅',
        mensagem: `${ag.nome_fantasia} confirmou seu agendamento.`,
      },
      recusar: {
        tipo: 'recusado',
        titulo: 'Agendamento recusado',
        mensagem: `${ag.nome_fantasia} recusou seu agendamento.${motivo ? ' Motivo: ' + motivo : ''}`,
      },
      iniciar: {
        tipo: 'em_andamento',
        titulo: 'Seu veículo está em atendimento 🔧',
        mensagem: `${ag.nome_fantasia} recebeu seu veículo e iniciou o serviço.`,
      },
      concluir: {
        tipo: 'concluido',
        titulo: 'Serviço concluído! 🎉',
        mensagem: `Seu serviço em ${ag.nome_fantasia} foi concluído. Avalie sua experiência!`,
      },
      cancelar: {
        tipo: 'cancelado',
        titulo: 'Agendamento cancelado',
        mensagem: `${ag.nome_fantasia} cancelou seu agendamento.${motivo ? ' Motivo: ' + motivo : ''}`,
      },
    };
    const notif = notifMap[acao as string];
    if (notif) {
      db.prepare('INSERT INTO notificacoes (usuario_id, tipo, titulo, mensagem, link) VALUES (?, ?, ?, ?, ?)').run(
        ag.cliente_id,
        notif.tipo,
        notif.titulo,
        notif.mensagem,
        '#cliente-agendamentos'
      );
    }
  }

  return transicao.para;
}

// Atendimentos concluídos, com a avaliação do cliente quando houver.
export function listarHistoricoDaOficina(oficinaId: number) {
  return db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, u.telefone AS cliente_telefone,
       cs.nome AS servico, cs.categoria, v.placa, v.marca, v.modelo,
       av.qtd_estrelas, av.comentario AS aval_comentario
       FROM agendamentos a
       JOIN usuarios u ON u.id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       LEFT JOIN avaliacoes av ON av.agendamento_id=a.id
       WHERE a.oficina_id=? AND a.status='concluido'
       ORDER BY a.data_hora DESC`
    )
    .all(oficinaId);
}

// ─── OFICINA: REGISTRO DO ATENDIMENTO ───────────────

function carregarRegistroAtendimento(agendamentoId: number) {
  const fotos = db
    .prepare('SELECT id, url, criado_em FROM agendamento_fotos WHERE agendamento_id=? ORDER BY id')
    .all(agendamentoId);
  const itens = (
    db.prepare('SELECT * FROM agendamento_itens WHERE agendamento_id=? ORDER BY id').all(agendamentoId) as any[]
  ).map((item) => ({ ...item, valor_total: valorTotalItem(item) }));
  return { fotos, itens, totais: calcularTotaisAtendimento(itens) };
}

// O registro (fotos, textos e itens) só pode ser alterado com o atendimento em andamento.
function buscarAtendimentoEditavel(oficinaId: number, agendamentoId: number): { id: number } {
  const atendimento = db
    .prepare('SELECT id, status FROM agendamentos WHERE id=? AND oficina_id=?')
    .get(agendamentoId, oficinaId) as { id: number; status: string } | undefined;
  if (!atendimento) throw new AppError(404, 'Agendamento não encontrado');
  if (atendimento.status !== 'em_andamento') {
    throw new AppError(409, 'O registro só pode ser alterado enquanto o atendimento está em andamento.');
  }
  return atendimento;
}

function removerArquivoFotoAtendimento(urlOuNome: string) {
  const arquivo = path.join(PASTA_FOTOS_ATENDIMENTO, path.basename(urlOuNome));
  if (fs.existsSync(arquivo)) fs.unlinkSync(arquivo);
}

// Detalhes de um agendamento e o registro do atendimento.
export function buscarAtendimento(oficinaId: number, agendamentoId: number) {
  const ag = db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, u.telefone AS cliente_telefone, u.email AS cliente_email,
       cs.nome AS servico, cs.categoria, v.placa, v.marca, v.modelo, v.ano
       FROM agendamentos a
       JOIN usuarios u ON u.id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.id=? AND a.oficina_id=?`
    )
    .get(agendamentoId, oficinaId) as any;
  if (!ag) throw new AppError(404, 'Agendamento não encontrado');
  return { agendamento: ag, ...carregarRegistroAtendimento(ag.id) };
}

// Defeito reclamado e descrição dos serviços.
export function salvarRegistro(oficinaId: number, agendamentoId: number, dados: unknown): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const resultado = validarRegistroAtendimento(dados);
  if ('error' in resultado) throw new AppError(400, resultado.error);
  db.prepare(
    "UPDATE agendamentos SET defeito_reclamado=?, descricao_servicos=?, atualizado_em=datetime('now','localtime') WHERE id=?"
  ).run(resultado.dados.defeito_reclamado, resultado.dados.descricao_servicos, atendimento.id);
}

// Conferido antes do upload, para que um envio recusado nunca grave o arquivo no disco.
export function validarNovaFoto(oficinaId: number, agendamentoId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const total = (
    db.prepare('SELECT COUNT(*) as c FROM agendamento_fotos WHERE agendamento_id=?').get(atendimento.id) as any
  ).c;
  if (total >= LIMITE_FOTOS_ATENDIMENTO) {
    throw new AppError(400, `Limite de ${LIMITE_FOTOS_ATENDIMENTO} fotos por atendimento atingido.`);
  }
}

// Registra a foto já gravada pelo upload; se não for possível, apaga o arquivo para não deixar órfão.
export function registrarFoto(oficinaId: number, agendamentoId: number, arquivo: string) {
  try {
    const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
    const url = `/uploads/atendimentos/${arquivo}`;
    const result = db
      .prepare('INSERT INTO agendamento_fotos (agendamento_id, url) VALUES (?, ?)')
      .run(atendimento.id, url);
    return { id: Number(result.lastInsertRowid), url };
  } catch (err) {
    removerArquivoFotoAtendimento(arquivo);
    throw err;
  }
}

export function removerFoto(oficinaId: number, agendamentoId: number, fotoId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const foto = db
    .prepare('SELECT id, url FROM agendamento_fotos WHERE id=? AND agendamento_id=?')
    .get(fotoId, atendimento.id) as { id: number; url: string } | undefined;
  if (!foto) throw new AppError(404, 'Foto não encontrada.');
  db.prepare('DELETE FROM agendamento_fotos WHERE id=?').run(foto.id);
  removerArquivoFotoAtendimento(foto.url);
}

// Peça instalada/retirada, produto ou mão de obra.
export function adicionarItem(oficinaId: number, agendamentoId: number, dados: unknown): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const resultado = validarItemAtendimento(dados);
  if ('error' in resultado) throw new AppError(400, resultado.error);
  const total = (
    db.prepare('SELECT COUNT(*) as c FROM agendamento_itens WHERE agendamento_id=?').get(atendimento.id) as any
  ).c;
  if (total >= LIMITE_ITENS_ATENDIMENTO) {
    throw new AppError(400, `Limite de ${LIMITE_ITENS_ATENDIMENTO} itens por atendimento atingido.`);
  }

  const { tipo, codigo, descricao, quantidade, unidade, valor_unitario } = resultado.dados;
  db.prepare(
    'INSERT INTO agendamento_itens (agendamento_id, tipo, codigo, descricao, quantidade, unidade, valor_unitario) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(atendimento.id, tipo, codigo, descricao, quantidade, unidade, valor_unitario);
}

export function atualizarItem(oficinaId: number, agendamentoId: number, itemId: number, dados: unknown): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const resultado = validarItemAtendimento(dados);
  if ('error' in resultado) throw new AppError(400, resultado.error);

  const { tipo, codigo, descricao, quantidade, unidade, valor_unitario } = resultado.dados;
  const result = db
    .prepare(
      'UPDATE agendamento_itens SET tipo=?, codigo=?, descricao=?, quantidade=?, unidade=?, valor_unitario=? WHERE id=? AND agendamento_id=?'
    )
    .run(tipo, codigo, descricao, quantidade, unidade, valor_unitario, itemId, atendimento.id);
  if (!result.changes) throw new AppError(404, 'Item não encontrado.');
}

export function removerItem(oficinaId: number, agendamentoId: number, itemId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const result = db
    .prepare('DELETE FROM agendamento_itens WHERE id=? AND agendamento_id=?')
    .run(itemId, atendimento.id);
  if (!result.changes) throw new AppError(404, 'Item não encontrado.');
}

// Dados da ordem de serviço, liberada só depois da conclusão do atendimento.
export function buscarOrdemDeServico(oficinaId: number, agendamentoId: number) {
  const os = db
    .prepare(
      `SELECT a.id, a.status, a.numero_os, a.data_hora, a.iniciado_em, a.concluido_em,
         a.defeito_reclamado, a.descricao_servicos, cs.nome AS servico,
         u.nome AS cliente_nome, u.telefone AS cliente_telefone, u.email AS cliente_email, c.cpf AS cliente_cpf,
         v.placa, v.marca, v.modelo, v.ano, v.tipo AS veiculo_tipo
       FROM agendamentos a
       JOIN usuarios u ON u.id=a.cliente_id
       JOIN clientes c ON c.usuario_id=a.cliente_id
       JOIN catalogo_servicos cs ON cs.id=a.servico_id
       JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.id=? AND a.oficina_id=?`
    )
    .get(agendamentoId, oficinaId) as any;
  if (!os) throw new AppError(404, 'Agendamento não encontrado');
  if (os.status !== 'concluido' || !os.numero_os) {
    throw new AppError(
      409,
      os.status === 'concluido'
        ? 'Este atendimento foi concluído antes da ordem de serviço existir no sistema.'
        : 'A ordem de serviço fica disponível após a conclusão do atendimento.'
    );
  }

  const oficina = db
    .prepare(
      `SELECT o.nome_fantasia, o.razao_social, o.cnpj, o.logradouro, o.numero, o.bairro, o.cidade, o.uf, o.cep,
         u.telefone, u.email
       FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id WHERE o.usuario_id=?`
    )
    .get(oficinaId);
  const { itens, totais } = carregarRegistroAtendimento(os.id);
  // A oficina recebe o CPF mascarado: identifica o cliente sem expor o documento completo.
  return { os: { ...os, cliente_cpf: mascararCpf(os.cliente_cpf) }, oficina, itens, totais };
}
