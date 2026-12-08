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
 * Rotas de /api/oficina: status da aprovação, perfil, agenda, quadro de atendimento, registro do
 * atendimento (texto, fotos e itens), ordem de serviço, disponibilidade, bloqueios, serviços,
 * métricas/CSV e notificações.
 *
 * Todas exigem token de oficina; exceto GET /status, também exigem oficina aprovada (exigirOficinaAprovada
 * responde 403 enquanto o cadastro estiver pendente ou rejeitado). A rota só lê a requisição e chama o
 * service (oficina.service ou agendamento.service).
 */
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
// router.use registra middlewares para TODAS as rotas deste arquivo: primeiro confere o token (autenticar),
// depois o perfil do usuário (exigirTipo).
router.use(autenticar, exigirTipo('oficina'));

/**
 * Instância do Multer configurada para upload de fotos de vistoria e atendimento do veículo na oficina.
 * Armazena os arquivos com UUID v4 criptograficamente aleatório para impedir enumeração de URLs contendo placas,
 * limitando o tamanho a 8 MB e restringindo os formatos a JPG, PNG e WebP.
 */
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

/**
 * GET /api/oficina/status
 * Consulta o status cadastral atual da oficina autenticada (`pendente`, `aprovada` ou `rejeitada`),
 * permitindo que o frontend exiba a tela de aguardo antes da aprovação pelo administrador.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ oficina }`.
 * @returns Dados básicos e status de aprovação da oficina.
 * @throws {AppError} 404 caso o registro da oficina não seja encontrado.
 */
router.get(
  '/status',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ oficina: oficinaService.buscarStatus(req.user!.id) });
  })
);

/**
 * Middleware de barreira que bloqueia todas as rotas operacionais abaixo caso a oficina
 * ainda não tenha sido aprovada por um administrador (retornando HTTP 403).
 */
router.use(
  capturarErros((req: AuthRequest, _res: Response, next: NextFunction) => {
    // Barreira: a rota registrada ANTES deste router.use (GET /status) não passa por aqui; todas as de baixo passam.
    // Se a oficina não estiver aprovada, exigirOficinaAprovada lança AppError 403 e o next() não chega a ser chamado.
    oficinaService.exigirOficinaAprovada(req.user!.id);
    next();
  })
);

/**
 * GET /api/oficina/perfil
 * Retorna os dados comerciais da oficina aprovada (CNPJ, endereço e coordenadas geográficas),
 * com nome do responsável, e-mail e telefone da conta.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ perfil }`.
 * @returns Perfil comercial completo da oficina.
 */
router.get(
  '/perfil',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ perfil: oficinaService.buscarPerfil(req.user!.id) });
  })
);

/**
 * PUT /api/oficina/perfil
 * Atualiza os dados comerciais e de localização da oficina autenticada.
 *
 * @param req Requisição contendo os campos do perfil comercial no corpo JSON.
 * @param res Resposta HTTP confirmando a atualização.
 * @returns Mensagem de confirmação.
 */
router.put(
  '/perfil',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.atualizarPerfil(req.user!.id, req.body);
    res.json({ message: 'Perfil atualizado.' });
  })
);

/**
 * GET /api/oficina/agenda
 * Lista os agendamentos da semana selecionada (segunda a domingo, sem cancelados e recusados)
 * e o total de solicitações pendentes, para montar a agenda semanal.
 *
 * @param req Requisição contendo a data inicial opcional `inicio` (`AAAA-MM-DD`) na query string.
 * @param res Resposta HTTP com `{ inicio, fim, agendamentos, disponibilidade, bloqueios }`.
 * @returns Dados consolidados da semana para renderização da agenda.
 */
router.get(
  '/agenda',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.listarAgendaDaSemana(req.user!.id, req.query.inicio as string | undefined));
  })
);

