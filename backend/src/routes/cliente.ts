/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de rotas: recebe a requisição HTTP, chama uma função do service e devolve a resposta.
 * Aqui não há regra de negócio nem SQL (isso fica em services/).
 * - Router() cria um conjunto de rotas que o server.ts liga a um prefixo (ex.: /api/cliente).
 * - router.get, post, put e delete seguem os verbos HTTP: GET busca, POST cria, PUT altera, DELETE remove.
 * - Dentro da rota: req.params são partes da URL (/agendamento/:id), req.query vem depois do ? na URL
 *   (?data=2026-12-10), req.body são os dados JSON enviados e req.user é o usuário do token.
 * - res.json(...) responde em JSON (status 200 por padrão); res.status(201) indica "registro criado".
 * - "import * as xService" junta todas as funções exportadas do service num objeto (ex.: clienteService.listarVeiculos).
 */

/**
 * Rotas de /api/cliente: vitrine e busca de oficinas, horários livres, agendamento, veículos,
 * avaliações, favoritos, histórico, notificações e comprovante.
 *
 * Todas exigem token de um usuário do tipo cliente (autenticar + exigirTipo('cliente')). A rota só lê
 * a requisição e chama o service (cliente.service ou agendamento.service).
 */
import { Router, Response } from 'express';

import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as agendamentoService from '../services/agendamento.service';
import * as clienteService from '../services/cliente.service';

const router = Router();
// router.use registra middlewares para TODAS as rotas deste arquivo: primeiro confere o token (autenticar),
// depois o perfil do usuário (exigirTipo).
router.use(autenticar, exigirTipo('cliente'));

/**
 * GET /api/cliente/home
 * Carrega a tela inicial do cliente com as categorias de serviços disponíveis e a lista de oficinas
 * aprovadas em destaque, ordenadas pela proximidade quando latitude e longitude são informadas
 * (a distância em km é calculada no front-end).
 *
 * @param req Requisição autenticada com `lat` e `lng` opcionais na query string.
 * @param res Resposta HTTP com `{ oficinas, categorias, usuario }`.
 * @returns Dados da vitrine inicial do cliente.
 */
router.get(
  '/home',
  capturarErros((req: AuthRequest, res: Response) => {
    const home = clienteService.carregarHome(parseFloat(req.query.lat as string), parseFloat(req.query.lng as string));
    res.json({ ...home, usuario: req.user });
  })
);

/**
 * GET /api/cliente/busca
 * Pesquisa oficinas aprovadas filtrando por termo livre (`q`, insensível a acentos), categoria de serviço
 * e cidade, ordenando por proximidade geográfica quando as coordenadas do cliente estão disponíveis.
 *
 * @param req Requisição contendo os filtros `q`, `categoria`, `cidade`, `lat` e `lng` na query string.
 * @param res Resposta HTTP com `{ oficinas }`.
 * @returns Lista de oficinas que atendem aos critérios de busca.
 */
router.get(
  '/busca',
  capturarErros((req: AuthRequest, res: Response) => {
    const resultado = clienteService.buscarOficinas({
      q: req.query.q,
      categoria: req.query.categoria,
      cidade: req.query.cidade,
      lat: parseFloat(req.query.lat as string),
      lng: parseFloat(req.query.lng as string),
    });
    res.json(resultado);
  })
);

/**
 * GET /api/cliente/oficina/:id
 * Obtém o perfil público detalhado de uma oficina aprovada, incluindo catálogo de serviços ativos,
 * horários de disponibilidade semanal e avaliações recentes visíveis.
 *
 * @param req Requisição contendo o `id` da oficina nos parâmetros de rota.
 * @param res Resposta HTTP com `{ oficina, servicos, disponibilidade, avaliacoes }`.
 * @returns Dados completos da oficina para exibição e início do agendamento.
 * @throws {AppError} 404 caso a oficina não exista ou não esteja aprovada.
 */
router.get(
  '/oficina/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(clienteService.buscarPerfilOficina(parseInt(req.params.id)));
  })
);

