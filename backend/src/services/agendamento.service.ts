/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de service: aqui ficam as regras de negócio e o SQL. As funções recebem dados simples (ids e
 * objetos), nunca req ou res; por isso servem tanto para as rotas quanto para os testes automatizados.
 * Quando uma regra é violada, a função lança um AppError e para ali mesmo.
 * É o arquivo central do sistema: a agenda (grade de horários e calendário), o pedido do cliente e o
 * fluxo de atendimento da oficina até a ordem de serviço (OS). Usado por routes/cliente.ts e routes/oficina.ts.
 * Caminho de um agendamento: solicitado -> confirmado -> em_andamento -> concluido
 * (ou recusado / cancelado no meio do caminho).
 */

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
import { formatarDataBR, hoje, segundaFeiraDaSemana, somarDias } from '../utils/datas';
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

/** Expediente de um dia da semana (tabela disponibilidade). */
interface RegraExpediente {
  hora_inicio: string;
  hora_fim: string;
}

/** Período bloqueado pela oficina (tabela bloqueios), com o motivo informado por ela. */
interface PeriodoBloqueado {
  data_inicio: string;
  data_fim: string;
  motivo: string | null;
}

/** Situação de um horário na grade do dia: livre (branco na tela) ou indisponível (vermelho). */
export type SituacaoHorario = 'livre' | 'ocupado' | 'bloqueado';

/** Horário da grade do dia (de hora em hora), com o motivo do bloqueio quando houver. */
export interface HorarioDaGrade {
  hora: string;
  situacao: SituacaoHorario;
  motivo: string | null;
}

/** Grade de um dia: se a oficina atende, se o dia inteiro está bloqueado e a situação de cada horário. */
export interface GradeDoDia {
  expediente: boolean;
  bloqueio_dia: { motivo: string | null } | null;
  horarios: HorarioDaGrade[];
}

/** Situação de um dia no calendário do agendamento. */
export type SituacaoDia = 'livre' | 'bloqueado' | 'fechado' | 'passado';

/** Dia do calendário mostrado ao cliente; `motivo` vem preenchido quando a oficina bloqueou o dia inteiro. */
export interface DiaDoCalendario {
  data: string;
  situacao: SituacaoDia;
  motivo: string | null;
}

// Datas em JavaScript são contadas em milissegundos: 1 hora = 60 x 60 x 1000 = 3.600.000 ms.
const UMA_HORA_MS = 3600000;
/** Data no formato AAAA-MM-DD e mês no formato AAAA-MM, como chegam da tela de agendamento. */
const FORMATO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const FORMATO_MES = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Mensagem do agendamento recusado por falta de veículo (a tela mostra o mesmo texto). */
export const MENSAGEM_SEM_VEICULO = 'Cadastre um veículo antes de agendar um serviço.';

/**
 * Busca o expediente da oficina no dia da semana da data informada.
 *
 * @param oficinaId - ID da oficina.
 * @param data - Data no formato `AAAA-MM-DD`.
 * @returns Horário de abertura e fechamento ou `undefined` quando a oficina não atende nesse dia.
 */
function buscarExpediente(oficinaId: number, data: string): RegraExpediente | undefined {
  // Fixa 12:00:00 para evitar deslocamento de dia da semana causado por fuso horário local/UTC.
  const diaDaSemana = new Date(data + 'T12:00:00').getDay();
  return db
    .prepare('SELECT hora_inicio, hora_fim FROM disponibilidade WHERE oficina_id=? AND dia_semana=? AND ativo=1')
    .get(oficinaId, diaDaSemana) as RegraExpediente | undefined;
}

/**
 * Lista os bloqueios da oficina que tocam algum dia do período informado (inclusive).
 *
 * @param oficinaId - ID da oficina.
 * @param inicio - Primeiro dia do período (`AAAA-MM-DD`).
 * @param fim - Último dia do período (`AAAA-MM-DD`).
 * @returns Bloqueios com início, fim e motivo.
 */
function buscarBloqueiosDoPeriodo(oficinaId: number, inicio: string, fim: string): PeriodoBloqueado[] {
  return db
    .prepare(
      'SELECT data_inicio, data_fim, motivo FROM bloqueios WHERE oficina_id=? AND DATE(data_inicio)<=? AND DATE(data_fim)>=?'
    )
    .all(oficinaId, fim, inicio) as PeriodoBloqueado[];
}

