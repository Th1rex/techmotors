/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de service: aqui ficam as regras de negócio e o SQL. As funções recebem dados simples (ids e
 * objetos), nunca req ou res; por isso servem tanto para as rotas quanto para os testes automatizados.
 * Quando uma regra é violada, a função lança um AppError e para ali mesmo.
 * Este arquivo reúne o que a oficina configura e consulta: aprovação, perfil, expediente, bloqueios,
 * serviços, métricas e notificações (usado por routes/oficina.ts). A agenda, o quadro de atendimento e a
 * ordem de serviço ficam no agendamento.service.ts.
 */

import db from '../config/database';
import { AppError } from '../errors/AppError';
import { gerarCsv, CsvValue } from '../utils/csv';
import { hoje, mesAtual } from '../utils/datas';
import { MENSAGEM_UF_INVALIDA, normalizarUf, ufValida } from '../utils/enderecos';

// Regras da oficina: aprovação, perfil, serviços próprios, disponibilidade semanal,
// bloqueios de datas, métricas (painel e CSV) e notificações.

/**
 * Campos editáveis do perfil cadastral e de endereço de uma oficina mecânica.
 */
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

/**
 * Representa o expediente de atendimento de uma oficina em um dia específico da semana (0 = domingo a 6 = sábado).
 */
export interface DiaDisponibilidade {
  dia_semana: number;
  hora_inicio: string;
  hora_fim: string;
  ativo: boolean;
}

/**
 * Dados para criação de um período de bloqueio na agenda da oficina (férias, feriados ou manutenção).
 */
export interface DadosBloqueio {
  data_inicio?: string;
  data_fim?: string;
  motivo?: string;
}

/**
 * Payload de entrada para criação ou edição de um serviço próprio oferecido pela oficina.
 */
export interface DadosServicoOficina {
  nome?: unknown;
  categoria?: unknown;
  descricao?: unknown;
  preco_modalidade?: unknown;
  preco?: unknown;
  duracao?: unknown;
}

// ─── APROVAÇÃO E PERFIL ─────────────────────────────

/**
 * Consulta os dados cadastrais e o status de aprovação da oficina associada ao usuário.
 *
 * @param oficinaId - ID do usuário correspondente à oficina.
 * @returns Registro completo da tabela `oficinas` ou `null` caso não exista.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function buscarStatus(oficinaId: number) {
  return db.prepare('SELECT * FROM oficinas WHERE usuario_id=?').get(oficinaId) || null;
}

/**
 * Garante que a oficina já tenha sido aprovada pelo administrador antes de liberar o acesso
 * às funcionalidades operacionais da área da oficina.
 * É chamada pelo router de /api/oficina em todas as rotas, exceto GET /status (tela de aguardo).
 *
 * @param oficinaId - ID do usuário correspondente à oficina.
 * @returns Não retorna valor caso a oficina esteja aprovada.
 * @throws {AppError} Lança erro 403 contendo o status atual (`pendente` ou `rejeitada`) e o eventual motivo da rejeição.
 */
export function exigirOficinaAprovada(oficinaId: number): void {
  const oficina = db
    .prepare('SELECT status_aprovacao, motivo_rejeicao FROM oficinas WHERE usuario_id=?')
    .get(oficinaId) as { status_aprovacao: string; motivo_rejeicao: string | null } | undefined;

  // O 3º argumento do AppError (extras) vai junto no JSON: a tela de aguardo usa status_aprovacao e motivo_rejeicao.
  // ?. (encadeamento opcional) evita erro quando oficina é undefined.
  if (!oficina || oficina.status_aprovacao !== 'aprovada') {
    throw new AppError(403, 'Sua oficina precisa ser aprovada pelo administrador para acessar este recurso.', {
      status_aprovacao: oficina?.status_aprovacao || 'pendente',
      motivo_rejeicao: oficina?.motivo_rejeicao || null,
    });
  }
}