/**
 * GET /api/cliente/oficina/:id/avaliacoes
 * Lista todas as avaliações públicas (visíveis) recebidas por uma oficina específica.
 *
 * @param req Requisição contendo o `id` da oficina nos parâmetros de rota.
 * @param res Resposta HTTP com `{ avaliacoes }`.
 * @returns Lista completa de avaliações da oficina.
 */
router.get(
  '/oficina/:id/avaliacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ avaliacoes: clienteService.listarAvaliacoesDaOficina(parseInt(req.params.id)) });
  })
);

/**
 * GET /api/cliente/calendario
 * Monta o calendário de um mês para o agendamento: cada dia vem como `livre`, `bloqueado` (com o
 * `motivo` cadastrado pela oficina), `fechado` (sem expediente) ou `passado`.
 *
 * @param req Requisição contendo `oficina_id` e `mes` (`AAAA-MM`) na query string.
 * @param res Resposta HTTP com `{ mes, dias: [{ data, situacao, motivo }] }`.
 * @returns Situação de cada dia do mês.
 * @throws {AppError} 400 se o mês for inválido ou 404 se a oficina não estiver visível.
 */
router.get(
  '/calendario',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.montarCalendario(parseInt(req.query.oficina_id as string), req.query.mes));
  })
);

/**
 * GET /api/cliente/horarios
 * Monta a grade de horários (de hora em hora) de uma oficina para uma data específica, com a situação
 * de cada horário (`livre`, `ocupado` ou `bloqueado` com o motivo), considerando o expediente do dia
 * da semana, os bloqueios de agenda e os agendamentos ativos.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a tela de agendamento envia sempre duracao=60.
 *
 * @param req Requisição contendo `oficina_id`, `data` (`AAAA-MM-DD`) e `duracao` (em minutos) na query string.
 * @param res Resposta HTTP com `{ expediente, bloqueio_dia, horarios, slots }` (`slots` = só os livres, `HH:MM`).
 * @returns Grade do dia e lista de horários livres.
 * @throws {AppError} 400 se a data for inválida ou 404 se a oficina não estiver visível.
 */
router.get(
  '/horarios',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(
      agendamentoService.consultarHorarios(
        parseInt(req.query.oficina_id as string),
        req.query.data,
        parseInt(req.query.duracao as string) || 60
      )
    );
  })
);

/**
 * POST /api/cliente/agendar
 * Registra uma nova solicitação de agendamento de serviço automotivo após validar que o cliente tem veículo
 * (e que o veículo escolhido é dele), o expediente da oficina, a ausência de bloqueios e a disponibilidade do horário.
 *
 * @param req Requisição autenticada contendo `oficina_id`, `servico_ids`, `data`, `hora` e `veiculo_id`.
 * @param res Resposta HTTP 201 com `{ id, message }`.
 * @returns Identificador do agendamento criado.
 * @throws {AppError} 400 sem veículo cadastrado, com veículo de outro cliente ou dados inválidos; 404 oficina inexistente;
 *   409 data/horário bloqueado pela oficina (com `motivo`) ou horário ocupado; 422 fora do expediente.
 */
router.post(
  '/agendar',
  capturarErros((req: AuthRequest, res: Response) => {
    const id = agendamentoService.agendar(req.user!.id, req.body);
    res.status(201).json({ id, message: 'Agendamento solicitado!' });
  })
);

/**
 * GET /api/cliente/agendamentos
 * Lista todos os agendamentos realizados pelo cliente autenticado, ordenados do mais recente ao mais antigo.
 *
 * @param req Requisição autenticada do cliente.
 * @param res Resposta HTTP com `{ agendamentos }`.
 * @returns Lista de agendamentos com dados de oficina, veículo, serviço e avaliação associada.
 */
router.get(
  '/agendamentos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ agendamentos: agendamentoService.listarAgendamentosDoCliente(req.user!.id) });
  })
);

/**
 * POST /api/cliente/cancelar/:id
 * Cancela um agendamento pertencente ao cliente autenticado (desde que ainda esteja como `solicitado`
 * ou `confirmado`), liberando imediatamente o horário na agenda da oficina e notificando o estabelecimento.
 *
 * @param req Requisição contendo o `id` do agendamento na rota e o `motivo` opcional no corpo JSON.
 * @param res Resposta HTTP confirmando o cancelamento.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o agendamento já estiver em andamento/finalizado ou 404 se não pertencer ao cliente.
 */
