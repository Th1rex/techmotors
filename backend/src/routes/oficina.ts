import crypto from 'crypto';
import path from 'path';

import { Router, Response, NextFunction } from 'express';
import multer from 'multer';

import { AppError } from '../errors/AppError';
import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as agendamentoService from '../services/agendamento.service';
import * as oficinaService from '../services/oficina.service';

const router = Router();
router.use(autenticar, exigirTipo('oficina'));

const uploadFotoAtendimento = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, agendamentoService.PASTA_FOTOS_ATENDIMENTO),
    // Nome aleatório: as fotos mostram a placa do veículo e a URL não pode ser adivinhável.
    filename: (_req, file, cb) => cb(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: 8 * 1024 * 1024 }, // 8MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    if (allowed.includes(path.extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new Error('Formato inválido. Use JPG, PNG ou WebP.'));
  },
});

// GET /api/oficina/status
router.get(
  '/status',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ oficina: oficinaService.buscarStatus(req.user!.id) });
  })
);

// As rotas abaixo exigem oficina aprovada pelo administrador.
router.use(
  capturarErros((req: AuthRequest, _res: Response, next: NextFunction) => {
    oficinaService.exigirOficinaAprovada(req.user!.id);
    next();
  })
);

// GET /api/oficina/perfil
router.get(
  '/perfil',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ perfil: oficinaService.buscarPerfil(req.user!.id) });
  })
);

// PUT /api/oficina/perfil
router.put(
  '/perfil',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.atualizarPerfil(req.user!.id, req.body);
    res.json({ message: 'Perfil atualizado.' });
  })
);

// GET /api/oficina/agenda
router.get(
  '/agenda',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.listarAgendaDaSemana(req.user!.id, req.query.inicio as string | undefined));
  })
);

// GET /api/oficina/solicitacoes
router.get(
  '/solicitacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    const agendamentos = agendamentoService.listarSolicitacoes(req.user!.id, req.query.status as string | undefined);
    res.json({ agendamentos });
  })
);

// GET /api/oficina/quadro — agendamentos agrupados nas colunas do fluxo de atendimento
router.get(
  '/quadro',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.montarQuadro(req.user!.id));
  })
);

// POST /api/oficina/solicitacoes/:id/acao — avança o agendamento no fluxo de atendimento
router.post(
  '/solicitacoes/:id/acao',
  capturarErros((req: AuthRequest, res: Response) => {
    const status = agendamentoService.executarAcaoAtendimento(
      req.user!.id,
      parseInt(req.params.id),
      req.body.acao,
      req.body.motivo
    );
    res.json({ message: 'Status atualizado.', status });
  })
);

// GET /api/oficina/disponibilidade
router.get(
  '/disponibilidade',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ disponibilidade: oficinaService.listarDisponibilidade(req.user!.id) });
  })
);

// PUT /api/oficina/disponibilidade
router.put(
  '/disponibilidade',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.salvarDisponibilidade(req.user!.id, req.body.dias);
    res.json({ message: 'Disponibilidade atualizada.' });
  })
);

// GET /api/oficina/bloqueios
router.get(
  '/bloqueios',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ bloqueios: oficinaService.listarBloqueios(req.user!.id) });
  })
);

// POST /api/oficina/bloqueios
router.post(
  '/bloqueios',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.criarBloqueio(req.user!.id, req.body);
    res.json({ message: 'Datas bloqueadas.' });
  })
);

// DELETE /api/oficina/bloqueios/:id
router.delete(
  '/bloqueios/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.removerBloqueio(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Bloqueio removido.' });
  })
);

// GET /api/oficina/servicos
router.get(
  '/servicos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.listarServicos(req.user!.id));
  })
);

// POST /api/oficina/servicos
router.post(
  '/servicos',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.criarServico(req.user!.id, req.body);
    res.status(201).json({ message: 'Serviço adicionado.' });
  })
);

// PUT /api/oficina/servicos/:id
router.put(
  '/servicos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.atualizarServico(req.user!.id, Number(req.params.id), req.body);
    res.json({ message: 'Serviço atualizado.' });
  })
);

