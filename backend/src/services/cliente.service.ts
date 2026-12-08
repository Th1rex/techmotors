/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de service: aqui ficam as regras de negócio e o SQL. As funções recebem dados simples (ids e
 * objetos), nunca req ou res; por isso servem tanto para as rotas quanto para os testes automatizados.
 * Quando uma regra é violada, a função lança um AppError e para ali mesmo.
 * Este arquivo reúne o que o cliente faz além de agendar: vitrine e busca de oficinas, perfil público da
 * oficina, veículos, avaliações, favoritos e notificações (usado por routes/cliente.ts).
 */

import db from '../config/database';
import { AppError, comMensagemDeFalha, ehErroDeChaveEstrangeira } from '../errors/AppError';

import { garantirOficinaVisivel } from './agendamento.service';

// Regras do cliente: vitrine e busca de oficinas, perfil público da oficina,
// veículos, avaliações, favoritos e notificações.

/**
 * Parâmetros de filtro e coordenadas geográficas utilizados na busca pública de oficinas.
 */
export interface FiltrosBusca {
  q?: unknown;
  categoria?: unknown;
  cidade?: unknown;
  lat: number;
  lng: number;
}

/**
 * Estrutura de entrada para cadastro e atualização de veículos do cliente.
 */
export interface DadosVeiculo {
  placa?: unknown;
  marca?: unknown;
  modelo?: unknown;
  ano?: unknown;
  tipo?: unknown;
}

/**
 * Dados enviados pelo cliente ao avaliar um atendimento concluído.
 */
export interface DadosAvaliacao {
  agendamento_id?: number;
  estrelas?: number;
  comentario?: string;
}

/**
 * Normaliza um texto de busca removendo acentos (diacríticos), convertendo para minúsculas e eliminando espaços nas extremidades.
 *
 * @param value - Valor bruto a ser normalizado.
 * @returns String limpa e sem acentuação para comparação insensível a caixa e acentos.
 */