router.post(
  '/cancelar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.cancelarPeloCliente(req.user!.id, parseInt(req.params.id), req.body.motivo);
    res.json({ message: 'Agendamento cancelado.' });
  })
);

/**
 * GET /api/cliente/veiculos
 * Lista todos os veículos cadastrados na garagem do cliente autenticado.
 *
 * @param req Requisição autenticada do cliente.
 * @param res Resposta HTTP com `{ veiculos }`.
 * @returns Lista de veículos do cliente.
 */
router.get(
  '/veiculos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ veiculos: clienteService.listarVeiculos(req.user!.id) });
  })
);

/**
 * POST /api/cliente/veiculos
 * Cadastra um novo veículo para o cliente autenticado, validando marca, modelo, ano e formato da placa
 * (padrão antigo `ABC-1234` ou Mercosul `ABC1D23`).
 *
 * @param req Requisição contendo `marca`, `modelo`, `ano`, `placa` e `cor` no corpo JSON.
 * @param res Resposta HTTP 201 confirmando o cadastro.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para placa/ano inválidos ou 409 se a placa já estiver registrada no sistema.
 */
router.post(
  '/veiculos',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.cadastrarVeiculo(req.user!.id, req.body);
    res.status(201).json({ message: 'Veículo cadastrado!' });
  })
);

/**
 * PUT /api/cliente/veiculos/:id
 * Atualiza os dados de um veículo pertencente ao cliente autenticado.
 *
 * @param req Requisição contendo o `id` do veículo na rota e os novos dados no corpo JSON.
 * @param res Resposta HTTP confirmando a atualização.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para dados inválidos, 404 se o veículo não pertencer ao cliente ou 409 para placa duplicada.
 */
router.put(
  '/veiculos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.atualizarVeiculo(req.user!.id, Number(req.params.id), req.body);
    res.json({ message: 'Veículo atualizado.' });
  })
);

/**
 * DELETE /api/cliente/veiculos/:id
 * Remove um veículo da garagem do cliente autenticado, impedindo a exclusão caso existam
 * agendamentos não cancelados vinculados a ele (os cancelados são apagados junto).
 *
 * @param req Requisição contendo o `id` do veículo nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a remoção.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o veículo possuir agendamentos vinculados ou 404 se não pertencer ao cliente.
 */
router.delete(
  '/veiculos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.removerVeiculo(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Veículo removido.' });
  })
);

/**
 * POST /api/cliente/avaliar
 * Registra a avaliação do cliente (nota de 1 a 5 estrelas e comentário opcional) para um atendimento
 * já `concluido` e recalcula a média de avaliações da oficina (avaliar não gera notificação).
 *
 * @param req Requisição contendo `agendamento_id`, `nota` e `comentario` no corpo JSON.
 * @param res Resposta HTTP confirmando o envio da avaliação.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para nota inválida/atendimento não concluído, 404 se agendamento inválido ou 409 se já avaliado.
 */
router.post(
  '/avaliar',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.avaliarAtendimento(req.user!.id, req.body);
    res.json({ message: 'Avaliação enviada!' });
  })
);

// ─── FAVORITOS ──────────────────────────────────────

/**
 * GET /api/cliente/favoritos
 * Lista todas as oficinas mecânicas marcadas como favoritas pelo cliente autenticado.
 *
 * @param req Requisição autenticada do cliente.
 * @param res Resposta HTTP com `{ favoritos }`.
 * @returns Lista de oficinas favoritas do cliente.
 */
router.get(
  '/favoritos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ favoritos: clienteService.listarFavoritos(req.user!.id) });
  })
);

/**
 * POST /api/cliente/favoritos/:oficina_id
 * Adiciona uma oficina mecânica à lista de favoritos do cliente autenticado.
 *
 * @param req Requisição contendo o `oficina_id` nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a adição aos favoritos.
 * @returns Mensagem de confirmação.
 */
router.post(
  '/favoritos/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.favoritarOficina(req.user!.id, parseInt(req.params.oficina_id));
    res.json({ message: 'Oficina favoritada!' });
  })
);

