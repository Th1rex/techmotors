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
import { segundaFeiraDaSemana, somarDias } from '../utils/datas';
import { mascararCpf } from '../utils/documentos';

// Regras do agendamento: horários livres, solicitação e cancelamento pelo cliente,
// fluxo de atendimento da oficina (confirmar, recusar, iniciar, concluir, cancelar),
// registro do atendimento (textos, fotos e itens) e ordem de serviço.

/**
 * Diretório físico onde as fotos de vistoria e execução dos atendimentos são armazenadas,
 * servidas estaticamente pelo frontend em `/uploads/atendimentos`.
 */
export const PASTA_FOTOS_ATENDIMENTO = path.join(__dirname, '../../../frontend/uploads/atendimentos');
if (!fs.existsSync(PASTA_FOTOS_ATENDIMENTO)) fs.mkdirSync(PASTA_FOTOS_ATENDIMENTO, { recursive: true });

/** Limite máximo de fotos permitidas no registro fotográfico de cada atendimento. */
const LIMITE_FOTOS_ATENDIMENTO = 20;
/** Limite máximo de itens (peças, produtos e mão de obra) lançados em um atendimento. */
const LIMITE_ITENS_ATENDIMENTO = 60;
/** Quantidade máxima de atendimentos concluídos recentes exibidos na coluna final do quadro Kanban. */
const LIMITE_CONCLUIDOS_QUADRO = 20;

/**
 * Estrutura de dados recebida na solicitação de um novo agendamento pelo cliente.
 */
export interface DadosAgendamento {
  oficina_id?: number;
  servico_ids?: number[];
  data?: string;
  hora?: string;
  veiculo_id?: number;
}

// ─── CLIENTE ────────────────────────────────────────

/**
 * Valida se a oficina existe, foi aprovada pela administração e possui conta de usuário ativa,
 * garantindo que apenas oficinas aptas fiquem visíveis para agendamentos e consultas públicas.
 *
 * @param oficinaId - ID do usuário correspondente à oficina.
 * @returns Não retorna valor caso a oficina esteja visível.
 * @throws {AppError} Lança erro 404 caso a oficina não exista, não esteja aprovada ou esteja inativa.
 */
export function garantirOficinaVisivel(oficinaId: number): void {
  const oficinaVisivel = db
    .prepare(
      `SELECT o.usuario_id FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
         WHERE o.usuario_id=? AND o.status_aprovacao='aprovada' AND u.status='ativo'`
    )
    .get(oficinaId);
  if (!oficinaVisivel) throw new AppError(404, 'Oficina não encontrada.');
}

/**
 * Calcula os horários disponíveis de uma oficina para uma data e duração específicas,
 * gerando slots de hora em hora dentro do expediente e descontando horários passados,
 * bloqueios administrativos e colisões com outros agendamentos ativos.
 *
 * @param oficina_id - ID da oficina consultada.
 * @param data - Data desejada no formato `AAAA-MM-DD`.
 * @param duracao - Duração estimada total do serviço em minutos (padrão: 60).
 * @param considerarAgendamentos - Quando `false`, ignora agendamentos já marcados para validar apenas se o horário cabe na grade e fora de bloqueios.
 * @returns Lista de horários livres no formato `HH:MM`.
 * @throws {Error} Caso ocorra falha nas consultas ao banco de dados SQLite.
 */