function normalizarBusca(value: unknown): string {
  // NFD separa cada letra do seu acento (á vira a + acento); o replace seguinte apaga os acentos soltos.
  // Assim "Mecânica" e "mecanica" ficam iguais na comparação.
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/**
 * Lista todas as categorias distintas de serviços que possuem ofertas ativas em oficinas aprovadas e com conta ativa.
 *
 * @returns Lista de objetos contendo o nome de cada `categoria` disponível na plataforma.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
function listarCategoriasAtivas() {
  return db
    .prepare(
      // JOIN junta linhas de tabelas relacionadas (serviço da oficina -> catálogo -> oficina -> usuário).
      // DISTINCT tira as repetições. As letras os, cs, o e u são apelidos curtos das tabelas.
      `SELECT DISTINCT cs.categoria FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         JOIN oficinas o ON o.usuario_id=os.oficina_id
         JOIN usuarios u ON u.id=o.usuario_id
         WHERE os.ativo=1 AND cs.ativo=1 AND o.status_aprovacao='aprovada' AND u.status='ativo'
         ORDER BY cs.categoria`
    )
    .all();
}

// ─── VITRINE E BUSCA ────────────────────────────────

/**
 * Carrega os dados da tela inicial (vitrine) do cliente, retornando as categorias ativas e até 6 oficinas em destaque:
 * prioriza as mais próximas das coordenadas do cliente ou, na ausência de geolocalização, as de maior nota média.
 *
 * @param lat - Latitude atual do cliente (`NaN` quando não informada).
 * @param lng - Longitude atual do cliente (`NaN` quando não informada).
 * @returns Objeto contendo a lista de `categorias` ativas e as `oficinas` em destaque.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function carregarHome(lat: number, lng: number) {
  const categorias = listarCategoriasAtivas();

  let oficinas;
  // isNaN = "não é um número". Se o cliente não liberou a localização, lat e lng chegam como NaN.
  if (!isNaN(lat) && !isNaN(lng)) {
    // Ordena por proximidade usando o quadrado da distância euclidiana em graus (aproximação planar rápida para ranking local).
    oficinas = db
      .prepare(
        `SELECT o.*, u.nome,
          ((o.latitude - ?) * (o.latitude - ?) + (o.longitude - ?) * (o.longitude - ?)) AS dist
         FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
         WHERE o.status_aprovacao='aprovada' AND u.status='ativo' AND o.latitude IS NOT NULL
         ORDER BY dist ASC LIMIT 6`
      )
      .all(lat, lat, lng, lng);
  } else {
    oficinas = db
      .prepare(
        `SELECT o.*, u.nome FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
          WHERE o.status_aprovacao='aprovada' AND u.status='ativo' ORDER BY o.nota_media DESC LIMIT 6`
      )
      .all();
  }
  return { categorias, oficinas };
}

/**
 * Pesquisa oficinas aprovadas e ativas filtrando por termo livre (nome fantasia ou nome do serviço), categoria e cidade,
 * ordenando por proximidade geográfica quando há coordenadas válidas (oficinas sem localização cadastrada vão para o fim)
 * ou por nota média, e anexando prévia de até 3 serviços.
 *
 * @param filtros - Critérios de busca (`q`, `categoria`, `cidade`, `lat`, `lng`).
 * @returns Objeto com a lista desduplicada de `oficinas` (com `servicos_preview`) e as `categorias` ativas.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function buscarOficinas(filtros: FiltrosBusca) {
  const q = normalizarBusca(filtros.q);
  const categoria = normalizarBusca(filtros.categoria);
  const cidade = normalizarBusca(filtros.cidade);
  const { lat, lng } = filtros;

  let sql = `SELECT DISTINCT o.*, u.nome, u.telefone, cs.nome AS servico_nome,
               cs.categoria AS servico_categoria FROM oficinas o
               JOIN usuarios u ON u.id=o.usuario_id
               LEFT JOIN oficina_servicos os ON os.oficina_id=o.usuario_id AND os.ativo=1
               LEFT JOIN catalogo_servicos cs ON cs.id=os.servico_id AND cs.ativo=1
               WHERE o.status_aprovacao='aprovada' AND u.status='ativo'`;
  // O SQL é montado em partes conforme os filtros; params guarda, na mesma ordem, o valor de cada ?.
  const params: any[] = [];
  if (isFinite(lat) && isFinite(lng)) {
    // Calcula distância quadrática em relação às coordenadas do usuário para ordenar da mais próxima à mais distante.
    sql = sql.replace(
      'SELECT DISTINCT o.*, u.nome, u.telefone',
      'SELECT DISTINCT o.*, u.nome, u.telefone, ((o.latitude - ?) * (o.latitude - ?) + (o.longitude - ?) * (o.longitude - ?)) AS dist'
    );
    params.push(lat, lat, lng, lng);
    // Oficinas sem latitude/longitude têm distância NULL, que o SQLite coloca antes de qualquer número:
    // "dist IS NULL" manda essas oficinas para o fim da lista, depois das que têm localização.
    sql += ' ORDER BY dist IS NULL, dist ASC, o.nota_media DESC';
  } else {
    sql += ' ORDER BY o.nota_media DESC';
  }

  const oficinasFiltradas = db
    .prepare(sql)
    .all(...params)
    // filter percorre a lista e mantém só os itens para os quais a função devolve true. Os filtros de texto são
    // feitos aqui, em JavaScript, para ignorar acentos (o SQLite não faz isso sozinho).
    .filter((oficina: any) => {
      const nomeOficina = normalizarBusca(oficina.nome_fantasia);
      const nomeServico = normalizarBusca(oficina.servico_nome);
      const categoriaServico = normalizarBusca(oficina.servico_categoria);
      const cidadeOficina = normalizarBusca(oficina.cidade);

      // Compatibiliza a categoria unificada "Scanner / Diagnóstico" com registros legados cadastrados apenas como "Diagnóstico".
      const categoriaCompatível =
        categoria === 'scanner / diagnostico'
          ? categoriaServico === 'scanner / diagnostico' || categoriaServico === 'diagnostico'
          : !categoria || categoriaServico === categoria;

      return (
        (!q || nomeOficina.includes(q) || nomeServico.includes(q)) &&
        categoriaCompatível &&
        (!cidade || cidadeOficina.includes(cidade))
      );
    }) as any[];
  // Como o JOIN com serviços gera múltiplas linhas por oficina, remove duplicatas preservando a primeira ocorrência (e a ordem).
  const oficinas = oficinasFiltradas.filter(
    (oficina, index, resultados) =>
      resultados.findIndex((resultado) => resultado.usuario_id === oficina.usuario_id) === index
  );

  // Adicionar serviços de cada oficina
  const stmtServicos = db.prepare(
    `SELECT cs.nome FROM oficina_servicos os
       JOIN catalogo_servicos cs ON cs.id=os.servico_id
       WHERE os.oficina_id=? AND os.ativo=1 AND cs.ativo=1 LIMIT 3`
  );
  // forEach roda a função para cada oficina: anexa até 3 nomes de serviços (servicos_preview), usados nos cartões da busca.
  oficinas.forEach((o: any) => {
    o.servicos_preview = (stmtServicos.all(o.usuario_id) as any[]).map((s: any) => s.nome);
  });

  return { oficinas, categorias: listarCategoriasAtivas() };
}

// ─── PERFIL PÚBLICO DA OFICINA ──────────────────────

/**
 * Obtém os dados do perfil público de uma oficina aprovada e ativa, incluindo seu catálogo de serviços ativos,
 * grade semanal de horários de funcionamento e as 5 avaliações visíveis mais recentes.
 *
 * @param oficinaId - ID de usuário da oficina consultada.
 * @returns Objeto contendo `oficina`, `servicos`, `disponibilidade` e `avaliacoes`.
 * @throws {AppError} Lança erro 404 caso a oficina não exista, não esteja aprovada ou esteja com conta inativa.
 */
export function buscarPerfilOficina(oficinaId: number) {
  const oficina = db
    .prepare(
      `SELECT o.*, u.nome, u.telefone FROM oficinas o JOIN usuarios u ON u.id=o.usuario_id
       WHERE o.usuario_id=? AND o.status_aprovacao='aprovada' AND u.status='ativo'`
    )
    .get(oficinaId) as any;
  if (!oficina) throw new AppError(404, 'Oficina não encontrada');

  const servicos = db
    .prepare(
      `SELECT os.*, cs.nome AS servico_nome, cs.categoria
       FROM oficina_servicos os JOIN catalogo_servicos cs ON cs.id=os.servico_id
       WHERE os.oficina_id=? AND os.ativo=1 AND cs.ativo=1`
    )
    .all(oficinaId);
  const disponibilidade = db
    .prepare(
      'SELECT dia_semana, hora_inicio, hora_fim FROM disponibilidade WHERE oficina_id=? AND ativo=1 ORDER BY dia_semana'
    )
    .all(oficinaId);
  const avaliacoes = db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome FROM avaliacoes a
       JOIN usuarios u ON u.id=a.cliente_id
       WHERE a.oficina_id=? AND a.ocultada=0 ORDER BY a.criado_em DESC LIMIT 5`
    )
    .all(oficinaId);

  return { oficina, servicos, disponibilidade, avaliacoes };
}

/**
 * Lista todas as avaliações públicas (não ocultadas pela moderação) de uma oficina visível.
 *
 * @param oficinaId - ID da oficina consultada.
 * @returns Lista completa de avaliações visíveis ordenadas da mais recente para a mais antiga.
 * @throws {AppError} Lança erro 404 caso a oficina não esteja ativa e aprovada.
 */
export function listarAvaliacoesDaOficina(oficinaId: number) {
  garantirOficinaVisivel(oficinaId);
  return db
    .prepare(
      `SELECT a.*, u.nome AS cliente_nome FROM avaliacoes a
       JOIN usuarios u ON u.id=a.cliente_id
       WHERE a.oficina_id=? AND a.ocultada=0 ORDER BY a.criado_em DESC`
    )
    .all(oficinaId);
}

// ─── VEÍCULOS ───────────────────────────────────────

/**
 * Dados do veículo após validação e normalização de placa, ano e categoria.
 */
interface VeiculoValidado {
  placa: string;
  marca: string;
  modelo: string;
  ano: number | null;
  tipo: string;
}

/**
 * Valida e normaliza os dados de um veículo, exigindo placa no formato brasileiro antigo (`ABC-1234`)
 * ou padrão Mercosul (`ABC1D23`), ano opcional entre 1980 e 2030, e tipo restrito a `'carro'` ou `'moto'`.
 *
 * @param body - Dados brutos informados pelo cliente.
 * @returns Objeto contendo `dados` normalizados em caso de sucesso ou `error` com a mensagem de validação.
 */
function validarDadosVeiculo(body: DadosVeiculo): { error: string } | { dados: VeiculoValidado } {
  // O tipo de retorno "{ error } | { dados }" significa "ou um, ou outro": quem chama testa com
  // 'error' in resultado para saber se a validação falhou.
  const { placa, marca, modelo } = body;
  if (
    typeof placa !== 'string' ||
    typeof marca !== 'string' ||
    typeof modelo !== 'string' ||
    !placa.trim() ||
    !marca.trim() ||
    !modelo.trim()
  ) {
    return { error: 'Placa, marca e modelo são obrigatórios.' };
  }

  // Tira hífen e espaços e passa para maiúsculas. Depois as regex conferem os dois padrões de placa:
  // antigo (3 letras + 4 números, ABC1234) e Mercosul (3 letras, número, letra, 2 números, ABC1D23).
  const placaSemSeparadores = placa.replace(/[\s-]/g, '').toUpperCase();
  const placaValida = /^[A-Z]{3}\d{4}$/.test(placaSemSeparadores) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(placaSemSeparadores);
  if (!placaValida) return { error: 'Placa inválida. Use ABC-1234 ou ABC1D23.' };

  const ano = body.ano === '' || body.ano == null ? null : Number(body.ano);
  if (ano !== null && (!Number.isInteger(ano) || ano < 1980 || ano > 2030)) {
    return { error: 'Ano inválido. Informe um ano entre 1980 e 2030.' };
  }

  const tipo = body.tipo || 'carro';
  if (tipo !== 'carro' && tipo !== 'moto') return { error: 'Tipo de veículo inválido.' };

  // Padroniza placas antigas com hífen (ABC-1234) e mantém placas Mercosul sem separador (ABC1D23).
  const placaNormalizada = /^[A-Z]{3}\d{4}$/.test(placaSemSeparadores)
    ? `${placaSemSeparadores.slice(0, 3)}-${placaSemSeparadores.slice(3)}`
    : placaSemSeparadores;
  return { dados: { placa: placaNormalizada, marca: marca.trim(), modelo: modelo.trim(), ano, tipo } };
}

/**
 * Verifica se já existe um veículo cadastrado no sistema com a mesma placa (ignorando hífen, espaços e caixa),
 * permitindo excluir um ID específico da verificação durante edições.
 *
 * @param placa - Placa a ser verificada.
 * @param id - ID opcional do próprio veículo em atualização para não acusar conflito consigo mesmo.
 * @returns Registro contendo o `id` do veículo conflitante ou `undefined` se a placa estiver livre.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
function placaJaCadastrada(placa: string, id?: number) {
  return db
    .prepare(
      `SELECT id FROM veiculos
       WHERE REPLACE(REPLACE(UPPER(placa), '-', ''), ' ', '')=?
         AND (? IS NULL OR id<>?)
       LIMIT 1`
    )
    .get(placa.replace(/[\s-]/g, '').toUpperCase(), id ?? null, id ?? null);
}

/**
 * Lista todos os veículos cadastrados na garagem de um cliente.
 *
 * @param clienteId - ID do cliente autenticado.
 * @returns Array com os veículos pertencentes ao cliente.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarVeiculos(clienteId: number) {
  return db.prepare('SELECT * FROM veiculos WHERE cliente_id=?').all(clienteId);
}

/**
 * Cadastra um novo veículo para o cliente após validar formato de placa, unicidade global no sistema e integridade da conta.
 *
 * @param clienteId - ID do cliente proprietário do veículo.
 * @param dados - Dados do veículo (placa, marca, modelo, ano, tipo).
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 se os dados forem inválidos, se a placa já estiver em uso ou se a conta do cliente for inválida, ou 500 em erro inesperado.
 */
export function cadastrarVeiculo(clienteId: number, dados: DadosVeiculo): void {
  // comMensagemDeFalha executa o bloco e transforma falhas inesperadas em erro 500 com esta mensagem.
  comMensagemDeFalha('Erro ao cadastrar veículo.', () => {
    const resultado = validarDadosVeiculo(dados);
    if ('error' in resultado) throw new AppError(400, resultado.error);
    if (placaJaCadastrada(resultado.dados.placa)) throw new AppError(400, 'Placa já cadastrada no sistema.');

    try {
      db.prepare('INSERT INTO veiculos (cliente_id, placa, marca, modelo, ano, tipo) VALUES (?, ?, ?, ?, ?, ?)').run(
        clienteId,
        resultado.dados.placa,
        resultado.dados.marca,
        resultado.dados.modelo,
        resultado.dados.ano,
        resultado.dados.tipo
      );
    } catch (err) {
      // O usuário do token não tem cadastro de cliente (conta removida ou token antigo).
      if (ehErroDeChaveEstrangeira(err)) throw new AppError(400, 'Erro de conta. Faça logout e entre novamente.');
      throw err;
    }
  });
}

/**
 * Atualiza os dados cadastrais de um veículo pertencente ao cliente, garantindo que a nova placa não colida com outro veículo.
 *
 * @param clienteId - ID do cliente proprietário.
 * @param veiculoId - ID do veículo a ser atualizado.
 * @param dados - Novos atributos do veículo.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 se o ID/dados forem inválidos ou a placa já pertencer a outro registro, ou 404 se o veículo não for encontrado.
 */
export function atualizarVeiculo(clienteId: number, veiculoId: number, dados: DadosVeiculo): void {
  comMensagemDeFalha('Erro ao atualizar veículo.', () => {
    if (!Number.isInteger(veiculoId) || veiculoId <= 0) throw new AppError(400, 'Veículo inválido.');

    const resultado = validarDadosVeiculo(dados);
    if ('error' in resultado) throw new AppError(400, resultado.error);
    if (placaJaCadastrada(resultado.dados.placa, veiculoId)) {
      throw new AppError(400, 'Placa já cadastrada no sistema.');
    }

    const atualizacao = db
      .prepare('UPDATE veiculos SET placa=?, marca=?, modelo=?, ano=?, tipo=? WHERE id=? AND cliente_id=?')
      .run(
        resultado.dados.placa,
        resultado.dados.marca,
        resultado.dados.modelo,
        resultado.dados.ano,
        resultado.dados.tipo,
        veiculoId,
        clienteId
      );
    // changes = quantas linhas o UPDATE alterou. Zero significa que o veículo não existe ou é de outro
    // cliente (o WHERE exige o cliente_id do usuário logado).
    if (atualizacao.changes === 0) throw new AppError(404, 'Veículo não encontrado.');
  });
}

/**
 * Remove um veículo do cliente, impedindo a exclusão caso existam agendamentos não cancelados vinculados a ele
 * e limpando em cascata agendamentos cancelados e eventuais avaliações associadas.
 *
 * @param clienteId - ID do cliente proprietário.
 * @param veiculoId - ID do veículo a ser removido.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 para ID inválido, 404 se o veículo não existir ou 409 se houver agendamento ativo/concluído vinculado.
 */
export function removerVeiculo(clienteId: number, veiculoId: number): void {
  comMensagemDeFalha('Não foi possível remover o veículo.', () => {
    if (isNaN(veiculoId)) throw new AppError(400, 'Veículo inválido.');

    const veiculo = db.prepare('SELECT id FROM veiculos WHERE id=? AND cliente_id=?').get(veiculoId, clienteId);
    if (!veiculo) throw new AppError(404, 'Veículo não encontrado.');

    const agendamento = db
      .prepare("SELECT id FROM agendamentos WHERE veiculo_id=? AND status <> 'cancelado' LIMIT 1")
      .get(veiculoId);
    if (agendamento) {
      throw new AppError(
        409,
        'Este veículo possui agendamento ativo e não pode ser excluído. Cancele o agendamento primeiro.'
      );
    }

    // Apaga na ordem dos dependentes: avaliações, depois agendamentos (aqui só restam cancelados) e por fim o
    // veículo. Na ordem contrária, a FOREIGN KEY recusaria a exclusão.
    db.prepare('DELETE FROM avaliacoes WHERE agendamento_id IN (SELECT id FROM agendamentos WHERE veiculo_id=?)').run(
      veiculoId
    );
    db.prepare('DELETE FROM agendamentos WHERE veiculo_id=?').run(veiculoId);
    db.prepare('DELETE FROM veiculos WHERE id=? AND cliente_id=?').run(veiculoId, clienteId);
  });
}

// ─── AVALIAÇÕES ─────────────────────────────────────

/**
 * Recalcula e persiste a nota média e o total de avaliações de uma oficina, considerando exclusivamente
 * avaliações visíveis (`ocultada = 0`).
 * Também é chamada pela moderação do administrador ao ocultar ou restaurar uma avaliação.
 *
 * @param oficinaId - ID da oficina cuja reputação será atualizada.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na atualização do banco de dados.
 */
export function recalcularNotaOficina(oficinaId: number): void {
  db.prepare(
    // Subconsultas: AVG calcula a média das estrelas e COUNT conta as avaliações, ignorando as ocultadas pela moderação.
    `UPDATE oficinas SET
        nota_media=(SELECT AVG(qtd_estrelas) FROM avaliacoes WHERE oficina_id=? AND ocultada=0),
        total_avaliacoes=(SELECT COUNT(*) FROM avaliacoes WHERE oficina_id=? AND ocultada=0)
        WHERE usuario_id=?`
  ).run(oficinaId, oficinaId, oficinaId);
}

/**
 * Registra a avaliação do cliente (1 a 5 estrelas e comentário opcional) para um atendimento concluído
 * e atualiza transacionalmente a nota média da oficina.
 *
 * @param clienteId - ID do cliente autor da avaliação.
 * @param dados - Objeto com `agendamento_id`, `estrelas` (1 a 5) e `comentario`.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 400 se a nota for inválida ou se o agendamento não pertencer ao cliente/não estiver concluído.
 * @throws {Error} Lança erro de restrição `UNIQUE` do SQLite caso o agendamento já tenha sido avaliado anteriormente.
 */
export function avaliarAtendimento(clienteId: number, dados: DadosAvaliacao): void {
  const { agendamento_id, estrelas, comentario } = dados;
  if (!agendamento_id || !estrelas || estrelas < 1 || estrelas > 5) {
    throw new AppError(400, 'Avaliação inválida.');
  }
  const ag = db
    .prepare(`SELECT * FROM agendamentos WHERE id=? AND cliente_id=? AND status='concluido'`)
    .get(agendamento_id, clienteId) as any;
  if (!ag) throw new AppError(400, 'Agendamento não disponível para avaliação.');

  // UNIQUE(agendamento_id) em avaliacoes garante uma avaliação por atendimento: a segunda tentativa vira
  // 409 ("Você já avaliou este agendamento.") no tratarErros. Avaliar não gera notificação para a oficina.
  const transaction = db.transaction(() => {
    db.prepare(
      'INSERT INTO avaliacoes (agendamento_id, cliente_id, oficina_id, qtd_estrelas, comentario) VALUES (?, ?, ?, ?, ?)'
    ).run(agendamento_id, clienteId, ag.oficina_id, estrelas, comentario || '');
    recalcularNotaOficina(ag.oficina_id);
  });
  transaction();
}

// ─── FAVORITOS ──────────────────────────────────────

/**
 * Lista as oficinas favoritadas pelo cliente que permanecem aprovadas e com conta ativa.
 *
 * @param clienteId - ID do cliente autenticado.
 * @returns Lista de oficinas favoritas com dados de localização, avaliação e telefone.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarFavoritos(clienteId: number) {
  return db
    .prepare(
      `SELECT f.*, o.nome_fantasia, o.bairro, o.cidade, o.uf, o.nota_media, o.total_avaliacoes, o.latitude, o.longitude, u.telefone
       FROM favoritos f
       JOIN oficinas o ON o.usuario_id=f.oficina_id
       JOIN usuarios u ON u.id=f.oficina_id
       WHERE f.cliente_id=? AND o.status_aprovacao='aprovada' AND u.status='ativo'
       ORDER BY f.criado_em DESC`
    )
    .all(clienteId);
}

/**
 * Adiciona uma oficina visível à lista de favoritos do cliente (operação idempotente via `INSERT OR IGNORE`).
 *
 * @param clienteId - ID do cliente autenticado.
 * @param oficinaId - ID da oficina a ser favoritada.
 * @returns Não retorna valor.
 * @throws {AppError} Lança erro 404 caso a oficina não esteja ativa e aprovada.
 */
export function favoritarOficina(clienteId: number, oficinaId: number): void {
  garantirOficinaVisivel(oficinaId);
  // INSERT OR IGNORE: se o favorito já existe (UNIQUE cliente + oficina), não faz nada em vez de dar erro.
  db.prepare('INSERT OR IGNORE INTO favoritos (cliente_id, oficina_id) VALUES (?, ?)').run(clienteId, oficinaId);
}

/**
 * Remove uma oficina da lista de favoritos do cliente.
 *
 * @param clienteId - ID do cliente autenticado.
 * @param oficinaId - ID da oficina a ser removida dos favoritos.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na exclusão no banco de dados.
 */
export function desfavoritarOficina(clienteId: number, oficinaId: number): void {
  db.prepare('DELETE FROM favoritos WHERE cliente_id=? AND oficina_id=?').run(clienteId, oficinaId);
}

/**
 * Verifica se uma determinada oficina ativa e aprovada está marcada como favorita pelo cliente.
 *
 * @param clienteId - ID do cliente autenticado.
 * @param oficinaId - ID da oficina consultada.
 * @returns `true` se a oficina estiver favoritada e visível, ou `false` caso contrário.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function oficinaEstaFavoritada(clienteId: number, oficinaId: number): boolean {
  const fav = db
    .prepare(
      `SELECT f.id FROM favoritos f
         JOIN oficinas o ON o.usuario_id=f.oficina_id
         JOIN usuarios u ON u.id=o.usuario_id
         WHERE f.cliente_id=? AND f.oficina_id=? AND o.status_aprovacao='aprovada' AND u.status='ativo'`
    )
    .get(clienteId, oficinaId);
  return !!fav;
}

// ─── NOTIFICAÇÕES ───────────────────────────────────

/**
 * Lista as 50 notificações mais recentes do cliente e contabiliza o total de notificações não lidas.
 *
 * @param clienteId - ID do cliente autenticado.
 * @returns Objeto contendo o array de `notificacoes` e a contagem `nao_lidas`.
 * @throws {Error} Caso ocorra falha na consulta ao banco de dados.
 */
export function listarNotificacoes(clienteId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(clienteId);
  const naoLidas = db
    .prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0')
    .get(clienteId) as any;
  return { notificacoes, nao_lidas: naoLidas.total };
}

/**
 * Marca todas as notificações do cliente como lidas.
 *
 * @param clienteId - ID do cliente autenticado.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na atualização do banco de dados.
 */
export function marcarTodasComoLidas(clienteId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(clienteId);
}

/**
 * Marca uma notificação específica do cliente como lida.
 *
 * @param clienteId - ID do cliente destinatário da notificação.
 * @param notificacaoId - ID da notificação a ser marcada como lida.
 * @returns Não retorna valor.
 * @throws {Error} Caso ocorra falha na atualização do banco de dados.
 */
export function marcarComoLida(clienteId: number, notificacaoId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE id=? AND usuario_id=?').run(notificacaoId, clienteId);
}