// DELETE /api/oficina/servicos/:id
router.delete(
  '/servicos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.removerServico(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Serviço removido.' });
  })
);

// GET /api/oficina/metricas/exportar
router.get(
  '/metricas/exportar',
  capturarErros((req: AuthRequest, res: Response) => {
    const csv = oficinaService.gerarCsvMetricas(req.user!.id);
    res
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="techmotors-metricas-oficina.csv"')
      .send(`\uFEFF${csv}`);
  })
);

// GET /api/oficina/metricas
router.get(
  '/metricas',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.calcularMetricas(req.user!.id));
  })
);

// GET /api/oficina/historico — atendimentos concluídos
router.get(
  '/historico',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ historico: agendamentoService.listarHistoricoDaOficina(req.user!.id) });
  })
);

// GET /api/oficina/notificacoes
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.listarNotificacoes(req.user!.id));
  })
);

// POST /api/oficina/notificacoes/ler
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'OK' });
  })
);

// GET /api/oficina/agendamento/:id — detalhes de um agendamento e registro do atendimento
router.get(
  '/agendamento/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.buscarAtendimento(req.user!.id, parseInt(req.params.id)));
  })
);

// PUT /api/oficina/agendamento/:id/registro — defeito reclamado e descrição dos serviços
router.put(
  '/agendamento/:id/registro',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.salvarRegistro(req.user!.id, parseInt(req.params.id), req.body);
    res.json({ message: 'Registro salvo.' });
  })
);

// POST /api/oficina/agendamento/:id/fotos — upload (multipart, campo "foto")
router.post(
  '/agendamento/:id/fotos',
  capturarErros((req: AuthRequest, res: Response, next: NextFunction) => {
    const agendamentoId = parseInt(req.params.id);
    // Valida antes de receber o arquivo: um upload recusado nunca chega ao disco.
    agendamentoService.validarNovaFoto(req.user!.id, agendamentoId);

    uploadFotoAtendimento.single('foto')(req, res, (err) => {
      try {
        if (err) {
          const tamanhoExcedido = err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE';
          throw new AppError(
            400,
            tamanhoExcedido ? 'A foto deve ter no máximo 8 MB.' : err.message || 'Erro no upload'
          );
        }
        if (!req.file) throw new AppError(400, 'Nenhuma imagem enviada');
        const foto = agendamentoService.registrarFoto(req.user!.id, agendamentoId, req.file.filename);
        res.status(201).json({ foto, message: 'Foto adicionada.' });
      } catch (e) {
        next(e);
      }
    });
  })
);

// DELETE /api/oficina/agendamento/:id/fotos/:fotoId
router.delete(
  '/agendamento/:id/fotos/:fotoId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.removerFoto(req.user!.id, parseInt(req.params.id), parseInt(req.params.fotoId));
    res.json({ message: 'Foto removida.' });
  })
);

// POST /api/oficina/agendamento/:id/itens — peça instalada/retirada, produto ou mão de obra
router.post(
  '/agendamento/:id/itens',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.adicionarItem(req.user!.id, parseInt(req.params.id), req.body);
    res.status(201).json({ message: 'Item adicionado.' });
  })
);

// PUT /api/oficina/agendamento/:id/itens/:itemId
router.put(
  '/agendamento/:id/itens/:itemId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.atualizarItem(req.user!.id, parseInt(req.params.id), parseInt(req.params.itemId), req.body);
    res.json({ message: 'Item atualizado.' });
  })
);

// DELETE /api/oficina/agendamento/:id/itens/:itemId
router.delete(
  '/agendamento/:id/itens/:itemId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.removerItem(req.user!.id, parseInt(req.params.id), parseInt(req.params.itemId));
    res.json({ message: 'Item removido.' });
  })
);

// GET /api/oficina/agendamento/:id/os — dados da ordem de serviço (liberada após a conclusão)
router.get(
  '/agendamento/:id/os',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.buscarOrdemDeServico(req.user!.id, parseInt(req.params.id)));
  })
);

export default router;