/**
 * GET /api/oficina/solicitacoes
 * Lista os agendamentos da oficina autenticada em um status (padrão: `solicitado`)
 * (`solicitado`, `confirmado`, `em_andamento`, `concluido`, `cancelado` ou `recusado`).
 *
 * @param req Requisição contendo o filtro opcional `status` na query string.
 * @param res Resposta HTTP com `{ agendamentos }`.
 * @returns Lista de solicitações de agendamento com dados de cliente, veículo e serviço.
 */
router.get(
  '/solicitacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    const agendamentos = agendamentoService.listarSolicitacoes(req.user!.id, req.query.status as string | undefined);
    res.json({ agendamentos });
  })
);

/**
 * GET /api/oficina/quadro
 * Retorna os agendamentos da oficina agrupados nas quatro colunas do quadro Kanban de atendimento
 * (`solicitado`, `confirmado`, `em_andamento` e os últimos `concluido`), com a contagem de fotos e itens
 * de cada atendimento e os totais por status.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com as listas agrupadas por etapa do fluxo.
 * @returns Estrutura de colunas do quadro Kanban da oficina.
 */
router.get(
  '/quadro',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.montarQuadro(req.user!.id));
  })
);

/**
 * POST /api/oficina/solicitacoes/:id/acao
 * Executa uma transição de estado no fluxo de atendimento do agendamento (`confirmar`, `recusar`,
 * `iniciar`, `concluir` ou `cancelar`), validando se a transição é permitida a partir do status atual,
 * liberando o horário em caso de recusa/cancelamento e notificando o cliente.
 *
 * @param req Requisição contendo o `id` do agendamento na rota e `{ acao, motivo }` no corpo JSON.
 * @param res Resposta HTTP com `{ message, status }`.
 * @returns Novo status aplicado ao agendamento.
 * @throws {AppError} 400 se a ação/transição for inválida ou 404 se o agendamento não pertencer à oficina.
 */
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

/**
 * GET /api/oficina/disponibilidade
 * Lista o expediente (início, fim e se o dia está ativo) de cada dia da semana (0 = domingo a 6 = sábado).
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ disponibilidade }`.
 * @returns Grade semanal de horários e vagas por dia.
 */
router.get(
  '/disponibilidade',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ disponibilidade: oficinaService.listarDisponibilidade(req.user!.id) });
  })
);

/**
 * PUT /api/oficina/disponibilidade
 * Substitui de forma transacional a grade semanal de expediente
 * por intervalo da oficina autenticada.
 *
 * @param req Requisição contendo o array `dias` no corpo JSON.
 * @param res Resposta HTTP confirmando a atualização da grade.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 caso a lista de dias não seja informada.
 */
router.put(
  '/disponibilidade',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.salvarDisponibilidade(req.user!.id, req.body.dias);
    res.json({ message: 'Disponibilidade atualizada.' });
  })
);

/**
 * GET /api/oficina/bloqueios
 * Lista os períodos de bloqueio de agenda (feriados, férias ou manutenção) cadastrados pela oficina.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ bloqueios }`.
 * @returns Lista de bloqueios ordenados por data de início.
 */
router.get(
  '/bloqueios',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ bloqueios: oficinaService.listarBloqueios(req.user!.id) });
  })
);

/**
 * POST /api/oficina/bloqueios
 * Registra um novo período de bloqueio de datas na agenda da oficina, impedindo novos agendamentos
 * de clientes no intervalo de `data_inicio` até `data_fim`.
 *
 * @param req Requisição contendo `data_inicio`, `data_fim` e `motivo` no corpo JSON.
 * @param res Resposta HTTP confirmando o bloqueio.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se as datas forem inválidas ou se a data final for anterior à inicial.
 */
router.post(
  '/bloqueios',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.criarBloqueio(req.user!.id, req.body);
    res.json({ message: 'Datas bloqueadas.' });
  })
);

/**
 * DELETE /api/oficina/bloqueios/:id
 * Remove um bloqueio de datas da agenda da oficina autenticada.
 *
 * @param req Requisição contendo o `id` do bloqueio nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a remoção.
 * @returns Mensagem de confirmação.
 */
