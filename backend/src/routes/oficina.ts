import crypto from 'crypto';
import path from 'path';

import { Router, Response, NextFunction } from 'express';
import multer from 'multer';

import db from '../config/database';
import { AppError } from '../errors/AppError';
import { autenticar, exigirTipo, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as agendamentoService from '../services/agendamento.service';
import { gerarCsv, CsvValue } from '../utils/csv';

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
router.get('/status', (req: AuthRequest, res: Response) => {
  try {
    const oficina = db.prepare('SELECT * FROM oficinas WHERE usuario_id=?').get(req.user!.id);
    res.json({ oficina: oficina || null });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

router.use((req: AuthRequest, res: Response, next) => {
  try {
    const oficina = db
      .prepare('SELECT status_aprovacao, motivo_rejeicao FROM oficinas WHERE usuario_id=?')
      .get(req.user!.id) as { status_aprovacao: string; motivo_rejeicao: string | null } | undefined;

    if (!oficina || oficina.status_aprovacao !== 'aprovada') {
      res.status(403).json({
        error: 'Sua oficina precisa ser aprovada pelo administrador para acessar este recurso.',
        status_aprovacao: oficina?.status_aprovacao || 'pendente',
        motivo_rejeicao: oficina?.motivo_rejeicao || null,
      });
      return;
    }

    next();
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/oficina/perfil
router.get('/perfil', (req: AuthRequest, res: Response) => {
  try {
    const perfil = db
      .prepare(
        `SELECT o.*, u.nome, u.email, u.telefone FROM oficinas o
       JOIN usuarios u ON u.id=o.usuario_id WHERE o.usuario_id=?`
      )
      .get(req.user!.id);
    res.json({ perfil });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/oficina/perfil
router.put('/perfil', (req: AuthRequest, res: Response) => {
  try {
    const { nome, telefone, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep } = req.body;
    db.prepare('UPDATE usuarios SET nome=?, telefone=? WHERE id=?').run(nome, telefone, req.user!.id);
    db.prepare(
      'UPDATE oficinas SET nome_fantasia=?, razao_social=?, logradouro=?, numero=?, bairro=?, cidade=?, uf=?, cep=? WHERE usuario_id=?'
    ).run(nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep, req.user!.id);
    res.json({ message: 'Perfil atualizado.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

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
router.get('/disponibilidade', (req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM disponibilidade WHERE oficina_id=?').all(req.user!.id);
    res.json({ disponibilidade: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/oficina/disponibilidade
router.put('/disponibilidade', (req: AuthRequest, res: Response) => {
  try {
    const { dias } = req.body;
    const transaction = db.transaction(() => {
      db.prepare('DELETE FROM disponibilidade WHERE oficina_id=?').run(req.user!.id);
      for (const d of dias) {
        if (d.ativo && d.hora_inicio && d.hora_fim) {
          db.prepare(
            'INSERT INTO disponibilidade (oficina_id, dia_semana, hora_inicio, hora_fim, ativo) VALUES (?, ?, ?, ?, 1)'
          ).run(req.user!.id, d.dia_semana, d.hora_inicio, d.hora_fim);
        }
      }
    });
    transaction();
    res.json({ message: 'Disponibilidade atualizada.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/oficina/bloqueios
router.get('/bloqueios', (req: AuthRequest, res: Response) => {
  try {
    const rows = db.prepare('SELECT * FROM bloqueios WHERE oficina_id=? ORDER BY data_inicio DESC').all(req.user!.id);
    res.json({ bloqueios: rows });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/oficina/bloqueios
router.post('/bloqueios', (req: AuthRequest, res: Response) => {
  try {
    const { data_inicio, data_fim, motivo } = req.body;
    db.prepare('INSERT INTO bloqueios (oficina_id, data_inicio, data_fim, motivo) VALUES (?, ?, ?, ?)').run(
      req.user!.id,
      data_inicio,
      data_fim,
      motivo || ''
    );
    res.json({ message: 'Datas bloqueadas.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/oficina/bloqueios/:id
router.delete('/bloqueios/:id', (req: AuthRequest, res: Response) => {
  try {
    db.prepare('DELETE FROM bloqueios WHERE id=? AND oficina_id=?').run(parseInt(req.params.id), req.user!.id);
    res.json({ message: 'Bloqueio removido.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/oficina/servicos
router.get('/servicos', (req: AuthRequest, res: Response) => {
  try {
    const meus = db
      .prepare(
        `SELECT os.*, cs.nome AS servico_nome, cs.categoria, cs.descricao
         FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         WHERE os.oficina_id=?
         ORDER BY cs.categoria, cs.nome`
      )
      .all(req.user!.id);
    const categorias = db
      .prepare(
        `SELECT DISTINCT cs.categoria FROM oficina_servicos os
         JOIN catalogo_servicos cs ON cs.id=os.servico_id
         WHERE os.oficina_id=? AND cs.categoria IS NOT NULL
         ORDER BY cs.categoria`
      )
      .all(req.user!.id);
    res.json({ meus_servicos: meus, categorias });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/oficina/servicos
router.post('/servicos', (req: AuthRequest, res: Response) => {
  try {
    const { nome, categoria, descricao, preco_modalidade, preco, duracao } = req.body;
    const validationError = validarServicoOficina({ nome, categoria, preco_modalidade, preco, duracao });
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const transaction = db.transaction(() => {
      const service = db
        .prepare('INSERT INTO catalogo_servicos (nome, categoria, descricao) VALUES (?, ?, ?)')
        .run(nome.trim(), categoria.trim(), typeof descricao === 'string' ? descricao.trim() : '');
      db.prepare(
        'INSERT INTO oficina_servicos (oficina_id, servico_id, preco_modalidade, preco, duracao_minutos) VALUES (?, ?, ?, ?, ?)'
      ).run(
        req.user!.id,
        service.lastInsertRowid,
        preco_modalidade,
        preco_modalidade === 'orcamento' ? null : Number(preco),
        Number(duracao)
      );
    });
    transaction();
    res.status(201).json({ message: 'Serviço adicionado.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/oficina/servicos/:id
router.put('/servicos/:id', (req: AuthRequest, res: Response) => {
  try {
    const { nome, categoria, descricao, preco_modalidade, preco, duracao } = req.body;
    const validationError = validarServicoOficina({ nome, categoria, preco_modalidade, preco, duracao });
    if (validationError) {
      res.status(400).json({ error: validationError });
      return;
    }

    const id = Number(req.params.id);
    const offering = db
      .prepare('SELECT servico_id FROM oficina_servicos WHERE id=? AND oficina_id=?')
      .get(id, req.user!.id) as { servico_id: number } | undefined;
    if (!offering) {
      res.status(404).json({ error: 'Serviço não encontrado.' });
      return;
    }

    const transaction = db.transaction(() => {
      db.prepare('UPDATE catalogo_servicos SET nome=?, categoria=?, descricao=? WHERE id=?').run(
        nome.trim(),
        categoria.trim(),
        typeof descricao === 'string' ? descricao.trim() : '',
        offering.servico_id
      );
      db.prepare(
        'UPDATE oficina_servicos SET preco_modalidade=?, preco=?, duracao_minutos=? WHERE id=? AND oficina_id=?'
      ).run(
        preco_modalidade,
        preco_modalidade === 'orcamento' ? null : Number(preco),
        Number(duracao),
        id,
        req.user!.id
      );
    });
    transaction();
    res.json({ message: 'Serviço atualizado.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// DELETE /api/oficina/servicos/:id
router.delete('/servicos/:id', (req: AuthRequest, res: Response) => {
  try {
    const result = db
      .prepare('DELETE FROM oficina_servicos WHERE id=? AND oficina_id=?')
      .run(parseInt(req.params.id), req.user!.id);
    if (!result.changes) {
      res.status(404).json({ error: 'Serviço não encontrado.' });
      return;
    }
    res.json({ message: 'Serviço removido.' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

function validarServicoOficina(servico: {
  nome?: unknown;
  categoria?: unknown;
  preco_modalidade?: unknown;
  preco?: unknown;
  duracao?: unknown;
}): string | null {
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

// GET /api/oficina/metricas/exportar
router.get('/metricas/exportar', (req: AuthRequest, res: Response) => {
  try {
    const oficinaId = req.user!.id;
    const totals = db
      .prepare(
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
      .get(new Date().toISOString().substring(0, 7), new Date().toISOString().substring(0, 7), oficinaId) as Record<
      string,
      number | null
    >;
    const workshop = db
      .prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?')
      .get(oficinaId) as { nota_media: number; total_avaliacoes: number };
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

    const csv = gerarCsv(
      ['Indicador / Data', 'Valor / Cliente', 'Telefone / Comentário', 'Serviço', 'Placa', 'Veículo', 'Valor (R$)'],
      rows
    );
    res
      .status(200)
      .setHeader('Content-Type', 'text/csv; charset=utf-8')
      .setHeader('Content-Disposition', 'attachment; filename="techmotors-metricas-oficina.csv"')
      .send(`\uFEFF${csv}`);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/oficina/metricas
router.get('/metricas', (req: AuthRequest, res: Response) => {
  try {
    const porStatus = db
      .prepare('SELECT status, COUNT(*) as c FROM agendamentos WHERE oficina_id=? GROUP BY status')
      .all(req.user!.id) as any[];
    const receita = (
      db
        .prepare(
          `SELECT COALESCE(SUM(valor_estimado),0) as total FROM agendamentos WHERE oficina_id=? AND status='concluido'`
        )
        .get(req.user!.id) as any
    ).total;
    const oficina = db
      .prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?')
      .get(req.user!.id) as any;
    const mesAtual = new Date().toISOString().substring(0, 7); // YYYY-MM
    const mes = (
      db
        .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND substr(data_hora,1,7)=?`)
        .get(req.user!.id, mesAtual) as any
    ).c;
    const receitaMes = (
      db
        .prepare(
          `SELECT COALESCE(SUM(valor_estimado),0) as total FROM agendamentos WHERE oficina_id=? AND status='concluido' AND substr(data_hora,1,7)=?`
        )
        .get(req.user!.id, mesAtual) as any
    ).total;

    // Agendamentos de hoje
    const hoje = new Date().toISOString().split('T')[0];
    const agendamentosHoje = db
      .prepare(
        `SELECT a.*, u.nome AS cliente_nome, cs.nome AS servico, v.placa
       FROM agendamentos a JOIN usuarios u ON u.id=a.cliente_id JOIN catalogo_servicos cs ON cs.id=a.servico_id JOIN veiculos v ON v.id=a.veiculo_id
       WHERE a.oficina_id=? AND DATE(a.data_hora)=? AND a.status IN ('confirmado','solicitado','em_andamento')
       ORDER BY a.data_hora ASC`
      )
      .all(req.user!.id, hoje);

    // Pendentes
    const pendentes = (
      db
        .prepare(`SELECT COUNT(*) as c FROM agendamentos WHERE oficina_id=? AND status='solicitado'`)
        .get(req.user!.id) as any
    ).c;

    const statusMap: any = {};
    for (const r of porStatus) statusMap[r.status] = r.c;

    res.json({
      por_status: statusMap,
      receita,
      receita_mes: receitaMes,
      nota_media: oficina?.nota_media || 0,
      total_avaliacoes: oficina?.total_avaliacoes || 0,
      mes_total: mes,
      agendamentos_hoje: agendamentosHoje,
      pendentes,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/oficina/historico — atendimentos concluídos
router.get(
  '/historico',
  capturarErros((req: AuthRequest, res: Response) => {
    res.json({ historico: agendamentoService.listarHistoricoDaOficina(req.user!.id) });
  })
);

// GET /api/oficina/notificacoes
router.get('/notificacoes', (req: AuthRequest, res: Response) => {
  try {
    const notificacoes = db
      .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
      .all(req.user!.id);
    const nao_lidas = (
      db.prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0').get(req.user!.id) as any
    ).total;
    res.json({ notificacoes, nao_lidas });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/oficina/notificacoes/ler
router.post('/notificacoes/ler', (req: AuthRequest, res: Response) => {
  try {
    db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(req.user!.id);
    res.json({ message: 'OK' });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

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