/**
 * Gera os inícios dos horários da grade de um dia, de hora em hora dentro do expediente,
 * garantindo que o término (início + duração) não ultrapasse o fechamento.
 *
 * @param data - Data no formato `AAAA-MM-DD`.
 * @param regra - Expediente do dia.
 * @param duracao - Duração do atendimento em minutos.
 * @returns Lista de instantes (em milissegundos) de início de cada horário.
 */
function iniciosDaGrade(data: string, regra: RegraExpediente, duracao: number): number[] {
  // DESVIO CONHECIDO (Quadro 66 do TCC): expediente, "agora" e getHours() usam o fuso do
  // processo Node. No Render o processo roda em UTC, então os horários do dia corrente somem 3 horas
  // antes. Correção sugerida: TZ=America/Sao_Paulo no serviço ou montar a grade com utils/datas.ts.
  const inicio = new Date(`${data}T${regra.hora_inicio}`).getTime();
  const fim = new Date(`${data}T${regra.hora_fim}`).getTime();
  const inicios: number[] = [];
  for (let t = inicio; t + duracao * 60000 <= fim; t += UMA_HORA_MS) inicios.push(t);
  return inicios;
}

/**
 * Procura um bloqueio que se sobreponha ao intervalo do atendimento [início, início + duração).
 * Considera a sobreposição, e não só o início: um serviço das 09:00 às 10:00 também é recusado
 * quando a oficina bloqueou das 09:30 às 12:00.
 *
 * @param inicio - Início do atendimento em milissegundos.
 * @param duracao - Duração do atendimento em minutos.
 * @param bloqueios - Bloqueios do dia.
 * @returns O primeiro bloqueio que atinge o intervalo ou `undefined`.
 */
function bloqueioNoIntervalo(
  inicio: number,
  duracao: number,
  bloqueios: PeriodoBloqueado[]
): PeriodoBloqueado | undefined {
  const fim = inicio + duracao * 60000;
  return bloqueios.find((b) => inicio < new Date(b.data_fim).getTime() && fim > new Date(b.data_inicio).getTime());
}

/**
 * Junta os motivos (sem repetir e sem vazios) dos bloqueios informados.
 *
 * @param bloqueios - Bloqueios que atingem o dia ou o horário.
 * @returns Texto do motivo ou `null` quando a oficina não informou nenhum.
 */
function motivoDosBloqueios(bloqueios: PeriodoBloqueado[]): string | null {
  const motivos = [...new Set(bloqueios.map((b) => (b.motivo || '').trim()).filter(Boolean))];
  return motivos.length ? motivos.join('; ') : null;
}

/**
 * Formata um instante como `HH:MM` no fuso do processo.
 *
 * @param instante - Instante em milissegundos.
 * @returns Hora no formato `HH:MM`.
 */