/**
 * Busca os dados completos do perfil da oficina combinados com informações de contato da conta de usuário.
 *
 * @param oficinaId - ID do usuário correspondente à oficina.
 * @returns Dados cadastrais da oficina juntamente com nome do responsável, e-mail e telefone.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function buscarPerfil(oficinaId: number) {
  return db
    .prepare(
      `SELECT o.*, u.nome, u.email, u.telefone FROM oficinas o
       JOIN usuarios u ON u.id=o.usuario_id WHERE o.usuario_id=?`
    )
    .get(oficinaId);
}

/**
 * Atualiza os dados de contato do usuário responsável e as informações comerciais e de endereço da oficina.
 *
 * @param oficinaId - ID do usuário correspondente à oficina.
 * @param dados - Novos dados de perfil e endereço da oficina.
 * @returns Não retorna valor.
 * @throws {AppError} 400 se a UF não for uma das 27 siglas de estado.
 * @throws {Error} Caso ocorra falha nas instruções de atualização no banco de dados.
 */
export function atualizarPerfil(oficinaId: number, dados: DadosPerfilOficina): void {
  const { nome, telefone, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep } = dados;
  if (!ufValida(uf)) throw new AppError(400, MENSAGEM_UF_INVALIDA);
  db.prepare('UPDATE usuarios SET nome=?, telefone=? WHERE id=?').run(nome, telefone, oficinaId);
  db.prepare(
    'UPDATE oficinas SET nome_fantasia=?, razao_social=?, logradouro=?, numero=?, bairro=?, cidade=?, uf=?, cep=? WHERE usuario_id=?'
  ).run(nome_fantasia, razao_social, logradouro, numero, bairro, cidade, normalizarUf(uf), cep, oficinaId);
}

// ─── DISPONIBILIDADE E BLOQUEIOS ────────────────────

/**
 * Lista a grade semanal de horários de funcionamento configurada pela oficina.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Lista de registros de disponibilidade por dia da semana.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarDisponibilidade(oficinaId: number) {
  return db.prepare('SELECT * FROM disponibilidade WHERE oficina_id=?').all(oficinaId);
}

/**
 * Substitui integralmente a grade semanal de disponibilidade da oficina em uma transação atômica,
 * persistindo apenas os dias marcados como ativos e com horários de início e fim preenchidos.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param dias - Lista com a configuração de expediente de cada dia da semana.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha durante a transação no banco de dados.
 */
