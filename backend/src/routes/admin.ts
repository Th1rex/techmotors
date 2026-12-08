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
 * Rotas de /api/admin: dashboard e CSV, aprovação de oficinas, gestão de usuários, ranking,
 * moderação de avaliações e notificações.
 *
 * Todas exigem token de administrador (autenticar + exigirTipo('admin')). A rota só lê a requisição e
 * chama o admin.service.
 */
import { Router, Response } from 'express';

import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as adminService from '../services/admin.service';

const router = Router();
// router.use registra middlewares para TODAS as rotas deste arquivo: primeiro confere o token (autenticar),
// depois o perfil do usuário (exigirTipo).
router.use(autenticar, exigirTipo('admin'));

/**
 * GET /api/admin/metricas/exportar
 * Exporta o relatório consolidado de métricas da plataforma (usuários, oficinas, agendamentos e avaliações)
 * em formato CSV compatível com Excel (incluindo BOM UTF-8 `\uFEFF`).
 *
 * @param _req Requisição autenticada de administrador.
 * @param res Resposta HTTP com cabeçalhos de download `text/csv`.
 * @returns Arquivo `techmotors-metricas-admin.csv`.
 */
router.get(
  '/metricas/exportar',
  capturarErros((_req: AuthRequest, res: Response) => {
    const csv = adminService.gerarCsvMetricas();
    res
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      // Content-Disposition "attachment" faz o navegador baixar o arquivo em vez de exibi-lo. O caractere invisível no início
      // do texto (BOM) avisa ao Excel que o arquivo está em UTF-8, para os acentos aparecerem certos.
      .setHeader('Content-Disposition', 'attachment; filename="techmotors-metricas-admin.csv"')
      .send(`\uFEFF${csv}`);
  })
);

/**
 * GET /api/admin/dashboard
 * Carrega os indicadores globais do painel administrativo: totais de clientes, oficinas aprovadas e
 * pendentes, agendamentos, avaliações, receita, taxa de conclusão, evolução mensal, top 5 oficinas e
 * últimos agendamentos.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita soma o valor_estimado dos concluídos.
 *
 * @param _req Requisição autenticada de administrador.
 * @param res Resposta HTTP com os indicadores e listas do dashboard.
 * @returns Objeto consolidado de estatísticas da plataforma.
 */
router.get(
  '/dashboard',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json(adminService.carregarDashboard());
  })
);

/**
 * GET /api/admin/pendentes
 * Lista todas as oficinas mecânicas que aguardam análise e aprovação cadastral pelo administrador.
 *
 * @param _req Requisição autenticada de administrador.
 * @param res Resposta HTTP com `{ pendentes }`.
 * @returns Lista de oficinas com status `pendente`.
 */
router.get(
  '/pendentes',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json({ pendentes: adminService.listarOficinasPendentes() });
  })
);

/**
 * GET /api/admin/oficina/:id
 * Consulta os dados cadastrais e os serviços de uma oficina específica
 * para análise administrativa.
 *
 * @param req Requisição contendo o `id` da oficina nos parâmetros de rota.
 * @param res Resposta HTTP com os detalhes da oficina.
 * @returns Dados completos da oficina selecionada.
 * @throws {AppError} 404 caso a oficina não seja encontrada.
 */
router.get(
  '/oficina/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.buscarOficina(parseInt(req.params.id)));
  })
);

/**
 * POST /api/admin/aprovar/:id
 * Aprova o cadastro de uma oficina mecânica, registrando quem aprovou e quando e ativando a conta.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a aprovação não gera notificação para a oficina.
 *
 * @param req Requisição autenticada contendo o `id` da oficina na rota e o ID do admin em `req.user.id`.
 * @param res Resposta HTTP confirmando a aprovação.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 404 caso a oficina informada não exista.
 */
router.post(
  '/aprovar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.aprovarOficina(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Oficina aprovada!' });
  })
);

/**
 * POST /api/admin/rejeitar/:id
 * Rejeita o cadastro de uma oficina pendente, marcando-a como `rejeitada` e guardando o motivo,
 * que a oficina vê na tela de aguardo.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a rejeição não gera notificação e não altera o status da conta.
 *
 * @param req Requisição contendo o `id` da oficina na rota e o `motivo` opcional no corpo JSON.
 * @param res Resposta HTTP confirmando a rejeição.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 404 caso a oficina informada não exista.
 */
router.post(
  '/rejeitar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.rejeitarOficina(parseInt(req.params.id), req.body.motivo);
    res.json({ message: 'Oficina rejeitada.' });
  })
);

/**
 * GET /api/admin/usuarios
 * Lista os usuários cadastrados na plataforma com suporte a filtros combinados por perfil (`tipo`),
 * situação cadastral (`status`) e termo de busca textual (`busca` por nome ou e-mail).
 *
 * @param req Requisição contendo os parâmetros de consulta `tipo`, `busca` e `status`.
 * @param res Resposta HTTP com `{ usuarios }`.
 * @returns Lista filtrada de usuários enriquecida com dados de cliente ou oficina.
 */
