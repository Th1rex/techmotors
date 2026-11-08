import { Router, Response } from 'express';

import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as adminService from '../services/admin.service';

const router = Router();
router.use(autenticar, exigirTipo('admin'));

// GET /api/admin/metricas/exportar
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

// GET /api/admin/dashboard
router.get(
  '/dashboard',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json(adminService.carregarDashboard());
  })
);

// GET /api/admin/pendentes
router.get(
  '/pendentes',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json({ pendentes: adminService.listarOficinasPendentes() });
  })
);

// GET /api/admin/oficina/:id
router.get(
  '/oficina/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.buscarOficina(parseInt(req.params.id)));
  })
);

// POST /api/admin/aprovar/:id
router.post(
  '/aprovar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.aprovarOficina(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Oficina aprovada!' });
  })
);

// POST /api/admin/rejeitar/:id
router.post(
  '/rejeitar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.rejeitarOficina(parseInt(req.params.id), req.body.motivo);
    res.json({ message: 'Oficina rejeitada.' });
  })
);

// GET /api/admin/usuarios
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

// GET /api/admin/usuario/:id — detalhes completos de um usuário
router.get(
  '/usuario/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.buscarUsuario(parseInt(req.params.id)));
  })
);

// ─── RANKING DE OFICINAS ────────────────────────────

// GET /api/admin/ranking
router.get(
  '/ranking',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json(adminService.carregarRanking());
  })
);

// ─── MODERAÇÃO DE AVALIAÇÕES ────────────────────────

// GET /api/admin/avaliacoes
router.get(
  '/avaliacoes',
  capturarErros((_req: AuthRequest, res: Response) => {
    res.json({ avaliacoes: adminService.listarAvaliacoes() });
  })
);

// POST /api/admin/avaliacoes/:id/ocultar
router.post(
  '/avaliacoes/:id/ocultar',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.ocultarAvaliacao(parseInt(req.params.id));
    res.json({ message: 'Avaliação ocultada.' });
  })
);

// POST /api/admin/avaliacoes/:id/restaurar
router.post(
  '/avaliacoes/:id/restaurar',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.restaurarAvaliacao(parseInt(req.params.id));
    res.json({ message: 'Avaliação restaurada.' });
  })
);

// PUT /api/admin/usuarios/:id/status
router.put(
  '/usuarios/:id/status',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.alterarStatusUsuario(req.user!.id, parseInt(req.params.id), req.body.status);
    res.json({ message: 'Status atualizado.' });
  })
);

// ─── NOTIFICAÇÕES DO ADMIN ──────────────────────────

// GET /api/admin/notificacoes
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(adminService.listarNotificacoes(req.user!.id));
  })
);

// POST /api/admin/notificacoes/ler
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    adminService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'OK' });
  })
);

export default router;