function formatarHora(instante: number): string {
  const d = new Date(instante);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Monta a grade de horários de um dia (de hora em hora dentro do expediente), indicando para cada um
 * se está livre, ocupado por outro agendamento ativo ou bloqueado pela oficina (com o motivo).
 * Horários que já passaram ficam fora da lista. Quando nenhum horário da grade escapa dos bloqueios,
 * o dia inteiro é considerado bloqueado (`bloqueio_dia`).
 *
 * @param oficina_id - ID da oficina consultada.
 * @param data - Data desejada no formato `AAAA-MM-DD`.
 * @param duracao - Duração estimada total do serviço em minutos (padrão: 60).
 * @returns Grade do dia com a situação de cada horário.
 * @throws {Error} Caso ocorra falha nas consultas ao banco de dados SQLite.
 */
function montarGradeDoDia(oficina_id: number, data: string, duracao: number = 60): GradeDoDia {
  // Passo a passo: 1) expediente do dia da semana (sem expediente, a oficina está fechada);
  // 2) bloqueios e agendamentos ativos do dia; 3) cada horário da grade vira bloqueado, ocupado ou livre.
  // Horários que já passaram ficam de fora da lista.
  const regra = buscarExpediente(oficina_id, data);
  if (!regra) return { expediente: false, bloqueio_dia: null, horarios: [] };

  const bloqueios = buscarBloqueiosDoPeriodo(oficina_id, data, data);
  const ocupados = db
    .prepare(
      `SELECT data_hora, duracao_minutos FROM agendamentos WHERE oficina_id=? AND DATE(data_hora)=? AND status IN('solicitado','confirmado','em_andamento')`
    )
    .all(oficina_id, data) as any[];

  const inicios = iniciosDaGrade(data, regra, duracao);
  const agora = Date.now();
  const bloqueiosDaGrade: PeriodoBloqueado[] = [];
  const horarios: HorarioDaGrade[] = [];

  for (const t of inicios) {
    const bloqueio = bloqueioNoIntervalo(t, duracao, bloqueios);
    if (bloqueio) bloqueiosDaGrade.push(bloqueio);
    if (t <= agora) continue;

    if (bloqueio) {
      horarios.push({ hora: formatarHora(t), situacao: 'bloqueado', motivo: motivoDosBloqueios([bloqueio]) });
      continue;
    }
    // Sobreposição entre o novo atendimento [t, t + duracao] e os agendamentos ativos [oi, of2].
    const ocupado = ocupados.some((o) => {
      const oi = new Date(o.data_hora).getTime();
      const of2 = oi + o.duracao_minutos * 60000;
      return t < of2 && t + duracao * 60000 > oi;
    });
    horarios.push({ hora: formatarHora(t), situacao: ocupado ? 'ocupado' : 'livre', motivo: null });
  }

  const diaTodoBloqueado = inicios.length > 0 && bloqueiosDaGrade.length === inicios.length;
  return {
    expediente: true,
    bloqueio_dia: diaTodoBloqueado ? { motivo: motivoDosBloqueios(bloqueiosDaGrade) } : null,
    horarios,
  };
}

/**
 * Consulta a grade de horários de uma oficina em uma data, após validar sua visibilidade pública.
 * Devolve todos os horários do dia (livres, ocupados e bloqueados, com o motivo) para a tela pintar
 * de branco os disponíveis e de vermelho os indisponíveis, além da lista `slots` só com os livres.
 *
 * @param oficinaId - ID da oficina a ser consultada.
 * @param data - Data desejada no formato `AAAA-MM-DD`.
 * @param duracao - Duração total prevista do atendimento em minutos.
 *   DESVIO CONHECIDO (Quadro 66 do TCC): a tela de agendamento envia sempre 60 minutos, em vez
 *   da soma dos serviços escolhidos; o servidor revalida com a duração real em agendar() e pode
 *   recusar o horário com 422.
 * @returns Grade do dia (`expediente`, `bloqueio_dia`, `horarios`) e os horários livres (`slots`).
 * @throws {AppError} Lança erro 404 se a oficina não estiver ativa e aprovada ou 400 se a data for inválida.
 */
export function consultarHorarios(oficinaId: number, data: unknown, duracao: number) {
  garantirOficinaVisivel(oficinaId);
  if (typeof data !== 'string' || !FORMATO_DATA.test(data)) {
    throw new AppError(400, 'Informe a data no formato AAAA-MM-DD.');
  }
  const grade = montarGradeDoDia(oficinaId, data, duracao);
  // filter mantém só os horários livres e map transforma cada objeto apenas na hora ("09:00").
  // { ...grade, slots } copia todos os campos da grade e acrescenta slots.
  const slots = grade.horarios.filter((h) => h.situacao === 'livre').map((h) => h.hora);
  return { ...grade, slots };
}

/**
 * Lista apenas os horários livres para agendamento em uma oficina.
 *
 * @param oficinaId - ID da oficina a ser consultada.
 * @param data - Data desejada no formato `AAAA-MM-DD`.
 * @param duracao - Duração total prevista do atendimento em minutos.
 * @returns Array de strings com os horários disponíveis (`HH:MM`).
 * @throws {AppError} Lança erro 404 se a oficina não estiver ativa e aprovada.
 */
export function listarHorariosLivres(oficinaId: number, data: string, duracao: number): string[] {
  return consultarHorarios(oficinaId, data, duracao).slots;
}

/**
 * Monta o calendário de um mês para o agendamento: cada dia sai como `livre`, `bloqueado`
 * (a oficina bloqueou todo o expediente do dia, com o motivo cadastrado), `fechado` (sem expediente
 * nesse dia da semana) ou `passado`.
 *
 * @param oficinaId - ID da oficina consultada.
 * @param mes - Mês no formato `AAAA-MM`.
 * @returns Objeto com o `mes` e a lista de `dias`.
 * @throws {AppError} Lança erro 404 se a oficina não estiver visível ou 400 se o mês for inválido.
 */
export function montarCalendario(oficinaId: number, mes: unknown): { mes: string; dias: DiaDoCalendario[] } {
  garantirOficinaVisivel(oficinaId);
  if (typeof mes !== 'string' || !FORMATO_MES.test(mes)) throw new AppError(400, 'Informe o mês no formato AAAA-MM.');

  const datas: string[] = [];
  // Gera todas as datas do mês: começa no dia 01 e soma 1 dia enquanto a data ainda for do mesmo mês.
  for (let d = `${mes}-01`; d.startsWith(mes); d = somarDias(d, 1)) datas.push(d);

  // Map dia_semana -> expediente: consulta o banco uma vez só, em vez de uma vez para cada dia do mês.
  const regras = new Map<number, RegraExpediente>();
  const disponibilidade = db
    .prepare('SELECT dia_semana, hora_inicio, hora_fim FROM disponibilidade WHERE oficina_id=? AND ativo=1')
    .all(oficinaId) as (RegraExpediente & { dia_semana: number })[];
  for (const r of disponibilidade) regras.set(r.dia_semana, r);
  const bloqueios = buscarBloqueiosDoPeriodo(oficinaId, datas[0], datas[datas.length - 1]);
  const dataDeHoje = hoje();

  const dias = datas.map((data): DiaDoCalendario => {
    if (data < dataDeHoje) return { data, situacao: 'passado', motivo: null };
    const regra = regras.get(new Date(`${data}T12:00:00`).getDay());
    if (!regra) return { data, situacao: 'fechado', motivo: null };
    // Mesmo critério da grade do dia (horários de 60 minutos): bloqueado quando todos os horários são atingidos.
    const atingidos = iniciosDaGrade(data, regra, 60).map((t) => bloqueioNoIntervalo(t, 60, bloqueios));
    if (atingidos.length > 0 && atingidos.every(Boolean)) {
      return { data, situacao: 'bloqueado', motivo: motivoDosBloqueios(atingidos as PeriodoBloqueado[]) };
    }
    return { data, situacao: 'livre', motivo: null };
  });
  return { mes, dias };
}

/**
 * Registra uma nova solicitação de agendamento para o veículo do cliente, consolidando duração e valor
 * estimado dos serviços escolhidos, validando conflitos de agenda e enviando notificação à oficina.
 *
 * @param clienteId - ID do cliente autenticado que solicita o serviço.
 * @param dados - Objeto contendo oficina, serviços selecionados, veículo, data e horário.
 * @returns ID do agendamento recém-criado no banco de dados.
 * @throws {AppError} Lança erro 400 (cliente sem veículo, veículo de outro cliente, dados/serviços inválidos),
 *   404 (oficina inexistente), 409 (data/horário bloqueado pela oficina, com o `motivo`, ou horário ocupado)
 *   ou 422 (fora do expediente ou data passada).
 */
export function agendar(clienteId: number, dados: DadosAgendamento): number | bigint {
  const { oficina_id, servico_ids, data, hora, veiculo_id } = dados;

  // Veículo obrigatório: sem nenhum veículo cadastrado não há agendamento, qualquer que seja o pedido.
  const totalVeiculos = (
    db.prepare('SELECT COUNT(*) AS c FROM veiculos WHERE cliente_id=?').get(clienteId) as { c: number }
  ).c;
  if (!totalVeiculos) throw new AppError(400, MENSAGEM_SEM_VEICULO, { codigo: 'sem_veiculo' });

  if (!oficina_id || !Array.isArray(servico_ids) || !servico_ids.length || !data || !hora || !veiculo_id) {
    throw new AppError(400, 'Dados incompletos');
  }

  garantirOficinaVisivel(oficina_id);

  // Garante que o veículo informado pertence ao cliente autenticado.
  const veiculo = db.prepare('SELECT id FROM veiculos WHERE id=? AND cliente_id=?').get(veiculo_id, clienteId);
  if (!veiculo) throw new AppError(400, 'Veículo inválido: selecione um dos veículos cadastrados na sua conta.');

  // Soma duração e preço apenas dos serviços ativos vinculados à oficina e ao catálogo.
  // Para uma lista de tamanho variável, gera um ? para cada id ("?,?,?") e usa em IN (...);
  // assim a consulta continua protegida contra SQL Injection.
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

  // || usa o valor da direita quando o da esquerda é vazio: sem duração somada, considera 60 minutos.
  // datahora fica no formato gravado no banco: "AAAA-MM-DD HH:MM:00".
  const dur = totals?.total_dur || 60;
  const preco = totals?.total_preco || null;
  const datahora = `${data} ${hora}:00`;

  // Bloqueio da oficina: recusado aqui com 409 e o motivo, sem depender da tela (que já pinta o dia de vermelho).
  const inicioPedido = new Date(`${data}T${hora}`).getTime();
  const bloqueio = Number.isNaN(inicioPedido)
    ? undefined
    : bloqueioNoIntervalo(inicioPedido, dur, buscarBloqueiosDoPeriodo(oficina_id, data, data));
  if (bloqueio) {
    const motivo = motivoDosBloqueios([bloqueio]);
    throw new AppError(
      409,
      `A oficina bloqueou a agenda em ${formatarDataBR(data)}${motivo ? `. Motivo: ${motivo}` : ' (dia indisponível)'}. Escolha outra data ou horário.`,
      { bloqueado: true, motivo }
    );
  }

  // Distingue se o horário falhou por colisão com outro agendamento (409) ou por estar fora da grade/no passado (422).
  const horario = montarGradeDoDia(oficina_id, data, dur).horarios.find((h) => h.hora === hora);
  if (!horario) throw new AppError(422, 'Horário indisponível na agenda da oficina. Escolha um dos horários livres.');
  if (horario.situacao !== 'livre') throw new AppError(409, 'Esse horário acabou de ser ocupado. Escolha outro.');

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
    `${clienteNome} solicitou um agendamento para ${formatarDataBR(data, hora)}.`,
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
  // O próprio UPDATE confere o dono e o status (WHERE ... AND status IN ...): se nada mudou, ou o
  // agendamento não é deste cliente, ou o atendimento já começou.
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
  // Trecho de SQL reaproveitado nas duas consultas (ativos e concluídos); as subconsultas contam as fotos e os itens de cada cartão.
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

  // Record<string, unknown[]>: objeto cujas chaves são textos (o status) e os valores são listas de cartões.
  // O for logo abaixo coloca cada agendamento ativo na coluna do seu status.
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
  // Máquina de estados: cada ação só vale a partir de certos status (TRANSICOES_ATENDIMENTO em utils/atendimento.ts).
  // Ex.: só dá para "iniciar" um agendamento "confirmado"; fora disso a resposta é 409.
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
      // O defeito reclamado não é mais preenchido com o nome do serviço: a OS e o quadro mostram o
      // "Serviço solicitado" ao lado, e o defeito fica para o relato registrado pela oficina.
      db.prepare(
        `UPDATE agendamentos SET status='em_andamento', iniciado_em=datetime('now','localtime'),
             atualizado_em=datetime('now','localtime'),
             numero_os=COALESCE(numero_os, (SELECT COALESCE(MAX(numero_os), 0) + 1 FROM agendamentos WHERE oficina_id=?))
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
    // Tabela de mensagens: para cada ação, o tipo, o título e o texto da notificação enviada ao cliente.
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
  // Para cada item, copia os campos e acrescenta valor_total (quantidade x valor unitário).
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
  // Regra: fotos, itens e textos só mudam com o veículo na oficina (em andamento). Antes disso a OS ainda
  // não existe; depois da conclusão, a OS fica fechada.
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
  // path.basename pega só o nome do arquivo (descarta pastas como ../): só é possível apagar dentro da pasta de fotos.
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
    // O Multer já gravou o arquivo; se o registro no banco falhar, o arquivo é apagado e o erro segue adiante (throw err).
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
