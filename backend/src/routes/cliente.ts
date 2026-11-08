import { Router, Response } from 'express';

import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as agendamentoService from '../services/agendamento.service';
import * as clienteService from '../services/cliente.service';

const router = Router();
router.use(autenticar, exigirTipo('cliente'));

// GET /api/cliente/home
router.get(
  '/home',
  capturarErros((req: AuthRequest, res: Response) => {
    const home = clienteService.carregarHome(parseFloat(req.query.lat as string), parseFloat(req.query.lng as string));
    res.json({ ...home, usuario: req.user });
  })
);

// GET /api/cliente/busca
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

// GET /api/cliente/oficina/:id
router.get(
  '/oficina/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(clienteService.buscarPerfilOficina(parseInt(req.params.id)));
  })
);

// GET /api/cliente/oficina/:id/avaliacoes - todas as avaliações
router.get(
  '/oficina/:id/avaliacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ avaliacoes: clienteService.listarAvaliacoesDaOficina(parseInt(req.params.id)) });
  })
);

// GET /api/cliente/horarios
router.get(
  '/horarios',
  capturarErros((req: AuthRequest, res: Response) => {
    const slots = agendamentoService.listarHorariosLivres(
      parseInt(req.query.oficina_id as string),
      req.query.data as string,
      parseInt(req.query.duracao as string) || 60
    );
    res.json({ slots });
  })
);

// POST /api/cliente/agendar
router.post(
  '/agendar',
  capturarErros((req: AuthRequest, res: Response) => {
    const id = agendamentoService.agendar(req.user!.id, req.body);
    res.status(201).json({ id, message: 'Agendamento solicitado!' });
  })
);

// GET /api/cliente/agendamentos
router.get(
  '/agendamentos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ agendamentos: agendamentoService.listarAgendamentosDoCliente(req.user!.id) });
  })
);

// POST /api/cliente/cancelar/:id
router.post(
  '/cancelar/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.cancelarPeloCliente(req.user!.id, parseInt(req.params.id), req.body.motivo);
    res.json({ message: 'Agendamento cancelado.' });
  })
);

// GET /api/cliente/veiculos
router.get(
  '/veiculos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ veiculos: clienteService.listarVeiculos(req.user!.id) });
  })
);

// POST /api/cliente/veiculos
router.post(
  '/veiculos',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.cadastrarVeiculo(req.user!.id, req.body);
    res.status(201).json({ message: 'Veículo cadastrado!' });
  })
);

// PUT /api/cliente/veiculos/:id
router.put(
  '/veiculos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.atualizarVeiculo(req.user!.id, Number(req.params.id), req.body);
    res.json({ message: 'Veículo atualizado.' });
  })
);

// DELETE /api/cliente/veiculos/:id
router.delete(
  '/veiculos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.removerVeiculo(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Veículo removido.' });
  })
);

// POST /api/cliente/avaliar
router.post(
  '/avaliar',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.avaliarAtendimento(req.user!.id, req.body);
    res.json({ message: 'Avaliação enviada!' });
  })
);

// ─── FAVORITOS ──────────────────────────────────────

// GET /api/cliente/favoritos
router.get(
  '/favoritos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ favoritos: clienteService.listarFavoritos(req.user!.id) });
  })
);

// POST /api/cliente/favoritos/:oficina_id
router.post(
  '/favoritos/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.favoritarOficina(req.user!.id, parseInt(req.params.oficina_id));
    res.json({ message: 'Oficina favoritada!' });
  })
);

// DELETE /api/cliente/favoritos/:oficina_id
router.delete(
  '/favoritos/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.desfavoritarOficina(req.user!.id, parseInt(req.params.oficina_id));
    res.json({ message: 'Removido dos favoritos.' });
  })
);

// GET /api/cliente/favorito/:oficina_id — check if favorited
router.get(
  '/favorito/:oficina_id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ favoritado: clienteService.oficinaEstaFavoritada(req.user!.id, parseInt(req.params.oficina_id)) });
  })
);

// ─── HISTÓRICO DE SERVIÇOS ──────────────────────────

// GET /api/cliente/historico
router.get(
  '/historico',
  capturarErros((req: AuthRequest, res: Response) => {
    const veiculoId = req.query.veiculo_id ? parseInt(req.query.veiculo_id as string) : null;
    res.json({ historico: agendamentoService.listarHistoricoDoCliente(req.user!.id, veiculoId) });
  })
);

// ─── NOTIFICAÇÕES ───────────────────────────────────

// GET /api/cliente/notificacoes
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(clienteService.listarNotificacoes(req.user!.id));
  })
);

// POST /api/cliente/notificacoes/ler — marca todas como lidas
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'Notificações marcadas como lidas.' });
  })
);

// POST /api/cliente/notificacoes/ler/:id — marca uma como lida
router.post(
  '/notificacoes/ler/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    clienteService.marcarComoLida(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'OK' });
  })
);

// ─── COMPROVANTE / RECIBO ───────────────────────────

// GET /api/cliente/comprovante/:agendamento_id
router.get(
  '/comprovante/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ comprovante: agendamentoService.buscarComprovante(req.user!.id, parseInt(req.params.id)) });
  })
);

export default router;