function gerarHorariosDisponiveis(
  oficina_id: number,
  data: string,
  duracao: number = 60,
  considerarAgendamentos: boolean = true
): string[] {
  // Fixa 12:00:00 para evitar deslocamento de dia da semana causado por fuso horário local/UTC.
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

  // DESVIO CONHECIDO (Quadro 66 do TCC): expediente, "agora" e getHours() usam o fuso do
  // processo Node. No Render o processo roda em UTC, então os horários do dia corrente somem 3 horas
  // antes. Correção sugerida: TZ=America/Sao_Paulo no serviço ou montar a grade com utils/datas.ts.
  const slots: string[] = [];
  const inicio = new Date(`${data}T${regra.hora_inicio}`).getTime();
  const fim = new Date(`${data}T${regra.hora_fim}`).getTime();
  const now = Date.now();

  // Percorre a grade em intervalos de 1h (3600000 ms), garantindo que o término (t + duração) não ultrapasse o fechamento.
  for (let t = inicio; t + duracao * 60000 <= fim; t += 3600000) {
    if (t <= now) continue;
    let livre = true;

    // Verifica se o início do slot cai dentro de algum período de bloqueio da oficina.
    for (const b of bloqueios) {
      const bi = new Date(b.data_inicio).getTime();
      const bf = new Date(b.data_fim).getTime();
      if (t >= bi && t < bf) {
        livre = false;
        break;
      }
    }
    if (livre) {
      // Verifica sobreposição de intervalos entre o novo atendimento [t, t + duracao] e agendamentos ativos [oi, of2].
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

/**
 * Lista os horários livres para agendamento em uma oficina após validar sua visibilidade pública.
 *
 * @param oficinaId - ID da oficina a ser consultada.
 * @param data - Data desejada no formato `AAAA-MM-DD`.
 * @param duracao - Duração total prevista do atendimento em minutos.
 *   DESVIO CONHECIDO (Quadro 66 do TCC): a tela de agendamento envia sempre 60 minutos, em vez
 *   da soma dos serviços escolhidos; o servidor revalida com a duração real em agendar() e pode
 *   recusar o horário com 422.
 * @returns Array de strings com os horários disponíveis (`HH:MM`).
 * @throws {AppError} Lança erro 404 se a oficina não estiver ativa e aprovada.
 */
export function listarHorariosLivres(oficinaId: number, data: string, duracao: number): string[] {
  garantirOficinaVisivel(oficinaId);
  return gerarHorariosDisponiveis(oficinaId, data, duracao);
}

/**
 * Registra uma nova solicitação de agendamento para o veículo do cliente, consolidando duração e valor
 * estimado dos serviços escolhidos, validando conflitos de agenda e enviando notificação à oficina.
 *
 * @param clienteId - ID do cliente autenticado que solicita o serviço.
 * @param dados - Objeto contendo oficina, serviços selecionados, veículo, data e horário.
 * @returns ID do agendamento recém-criado no banco de dados.
 * @throws {AppError} Lança erro 400 (dados/serviços inválidos), 404 (oficina/veículo inexistente), 409 (conflito de horário) ou 422 (fora do expediente).
 */
export function agendar(clienteId: number, dados: DadosAgendamento): number | bigint {
  const { oficina_id, servico_ids, data, hora, veiculo_id } = dados;
  if (!oficina_id || !Array.isArray(servico_ids) || !servico_ids.length || !data || !hora || !veiculo_id) {
    throw new AppError(400, 'Dados incompletos');
  }

  garantirOficinaVisivel(oficina_id);

  // Garante que o veículo informado pertence ao cliente autenticado.
  const veiculo = db.prepare('SELECT id FROM veiculos WHERE id=? AND cliente_id=?').get(veiculo_id, clienteId);
  if (!veiculo) throw new AppError(404, 'Veículo não encontrado.');

  // Soma duração e preço apenas dos serviços ativos vinculados à oficina e ao catálogo.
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

  // Se a contagem distinta divergir dos IDs únicos enviados, algum serviço não pertence à oficina ou está inativo.
  if (totals.total_servicos !== new Set(servico_ids.map(Number)).size) {
    throw new AppError(400, 'Um ou mais serviços não estão disponíveis nesta oficina.');
  }

  const dur = totals?.total_dur || 60;
  const preco = totals?.total_preco || null;
  const datahora = `${data} ${hora}:00`;

  // Distingue se o horário falhou por colisão com outro agendamento (409) ou por estar fora da grade/bloqueado (422).
  if (!gerarHorariosDisponiveis(oficina_id, data, dur).includes(hora)) {
    const horarioNaGrade = gerarHorariosDisponiveis(oficina_id, data, dur, false).includes(hora);
    if (horarioNaGrade) throw new AppError(409, 'Esse horário acabou de ser ocupado. Escolha outro.');
    throw new AppError(422, 'Horário indisponível na agenda da oficina. Escolha um dos horários livres.');
  }

  // DESVIO CONHECIDO (Quadro 66 do TCC): só o primeiro serviço (servico_ids[0]) é gravado.
  // Duração e preço já somam todos os escolhidos, mas OS, histórico e comprovante mostram um serviço só.
  // Se outro cliente gravar o mesmo horário nesse meio-tempo, o índice único parcial
  // idx_agendamentos_horario_ativo recusa o INSERT e o tratarErros responde 409.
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

/**
 * Lista todos os agendamentos realizados por um cliente, ordenados do mais recente para o mais antigo.
 *
 * @param clienteId - ID do cliente autenticado.
 * @returns Lista de agendamentos com dados resumidos da oficina, serviço principal e veículo.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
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

/**
 * Cancela um agendamento a pedido do cliente, permitido somente enquanto o atendimento ainda não foi iniciado
 * (`solicitado` ou `confirmado`), e registra uma notificação para a oficina.
 *
 * @param clienteId - ID do cliente proprietário do agendamento.
 * @param agendamentoId - ID do agendamento a ser cancelado.
 * @param motivo - Justificativa opcional informada pelo cliente.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 caso o agendamento não exista, pertença a outro cliente ou já tenha iniciado/terminado.
 */
export function cancelarPeloCliente(clienteId: number, agendamentoId: number, motivo?: string): void {
  const result = db
    .prepare(
      `UPDATE agendamentos SET status='cancelado', motivo_cancelamento=?
       WHERE id=? AND cliente_id=? AND status IN('solicitado','confirmado')`
    )
    .run(motivo || 'Cancelado pelo cliente', agendamentoId, clienteId);
  if (result.changes === 0) throw new AppError(400, 'Não pode ser cancelado');
  // Com status "cancelado" o horário volta a ficar livre: sai da grade de ocupados e do índice parcial.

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

/**
 * Retorna o histórico de serviços concluídos de um cliente, permitindo filtrar por um veículo específico
 * e incluindo a nota da avaliação caso o atendimento já tenha sido avaliado.
 *
 * @param clienteId - ID do cliente autenticado.
 * @param veiculoId - ID do veículo para filtro opcional ou `null` para todos os veículos.
 * @returns Lista de agendamentos concluídos com dados da oficina, veículo e estrelas da avaliação.
 * @throws {Error} Caso ocorra falha na execução da consulta SQL.
 */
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

/**
 * Obtém os dados completos de um agendamento do cliente para emissão/visualização de comprovante.
 *
 * @param clienteId - ID do cliente titular do agendamento.
 * @param agendamentoId - ID do agendamento consultado.
 * @returns Dados detalhados do agendamento, endereço e CNPJ da oficina, serviço, veículo e contato das partes.
 * @throws {AppError} Lança erro 404 caso o agendamento não seja encontrado para o cliente informado.
 */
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

/**
 * Consulta os agendamentos ativos da semana (segunda a domingo) de uma oficina, excluindo cancelados e recusados,
 * além de contabilizar o total global de solicitações pendentes de aprovação.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param inicioInformado - Data de início da semana (`AAAA-MM-DD`); se omitida, utiliza a segunda-feira da semana atual (horário de Brasília).
 * @returns Objeto contendo a lista de agendamentos da semana, contagem de pendentes e datas de início e fim do período.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarAgendaDaSemana(oficinaId: number, inicioInformado?: string) {
  const inicio = inicioInformado || segundaFeiraDaSemana();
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

/**
 * Lista os agendamentos de uma oficina filtrados por status (por padrão, novas solicitações pendentes).
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param status - Status desejado para filtro (padrão: `'solicitado'`).
 * @returns Lista de agendamentos com dados do cliente, telefone, serviço e veículo.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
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

/**
 * Monta a estrutura do quadro Kanban de atendimento da oficina, distribuindo os agendamentos nas colunas
 * (`solicitado`, `confirmado`, `em_andamento` e os últimos `concluido`) e calculando os totais por status.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Objeto com os cartões agrupados em `colunas` (incluindo contadores de fotos e itens) e o resumo em `totais`.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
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

/**
 * Executa uma transição de estado no fluxo de atendimento da oficina (`confirmar`, `recusar`, `iniciar`, `concluir`, `cancelar`),
 * gerando número de Ordem de Serviço (OS) e item inicial de mão de obra ao iniciar, e notificando o cliente sobre a atualização.
 *
 * @param oficinaId - ID da oficina responsável pelo agendamento.
 * @param agendamentoId - ID do agendamento que sofrerá a ação.
 * @param acao - Nome da ação de transição solicitada.
 * @param motivo - Justificativa opcional em casos de recusa ou cancelamento pela oficina.
 * @returns Novo status atribuído ao agendamento após a transição.
 * @throws {AppError} Lança erro 400 para ação inválida, 404 se o agendamento não existir ou 409 se a transição não for permitida no status atual.
 */
export function executarAcaoAtendimento(oficinaId: number, agendamentoId: number, acao: unknown, motivo: unknown) {
  // TRANSICOES_ATENDIMENTO (utils/atendimento.ts) define de quais status cada ação pode partir.
  const transicao = obterTransicaoAtendimento(acao);
  if (!transicao) throw new AppError(400, 'Ação inválida');

  const check = db
    .prepare('SELECT status FROM agendamentos WHERE id=? AND oficina_id=?')
    .get(agendamentoId, oficinaId) as { status: string } | undefined;
  if (!check) throw new AppError(404, 'Agendamento não encontrado');
  if (!(transicao.de as string[]).includes(check.status)) {
    throw new AppError(409, 'Esta ação não está disponível na etapa atual do agendamento. Atualize a tela.');
  }

  // Cada UPDATE abaixo repete o status lido (WHERE status=?): se outra ação mudou o agendamento nesse
  // meio-tempo, nada é alterado. Recusar e cancelar liberam o horário (saem do índice parcial).
  const motivoTexto = typeof motivo === 'string' ? motivo.trim() : '';
  const transaction = db.transaction(() => {
    if (acao === 'iniciar') {
      // Ao iniciar o atendimento, abre a OS com numeração sequencial própria da oficina e pré-cadastra o serviço agendado como mão de obra.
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

/**
 * Lista o histórico de atendimentos concluídos pela oficina, incluindo a nota e o comentário da avaliação do cliente quando disponíveis.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Lista de agendamentos concluídos ordenados da data mais recente para a mais antiga.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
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

/**
 * Carrega as fotos, os itens lançados (com subtotal calculado por item) e o resumo financeiro do atendimento.
 *
 * @param agendamentoId - ID do agendamento consultado.
 * @returns Objeto contendo a lista de `fotos`, lista de `itens` e os `totais` consolidados por categoria.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
function carregarRegistroAtendimento(agendamentoId: number) {
  const fotos = db
    .prepare('SELECT id, url, criado_em FROM agendamento_fotos WHERE agendamento_id=? ORDER BY id')
    .all(agendamentoId);
  const itens = (
    db.prepare('SELECT * FROM agendamento_itens WHERE agendamento_id=? ORDER BY id').all(agendamentoId) as any[]
  ).map((item) => ({ ...item, valor_total: valorTotalItem(item) }));
  return { fotos, itens, totais: calcularTotaisAtendimento(itens) };
}

/**
 * Verifica se o agendamento pertence à oficina e se está com status `em_andamento`,
 * bloqueando alterações no registro técnico antes do início ou após a conclusão da Ordem de Serviço.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento a ser modificado.
 * @returns Objeto com o `id` do atendimento validado para edição.
 * @throws {AppError} Lança erro 404 se o agendamento não existir ou 409 se não estiver em andamento.
 */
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

/**
 * Remove do disco o arquivo físico correspondente a uma foto de atendimento, usando `path.basename`
 * para evitar travessia de diretório.
 *
 * @param urlOuNome - URL pública ou nome do arquivo da foto.
 * @returns Não retorna valor.
 */
function removerArquivoFotoAtendimento(urlOuNome: string) {
  const arquivo = path.join(PASTA_FOTOS_ATENDIMENTO, path.basename(urlOuNome));
  if (fs.existsSync(arquivo)) fs.unlinkSync(arquivo);
}

/**
 * Busca os dados completos de um agendamento da oficina juntamente com todo o seu registro técnico (fotos, itens e totais).
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento consultado.
 * @returns Objeto com os dados do `agendamento`, `fotos`, `itens` e `totais`.
 * @throws {AppError} Lança erro 404 caso o agendamento não exista ou não pertença à oficina.
 */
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

/**
 * Salva os campos textuais de diagnóstico e execução da Ordem de Serviço (defeito reclamado e descrição dos serviços).
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param dados - Payload com `defeito_reclamado` e `descricao_servicos`.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 se os textos excederem o limite, 404 se não encontrado ou 409 se não estiver em andamento.
 */
export function salvarRegistro(oficinaId: number, agendamentoId: number, dados: unknown): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const resultado = validarRegistroAtendimento(dados);
  if ('error' in resultado) throw new AppError(400, resultado.error);
  db.prepare(
    "UPDATE agendamentos SET defeito_reclamado=?, descricao_servicos=?, atualizado_em=datetime('now','localtime') WHERE id=?"
  ).run(resultado.dados.defeito_reclamado, resultado.dados.descricao_servicos, atendimento.id);
}

/**
 * Valida previamente se o atendimento pode receber uma nova foto antes de o middleware gravar o arquivo no disco.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @returns Não retorna valor caso o envio seja permitido.
 * @throws {AppError} Lança erro 400 se o limite de fotos foi atingido, 404 se o agendamento não existir ou 409 se não estiver em andamento.
 */
export function validarNovaFoto(oficinaId: number, agendamentoId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const total = (
    db.prepare('SELECT COUNT(*) as c FROM agendamento_fotos WHERE agendamento_id=?').get(atendimento.id) as any
  ).c;
  if (total >= LIMITE_FOTOS_ATENDIMENTO) {
    throw new AppError(400, `Limite de ${LIMITE_FOTOS_ATENDIMENTO} fotos por atendimento atingido.`);
  }
}

/**
 * Registra no banco de dados uma foto recém-enviada para o atendimento; caso ocorra qualquer erro de validação
 * ou persistência, exclui o arquivo físico para evitar arquivos órfãos no servidor.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param arquivo - Nome do arquivo salvo no diretório de uploads.
 * @returns Objeto contendo o `id` do registro da foto e sua `url` pública.
 * @throws {AppError} Lança erro 404 ou 409 caso o atendimento não seja editável.
 */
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

/**
 * Exclui uma foto do registro do atendimento no banco de dados e apaga o respectivo arquivo físico do disco.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param fotoId - ID da foto a ser removida.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 404 se o agendamento ou a foto não existirem, ou 409 se o atendimento não estiver em andamento.
 */
export function removerFoto(oficinaId: number, agendamentoId: number, fotoId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const foto = db
    .prepare('SELECT id, url FROM agendamento_fotos WHERE id=? AND agendamento_id=?')
    .get(fotoId, atendimento.id) as { id: number; url: string } | undefined;
  if (!foto) throw new AppError(404, 'Foto não encontrada.');
  db.prepare('DELETE FROM agendamento_fotos WHERE id=?').run(foto.id);
  removerArquivoFotoAtendimento(foto.url);
}

/**
 * Adiciona um item (peça instalada/retirada, produto ou mão de obra) à Ordem de Serviço de um atendimento em andamento.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param dados - Dados do item (tipo, código, descrição, quantidade, unidade e valor unitário).
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 se os dados forem inválidos ou o limite de itens for atingido, 404 se não encontrado ou 409 se não editável.
 */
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

/**
 * Atualiza os dados e valores de um item existente na Ordem de Serviço enquanto o atendimento está em andamento.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param itemId - ID do item a ser atualizado.
 * @param dados - Novos dados validados para o item.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 para dados inválidos, 404 se o agendamento/item não existir ou 409 se o atendimento não estiver em andamento.
 */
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

/**
 * Remove um item lançado na Ordem de Serviço de um atendimento em andamento.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param agendamentoId - ID do agendamento em andamento.
 * @param itemId - ID do item a ser excluído.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 404 se o agendamento ou item não for encontrado, ou 409 se o atendimento não estiver em andamento.
 */
export function removerItem(oficinaId: number, agendamentoId: number, itemId: number): void {
  const atendimento = buscarAtendimentoEditavel(oficinaId, agendamentoId);
  const result = db
    .prepare('DELETE FROM agendamento_itens WHERE id=? AND agendamento_id=?')
    .run(itemId, atendimento.id);
  if (!result.changes) throw new AppError(404, 'Item não encontrado.');
}

/**
 * Recupera os dados consolidados para emissão da Ordem de Serviço (OS) após a conclusão do atendimento,
 * mascarando o CPF do cliente para proteção de dados pessoais.
 *
 * @param oficinaId - ID da oficina responsável pelo atendimento.
 * @param agendamentoId - ID do agendamento concluído.
 * @returns Objeto contendo os dados da `os` (com CPF mascarado), identificação da `oficina`, `itens` executados e `totais`.
 * @throws {AppError} Lança erro 404 se o agendamento não existir ou 409 se o atendimento ainda não tiver sido concluído ou não possuir número de OS.
 */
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