export function salvarDisponibilidade(oficinaId: number, dias: DiaDisponibilidade[]): void {
  const transaction = db.transaction(() => {
    // Estratégia "apaga e regrava": em vez de comparar dia a dia o que mudou, apaga a grade antiga e grava a
    // nova inteira, dentro da transação (se algo falhar, a grade antiga volta).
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

/**
 * Lista todos os períodos de bloqueio de agenda cadastrados pela oficina, ordenados do mais recente ao mais antigo.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Lista de bloqueios de agenda da oficina.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarBloqueios(oficinaId: number) {
  return db.prepare('SELECT * FROM bloqueios WHERE oficina_id=? ORDER BY data_inicio DESC').all(oficinaId);
}

/**
 * Faz o parsing e validação estrita de uma string de data e hora no formato `AAAA-MM-DDTHH:MM` (com segundos opcionais
 * e aceitando espaço no lugar de `T`), rejeitando datas calendárias inexistentes como 31 de fevereiro.
 *
 * @param valor - Valor bruto de data/hora enviado na requisição.
 * @returns Timestamp em milissegundos (base UTC para comparação consistente) ou `null` se o formato ou a data for inválida.
 */
function lerDataHora(valor: unknown): number | null {
  if (typeof valor !== 'string') return null;
  // Os parênteses da regex capturam ano, mês, dia, hora, minuto e segundo (opcional); exec devolve esses pedaços ou null.
  const partes = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(valor);
  if (!partes) return null;
  // slice(1) pula o texto inteiro (posição 0) e map converte cada pedaço em número.
  // No Date, o mês começa em 0 (janeiro = 0); por isso mes - 1.
  const [ano, mes, dia, hora, minuto, segundo] = partes.slice(1).map((p) => Number(p || 0));
  const instante = new Date(Date.UTC(ano, mes - 1, dia, hora, minuto, segundo));
  // O construtor Date faz rollover automático em datas impossíveis (ex.: 31/02 vira 03/03); confere se os componentes permaneceram idênticos.
  const igual =
    instante.getUTCFullYear() === ano &&
    instante.getUTCMonth() === mes - 1 &&
    instante.getUTCDate() === dia &&
    instante.getUTCHours() === hora &&
    instante.getUTCMinutes() === minuto &&
    instante.getUTCSeconds() === segundo;
  return igual ? instante.getTime() : null;
}

/**
 * Registra um novo período de bloqueio na agenda da oficina, impedindo novos agendamentos no intervalo informado.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param dados - Objeto com `data_inicio`, `data_fim` e `motivo` opcional.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 422 caso as datas sejam inválidas ou o término não seja posterior ao início.
 */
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

/**
 * Remove um período de bloqueio da agenda da oficina.
 *
 * @param oficinaId - ID da oficina proprietária do bloqueio.
 * @param bloqueioId - ID do bloqueio a ser excluído.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na exclusão no banco de dados.
 */
export function removerBloqueio(oficinaId: number, bloqueioId: number): void {
  db.prepare('DELETE FROM bloqueios WHERE id=? AND oficina_id=?').run(bloqueioId, oficinaId);
}

// ─── SERVIÇOS PRÓPRIOS ──────────────────────────────

/**
 * Lista todos os serviços oferecidos pela oficina e as categorias distintas vinculadas a esses serviços.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Objeto contendo a lista de ofertas em `meus_servicos` e as `categorias` utilizadas pela oficina.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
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

/**
 * Valida os atributos obrigatórios e limites de um serviço da oficina: nome (até 100 caracteres),
 * categoria (até 80 caracteres), modalidade de preço (`fixo`, `a_partir_de` ou `orcamento`),
 * valor não negativo (quando não for sob orçamento) e duração entre 1 e 1440 minutos.
 *
 * @param servico - Objeto com os dados do serviço a validar.
 * @returns Mensagem de erro de validação ou `null` quando todos os campos são válidos.
 */
function validarServicoOficina(servico: DadosServicoOficina): string | null {
  // Cada if devolve a primeira mensagem de erro encontrada; se nenhum falhar, a função devolve null (tudo válido).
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

/**
 * Cria um novo serviço exclusivo para a oficina, inserindo tanto o item no catálogo quanto o vínculo
 * de preço e duração em `oficina_servicos` dentro de uma transação.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param dados - Dados do serviço (nome, categoria, descrição, modalidade de preço, preço e duração).
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 caso qualquer campo do serviço seja inválido.
 */
export function criarServico(oficinaId: number, dados: DadosServicoOficina): void {
  const { nome, categoria, descricao, preco_modalidade, preco, duracao } = dados;
  const validationError = validarServicoOficina({ nome, categoria, preco_modalidade, preco, duracao });
  if (validationError) throw new AppError(400, validationError);

  // Cada oficina possui seu próprio registro em catalogo_servicos para permitir edições isoladas de nome e categoria.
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

/**
 * Atualiza o nome, categoria, descrição, modalidade de preço, valor e duração de um serviço pertencente à oficina.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param ofertaId - ID do vínculo do serviço em `oficina_servicos`.
 * @param dados - Novos dados para o serviço.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 para dados inválidos ou 404 caso o serviço não pertença à oficina.
 */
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

/**
 * Remove uma oferta de serviço do catálogo ativo da oficina.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @param ofertaId - ID da oferta em `oficina_servicos` a ser removida.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 404 caso a oferta de serviço não seja encontrada para a oficina.
 */
export function removerServico(oficinaId: number, ofertaId: number): void {
  const result = db.prepare('DELETE FROM oficina_servicos WHERE id=? AND oficina_id=?').run(ofertaId, oficinaId);
  if (!result.changes) throw new AppError(404, 'Serviço não encontrado.');
}

// ─── MÉTRICAS ───────────────────────────────────────

/**
 * Gera o conteúdo de um relatório CSV (separado por ponto e vírgula) com os indicadores consolidados de desempenho,
 * receita, reputação e o histórico detalhado de todos os atendimentos concluídos pela oficina.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita soma o valor_estimado dos agendamentos
 * concluídos, e não o total dos itens da OS; por isso pode divergir do valor final do atendimento.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns String formatada em CSV pronta para exportação/download.
 * @throws {Error} Caso ocorra falha nas consultas ao banco de dados.
 */
export function gerarCsvMetricas(oficinaId: number): string {
  const totals = db
    .prepare(
      // SUM(CASE WHEN ... THEN 1 ELSE 0 END) conta só as linhas que atendem à condição: uma única consulta traz
      // todas as contagens. COALESCE(x, 0) troca NULL por 0. substr(data_hora,1,7) pega "AAAA-MM" para comparar com o mês atual.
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
    .get(mesAtual(), mesAtual(), oficinaId) as Record<string, number | null>;
  const workshop = db
    .prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?')
    .get(oficinaId) as { nota_media: number; total_avaliacoes: number };
  // CsvValue[][]: lista de linhas, e cada linha é uma lista de células. Toda linha tem 7 colunas para casar
  // com o cabeçalho; '' deixa a célula vazia.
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

/**
 * Calcula os indicadores do painel gerencial (dashboard) da oficina: contagem de agendamentos por status,
 * receita acumulada e mensal, nota média, compromissos ativos do dia atual (fuso de Brasília) e solicitações pendentes.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita soma o valor_estimado dos agendamentos
 * concluídos, e não o total dos itens da OS.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Objeto consolidado com todas as métricas operacionais e financeiras da oficina.
 * @throws {Error} Caso ocorra falha nas consultas ao banco de dados.
 */
export function calcularMetricas(oficinaId: number) {
  const porStatus = db
    // GROUP BY status: uma linha por status, com a quantidade de agendamentos em cada um.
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
  const mes = (
    db
      .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND substr(data_hora,1,7)=?`)
      .get(oficinaId, mesAtual()) as any
  ).c;
  const receitaMes = (
    db
      .prepare(
        `SELECT COALESCE(SUM(valor_estimado),0) as total FROM agendamentos WHERE oficina_id=? AND status='concluido' AND substr(data_hora,1,7)=?`
      )
      .get(oficinaId, mesAtual()) as any
  ).total;

  // Agendamentos de hoje (fuso de Brasília)
  const agendamentosHoje = db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome, cs.nome AS servico, v.placa
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.oficina_id=? AND DATE(a.data_hora)=? AND a.status IN ('confirmado','solicitado','em_andamento')
       ORDER BY a.data_hora ASC`
    )
    .all(oficinaId, hoje());

  // Pendentes
  const pendentes = (
    db
      .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND status='solicitado'`)
      .get(oficinaId) as any
  ).c;

  // Transforma a lista [{ status: "concluido", c: 5 }, ...] no objeto { concluido: 5, ... }, mais fácil de usar na tela.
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

/**
 * Lista as 50 notificações mais recentes destinadas à oficina e o total de notificações ainda não lidas.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Objeto contendo a lista de `notificacoes` e o contador `nao_lidas`.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarNotificacoes(oficinaId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(oficinaId);
  const naoLidas = (
    db.prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0').get(oficinaId) as any
  ).total;
  return { notificacoes, nao_lidas: naoLidas };
}

/**
 * Marca todas as notificações da oficina como lidas.
 *
 * @param oficinaId - ID da oficina autenticada.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na atualização no banco de dados.
 */
export function marcarTodasComoLidas(oficinaId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(oficinaId);
}