router.delete(
  '/bloqueios/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.removerBloqueio(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Bloqueio removido.' });
  })
);

/**
 * GET /api/oficina/servicos
 * Lista todos os serviços próprios cadastrados pela oficina autenticada e as categorias sugeridas.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ servicos, categorias }`.
 * @returns Catálogo próprio de serviços e categorias da oficina.
 */
router.get(
  '/servicos',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.listarServicos(req.user!.id));
  })
);

/**
 * POST /api/oficina/servicos
 * Cadastra um novo serviço próprio no catálogo da oficina com nome, categoria, descrição,
 * preço e duração estimada em minutos.
 *
 * @param req Requisição contendo `nome`, `categoria`, `descricao`, `preco` e `duracao_minutos` no corpo JSON.
 * @param res Resposta HTTP 201 confirmando o cadastro do serviço.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para campos inválidos ou 409 caso já exista um serviço com o mesmo nome na oficina.
 */
router.post(
  '/servicos',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.criarServico(req.user!.id, req.body);
    res.status(201).json({ message: 'Serviço adicionado.' });
  })
);

/**
 * PUT /api/oficina/servicos/:id
 * Atualiza nome, categoria, descrição, modalidade de preço, preço e duração de um serviço próprio da oficina.
 *
 * @param req Requisição contendo o `id` do serviço na rota e os dados atualizados no corpo JSON.
 * @param res Resposta HTTP confirmando a atualização.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 para dados inválidos, 404 se o serviço não pertencer à oficina ou 409 para nome duplicado.
 */
router.put(
  '/servicos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.atualizarServico(req.user!.id, Number(req.params.id), req.body);
    res.json({ message: 'Serviço atualizado.' });
  })
);

/**
 * DELETE /api/oficina/servicos/:id
 * Remove um serviço do catálogo da oficina. A oferta sai da vitrine; os agendamentos antigos
 * continuam apontando para o registro do serviço em catalogo_servicos.
 *
 * @param req Requisição contendo o `id` do serviço nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a remoção.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o serviço possuir agendamentos vinculados ou 404 se não pertencer à oficina.
 */
router.delete(
  '/servicos/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.removerServico(req.user!.id, parseInt(req.params.id));
    res.json({ message: 'Serviço removido.' });
  })
);

/**
 * GET /api/oficina/metricas/exportar
 * Exporta o relatório com os indicadores (agendamentos por status, receita e nota) e o histórico de atendimentos
 * da oficina em formato CSV com BOM UTF-8 (`\uFEFF`).
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com anexo `techmotors-metricas-oficina.csv`.
 * @returns Arquivo CSV para download.
 */
router.get(
  '/metricas/exportar',
  capturarErros((req: AuthRequest, res: Response) => {
    const csv = oficinaService.gerarCsvMetricas(req.user!.id);
    res
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      // Content-Disposition "attachment" faz o navegador baixar o arquivo em vez de exibi-lo. O caractere invisível no início
      // do texto (BOM) avisa ao Excel que o arquivo está em UTF-8, para os acentos aparecerem certos.
      .setHeader('Content-Disposition', 'attachment; filename="techmotors-metricas-oficina.csv"')
      .send(`\uFEFF${csv}`);
  })
);

/**
 * GET /api/oficina/metricas
 * Calcula os indicadores da oficina: agendamentos de hoje (fuso de Brasília), pendentes, total do mês,
 * receita total e mensal, nota média e contagem por status.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a receita soma o valor_estimado, e não o total da OS.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com os indicadores calculados.
 * @returns Objeto de métricas do dashboard da oficina.
 */
router.get(
  '/metricas',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.calcularMetricas(req.user!.id));
  })
);

/**
 * GET /api/oficina/historico
 * Lista todos os atendimentos já concluídos pela oficina, incluindo avaliação atribuída pelo cliente.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ historico }`.
 * @returns Histórico de atendimentos concluídos.
 */