router.get(
  '/usuarios',
  capturarErros((req: AuthRequest, res: Response) => {
    const usuarios = adminService.listarUsuarios({
      tipo: req.query.tipo as string,
      busca: req.query.busca as string,
      status: req.query.status as string,
    });
    res.json({ usuarios });
  })
);

/**
 * GET /api/admin/usuario/:id
 * Retorna a ficha detalhada de um usuário específico, incluindo veículos, agendamentos e avaliações
 * (quando cliente) ou dados da oficina, serviços, últimos agendamentos e avaliações recebidas (quando oficina).
 *
 * @param req Requisição contendo o `id` do usuário nos parâmetros de rota.
 * @param res Resposta HTTP com os dados completos do usuário e seu histórico.
 * @returns Ficha completa do usuário.
 * @throws {AppError} 404 caso o usuário não exista.
 */
router.get(
  '/usuario/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.buscarUsuario(parseInt(req.params.id)));
  })
);

// ─── RANKING DE OFICINAS ────────────────────────────

/**
 * GET /api/admin/ranking
 * Retorna o ranking das oficinas aprovadas em duas listas: por nota média (desempate pelo número de
 * avaliações) e por total de agendamentos, com concluídos e receita estimada (valor_estimado).
 *
 * @param _req Requisição autenticada de administrador.
 * @param res Resposta HTTP com `{ ranking }`.
 * @returns Lista classificada de oficinas e seus indicadores de desempenho.
 */
router.get(
  '/ranking',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json(adminService.carregarRanking());
  })
);

// ─── MODERAÇÃO DE AVALIAÇÕES ────────────────────────

/**
 * GET /api/admin/avaliacoes
 * Lista todas as avaliações submetidas por clientes na plataforma (visíveis e ocultas)
 * para auditoria e moderação de conteúdo pelo administrador.
 *
 * @param _req Requisição autenticada de administrador.
 * @param res Resposta HTTP com `{ avaliacoes }`.
 * @returns Lista completa de avaliações com dados do cliente, oficina, nota e comentário.
 */
router.get(
  '/avaliacoes',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json({ avaliacoes: adminService.listarAvaliacoes() });
  })
);

/**
 * POST /api/admin/avaliacoes/:id/ocultar
 * Oculta uma avaliação imprópria ou ofensiva da exibição pública e recalcula imediatamente
 * a média de notas e o total de avaliações visíveis da oficina afetada.
 *
 * @param req Requisição contendo o `id` da avaliação nos parâmetros de rota.
 * @param res Resposta HTTP confirmando que a avaliação foi ocultada.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 404 caso a avaliação não exista.
 */
router.post(
  '/avaliacoes/:id/ocultar',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.ocultarAvaliacao(parseInt(req.params.id));
    res.json({ message: 'Avaliação ocultada.' });
  })
);

/**
 * POST /api/admin/avaliacoes/:id/restaurar
 * Restaura a visibilidade pública de uma avaliação previamente ocultada e recalcula a média
 * de notas da oficina correspondente.
 *
 * @param req Requisição contendo o `id` da avaliação nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a restauração da avaliação.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 404 caso a avaliação não exista.
 */
router.post(
  '/avaliacoes/:id/restaurar',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.restaurarAvaliacao(parseInt(req.params.id));
    res.json({ message: 'Avaliação restaurada.' });
  })
);

/**
 * PUT /api/admin/usuarios/:id/status
 * Altera o status cadastral de uma conta de cliente ou oficina (`ativo`, `inativo` ou `bloqueado`),
 * impedindo que administradores bloqueiem a si mesmos ou alterem o status de outras contas de administrador.
 * DESVIO CONHECIDO (Quadro 66 do TCC): só "bloqueado" restringe o acesso; "inativo" não.
 *
 * @param req Requisição contendo o `id` do usuário alvo na rota e o novo `status` no corpo JSON.
 * @param res Resposta HTTP confirmando a atualização de status.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para status inválido/auto-alteração, 403 ao tentar alterar outro admin ou 404 se usuário inexistente.
 */
router.put(
  '/usuarios/:id/status',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.alterarStatusUsuario(req.user!.id, parseInt(req.params.id), req.body.status);
    res.json({ message: 'Status atualizado.' });
  })
);

// ─── NOTIFICAÇÕES DO ADMIN ──────────────────────────

/**
 * GET /api/admin/notificacoes
 * Lista as notificações internas destinadas ao administrador autenticado e a contagem de não lidas.
 *
 * @param req Requisição autenticada de administrador.
 * @param res Resposta HTTP com `{ notificacoes, nao_lidas }`.
 * @returns Lista de notificações e total pendente de leitura.
 */
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.listarNotificacoes(req.user!.id));
  })
);

/**
 * POST /api/admin/notificacoes/ler
 * Marca todas as notificações pendentes do administrador autenticado como lidas.
 *
 * @param req Requisição autenticada de administrador.
 * @param res Resposta HTTP de confirmação.
 * @returns Objeto `{ message: 'OK' }`.
 */
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'OK' });
  })
);

// O server.ts importa este router e o liga ao prefixo da URL.
export default router;
