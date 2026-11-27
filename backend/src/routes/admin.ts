import { Router, Response } from 'express';

import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as adminService from '../services/admin.service';

const router = Router();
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
      .setHeader('Content-Disposition', 'attachment; filename="techmotors-metricas-admin.csv"')
      .send(`\uFEFF${csv}`);
  })
);

/**
 * GET /api/admin/dashboard
 * Carrega os indicadores globais do painel administrativo: totais de usuários, oficinas por status,
 * agendamentos por situação/mês, avaliações, serviços cadastrados e últimos agendamentos.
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
 * Consulta os dados cadastrais completos, serviços, disponibilidade e estatísticas de uma oficina específica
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
 * Aprova o cadastro de uma oficina mecânica, ativando seu usuário na plataforma,
 * criando a grade padrão de disponibilidade semanal e enviando notificação de boas-vindas.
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
 * Rejeita o cadastro de uma oficina pendente, atualizando seu status para `rejeitado`,
 * bloqueando o acesso da conta e registrando uma notificação com o motivo informado.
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
 * (quando cliente) ou perfil comercial, serviços e métricas de atendimento (quando oficina).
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
 * Retorna o ranking comparativo das oficinas aprovadas ordenadas por nota média de avaliação,
 * volume de atendimentos concluídos e receita estimada.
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
 * Altera o status cadastral de uma conta de cliente ou oficina (`ativo`, `bloqueado` ou `pendente`),
 * impedindo que administradores bloqueiem a si mesmos ou alterem o status de outras contas de administrador.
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

export default router;