router.get(
  '/historico',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ historico: agendamentoService.listarHistoricoDaOficina(req.user!.id) });
  })
);

/**
 * GET /api/oficina/notificacoes
 * Lista as últimas notificações da oficina (novas solicitações e cancelamentos feitos pelos clientes)
 * e a contagem de itens não lidos.
 * DESVIO CONHECIDO (Quadro 66 do TCC): a aprovação ou rejeição do cadastro não gera notificação.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP com `{ notificacoes, nao_lidas }`.
 * @returns Lista de notificações e total não lido.
 */
router.get(
  '/notificacoes',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(oficinaService.listarNotificacoes(req.user!.id));
  })
);

/**
 * POST /api/oficina/notificacoes/ler
 * Marca todas as notificações pendentes da oficina autenticada como lidas.
 *
 * @param req Requisição autenticada da oficina.
 * @param res Resposta HTTP de confirmação.
 * @returns Objeto `{ message: 'OK' }`.
 */
router.post(
  '/notificacoes/ler',
  capturarErros((req: AuthRequest, res: Response) => {
    oficinaService.marcarTodasComoLidas(req.user!.id);
    res.json({ message: 'OK' });
  })
);

/**
 * GET /api/oficina/agendamento/:id
 * Carrega o dossiê completo de atendimento de um agendamento da oficina, incluindo dados do cliente e veículo,
 * diagnóstico técnico, fotos anexadas, itens lançados e totais financeiros calculados.
 *
 * @param req Requisição contendo o `id` do agendamento nos parâmetros de rota.
 * @param res Resposta HTTP com `{ agendamento, registro, fotos, itens, totais, editavel, os_disponivel }`.
 * @returns Detalhes completos do atendimento.
 * @throws {AppError} 404 caso o agendamento não exista ou não pertença à oficina.
 */
router.get(
  '/agendamento/:id',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.buscarAtendimento(req.user!.id, parseInt(req.params.id)));
  })
);

/**
 * PUT /api/oficina/agendamento/:id/registro
 * Salva ou atualiza o diagnóstico técnico do atendimento (`defeito_reclamado` e `descricao_servicos`)
 * enquanto o agendamento estiver no status `em_andamento`.
 *
 * @param req Requisição contendo o `id` do agendamento na rota e os textos técnicos no corpo JSON.
 * @param res Resposta HTTP confirmando a gravação do registro.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o agendamento não estiver em andamento ou se o texto exceder 2000 caracteres.
 */
router.put(
  '/agendamento/:id/registro',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.salvarRegistro(req.user!.id, parseInt(req.params.id), req.body);
    res.json({ message: 'Registro salvo.' });
  })
);

/**
 * POST /api/oficina/agendamento/:id/fotos
 * Anexa uma nova foto de vistoria ou comprovação técnica ao atendimento em andamento (até 20 fotos
 * por atendimento, 8 MB cada), validando previamente a permissão e o limite antes de gravar o arquivo em disco.
 *
 * @param req Requisição multipart contendo o arquivo no campo `foto` e o `id` do agendamento na rota.
 * @param res Resposta HTTP 201 com `{ foto, message }`.
 * @param next Callback para encaminhar falhas de upload ao middleware `tratarErros`.
 * @returns Metadados da foto registrada no atendimento.
 * @throws {AppError} 400 se o limite de 20 fotos for atingido, se o agendamento não estiver em andamento ou se o arquivo for inválido.
 */