/**
 * DELETE /api/cliente/favoritos/:oficina_id
 * Remove uma oficina mecânica da lista de favoritos do cliente autenticado.
 *
 * @param req Requisição contendo o `oficina_id` nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a remoção dos favoritos.
 * @returns Mensagem de confirmação.
 */
router.delete(
  '/favoritos/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.desfavoritarOficina(req.user!.id, parseInt(req.params.oficina_id));
    res.json({ message: 'Removido dos favoritos.' });
  })
);

/**
 * GET /api/cliente/favorito/:oficina_id
 * Verifica se uma oficina específica já está marcada como favorita pelo cliente autenticado.
 *
 * @param req Requisição contendo o `oficina_id` nos parâmetros de rota.
 * @param res Resposta HTTP com `{ favoritado: boolean }`.
 * @returns Indicador booleano de favoritismo.
 */
router.get(
  '/favorito/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ favoritado: clienteService.oficinaEstaFavoritada(req.user!.id, parseInt(req.params.oficina_id)) });
  })
);

// ─── HISTÓRICO DE SERVIÇOS ──────────────────────────

/**
 * GET /api/cliente/historico
 * Lista o histórico de serviços automotivos concluídos do cliente autenticado, permitindo
 * filtrar opcionalmente por um veículo específico (`veiculo_id`).
 *
 * @param req Requisição contendo o filtro opcional `veiculo_id` na query string.
 * @param res Resposta HTTP com `{ historico }`.
 * @returns Lista de serviços concluídos com dados da oficina, veículo e avaliação.
 */
router.get(
  '/historico',
  capturarErros((req: AuthRequest, res: Response) => {
    const veiculoId = req.query.veiculo_id ? parseInt(req.query.veiculo_id as string) : null;
    res.json({ historico: agendamentoService.listarHistoricoDoCliente(req.user!.id, veiculoId) });
  })
);

// ─── NOTIFICAÇÕES ───────────────────────────────────

/**
 * GET /api/cliente/notificacoes
 * Retorna as últimas notificações do cliente autenticado (confirmações, início/conclusão de serviço,
 * recusas ou cancelamentos) juntamente com o contador de não lidas.
 *
 * @param req Requisição autenticada do cliente.
 * @param res Resposta HTTP com `{ notificacoes, nao_lidas }`.
 * @returns Lista de notificações e total de itens não lidos.
 */
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(clienteService.listarNotificacoes(req.user!.id));
  })
);

/**
 * POST /api/cliente/notificacoes/ler
 * Marca todas as notificações do cliente autenticado como lidas.
 *
 * @param req Requisição autenticada do cliente.
 * @param res Resposta HTTP confirmando a atualização.
 * @returns Mensagem de confirmação.
 */
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'Notificações marcadas como lidas.' });
  })
);

/**
 * POST /api/cliente/notificacoes/ler/:id
 * Marca uma notificação específica do cliente autenticado como lida.
 *
 * @param req Requisição contendo o `id` da notificação nos parâmetros de rota.
 * @param res Resposta HTTP de confirmação.
 * @returns Objeto `{ message: 'OK' }`.
 */
router.post(
  '/notificacoes/ler/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.marcarComoLida(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'OK' });
  })
);

// ─── COMPROVANTE / RECIBO ───────────────────────────

/**
 * GET /api/cliente/comprovante/:id
 * Recupera os dados do comprovante de um agendamento do cliente: oficina (CNPJ, endereço e telefone),
 * serviço, veículo, data e horário, status e nome e e-mail do cliente.
 *
 * @param req Requisição contendo o `id` do agendamento nos parâmetros de rota.
 * @param res Resposta HTTP com `{ comprovante }`.
 * @returns Dados consolidados do comprovante para visualização e impressão.
 * @throws {AppError} 404 caso o agendamento não exista ou não pertença ao cliente autenticado.
 */
router.get(
  '/comprovante/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ comprovante: agendamentoService.buscarComprovante(req.user!.id, parseInt(req.params.id)) });
  })
);

// O server.ts importa este router e o liga ao prefixo da URL.
export default router;