router.post(
  '/agendamento/:id/fotos',
  capturarErros((req: AuthRequest, res: Response, next: NextFunction) => {
    const agendamentoId = parseInt(req.params.id);
    // Valida antes de receber o arquivo: um upload recusado nunca chega ao disco.
    agendamentoService.validarNovaFoto(req.user!.id, agendamentoId);

    // single('foto') recebe um único arquivo, enviado no campo "foto" do formulário. O Multer é chamado aqui dentro
    // (e não como middleware da rota) para a validação acima rodar antes de o arquivo ser gravado.
    // A função (err) => {...} roda quando o upload termina, com err preenchido se algo deu errado.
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

/**
 * DELETE /api/oficina/agendamento/:id/fotos/:fotoId
 * Remove uma foto anexada ao atendimento em andamento, excluindo o registro no banco e o arquivo físico em disco.
 *
 * @param req Requisição contendo o `id` do agendamento e o `fotoId` nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a remoção da foto.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o atendimento não estiver em andamento ou 404 se a foto não for encontrada.
 */
router.delete(
  '/agendamento/:id/fotos/:fotoId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.removerFoto(req.user!.id, parseInt(req.params.id), parseInt(req.params.fotoId));
    res.json({ message: 'Foto removida.' });
  })
);

/**
 * POST /api/oficina/agendamento/:id/itens
 * Adiciona um item à Ordem de Serviço do atendimento em andamento (peça instalada, peça retirada,
 * produto ou mão de obra).
 *
 * @param req Requisição contendo o `id` do agendamento na rota e os dados do item no corpo JSON.
 * @param res Resposta HTTP 201 confirmando a inclusão do item.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o atendimento não estiver em andamento ou se os dados do item forem inválidos.
 */
router.post(
  '/agendamento/:id/itens',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.adicionarItem(req.user!.id, parseInt(req.params.id), req.body);
    res.status(201).json({ message: 'Item adicionado.' });
  })
);

/**
 * PUT /api/oficina/agendamento/:id/itens/:itemId
 * Atualiza a descrição, código, quantidade, unidade ou valor unitário de um item da Ordem de Serviço
 * durante o atendimento em andamento.
 *
 * @param req Requisição contendo `id` e `itemId` na rota e os dados atualizados do item no corpo JSON.
 * @param res Resposta HTTP confirmando a alteração do item.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o atendimento não estiver em andamento ou 404 se o item não existir.
 */
router.put(
  '/agendamento/:id/itens/:itemId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.atualizarItem(req.user!.id, parseInt(req.params.id), parseInt(req.params.itemId), req.body);
    res.json({ message: 'Item atualizado.' });
  })
);

/**
 * DELETE /api/oficina/agendamento/:id/itens/:itemId
 * Remove um item lançado na Ordem de Serviço de um atendimento em andamento.
 *
 * @param req Requisição contendo `id` (agendamento) e `itemId` nos parâmetros de rota.
 * @param res Resposta HTTP confirmando a exclusão do item.
 * @returns Mensagem de confirmação.
 * @throws {AppError} 400 se o atendimento não estiver em andamento ou 404 se o item não existir.
 */
router.delete(
  '/agendamento/:id/itens/:itemId',
  capturarErros((req: AuthRequest, res: Response) => {
    agendamentoService.removerItem(req.user!.id, parseInt(req.params.id), parseInt(req.params.itemId));
    res.json({ message: 'Item removido.' });
  })
);

/**
 * GET /api/oficina/agendamento/:id/os
 * Emite os dados consolidados da Ordem de Serviço (OS) para impressão em duas vias com campos de assinatura,
 * liberada exclusivamente após a conclusão do atendimento (`status === 'concluido'`).
 *
 * @param req Requisição contendo o `id` do agendamento nos parâmetros de rota.
 * @param res Resposta HTTP com os dados completos da OS, itens, fotos e totais financeiros.
 * @returns Estrutura completa da Ordem de Serviço para impressão.
 * @throws {AppError} 400 se o atendimento ainda não estiver concluído ou 404 se não pertencer à oficina.
 */
router.get(
  '/agendamento/:id/os',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(agendamentoService.buscarOrdemDeServico(req.user!.id, parseInt(req.params.id)));
  })
);

// O server.ts importa este router e o liga ao prefixo da URL.
export default router;
