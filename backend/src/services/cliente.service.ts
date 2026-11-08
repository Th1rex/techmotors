import db from '../config/database';
import { AppError, comMensagemDeFalha, ehErroDeChaveEstrangeira } from '../errors/AppError';

import { garantirOficinaVisivel } from './agendamento.service';

// Regras do cliente: vitrine e busca de oficinas, perfil público da oficina,
// veículos, avaliações, favoritos e notificações.

export interface FiltrosBusca {
  q?: unknown;
  categoria?: unknown;
  cidade?: unknown;
  lat: number;
  lng: number;
}

export interface DadosVeiculo {
  placa?: unknown;
  marca?: unknown;
  modelo?: unknown;
  ano?: unknown;
  tipo?: unknown;
}

export interface DadosAvaliacao {
  agendamento_id?: number;
  estrelas?: number;
  comentario?: string;
}

function normalizarBusca(value: unknown): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function listarCategoriasAtivas() {
  return db
    .prepare(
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

// Categorias com oficinas ativas e até 6 oficinas: as mais próximas quando há localização,
// senão as mais bem avaliadas.
export function carregarHome(lat: number, lng: number) {
  const categorias = listarCategoriasAtivas();

  let oficinas;
  if (!isNaN(lat) && !isNaN(lng)) {
    // Ordenar por distância usando fórmula de Haversine simplificada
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

// Busca por nome da oficina ou do serviço, categoria e cidade (sem diferenciar acentos).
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
  const params: any[] = [];
  if (!isNaN(lat) && !isNaN(lng)) {
    sql = sql.replace(
      'SELECT DISTINCT o.*, u.nome, u.telefone',
      `SELECT DISTINCT o.*, u.nome, u.telefone, ((o.latitude - ${lat}) * (o.latitude - ${lat}) + (o.longitude - ${lng}) * (o.longitude - ${lng})) AS dist`
    );
    sql += ' ORDER BY dist ASC';
  } else {
    sql += ' ORDER BY o.nota_media DESC';
  }

  const oficinasFiltradas = db
    .prepare(sql)
    .all(...params)
    .filter((oficina: any) => {
      const nomeOficina = normalizarBusca(oficina.nome_fantasia);
      const nomeServico = normalizarBusca(oficina.servico_nome);
      const categoriaServico = normalizarBusca(oficina.servico_categoria);
      const cidadeOficina = normalizarBusca(oficina.cidade);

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
  oficinas.forEach((o: any) => {
    o.servicos_preview = (stmtServicos.all(o.usuario_id) as any[]).map((s: any) => s.nome);
  });

  return { oficinas, categorias: listarCategoriasAtivas() };
}

// ─── PERFIL PÚBLICO DA OFICINA ──────────────────────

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

interface VeiculoValidado {
  placa: string;
  marca: string;
  modelo: string;
  ano: number | null;
  tipo: string;
}

// Placa no padrão antigo (ABC-1234) ou Mercosul (ABC1D23), ano entre 1980 e 2030, carro ou moto.
function validarDadosVeiculo(body: DadosVeiculo): { error: string } | { dados: VeiculoValidado } {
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

  const placaSemSeparadores = placa.replace(/[\s-]/g, '').toUpperCase();
  const placaValida = /^[A-Z]{3}\d{4}$/.test(placaSemSeparadores) || /^[A-Z]{3}\d[A-Z]\d{2}$/.test(placaSemSeparadores);
  if (!placaValida) return { error: 'Placa inválida. Use ABC-1234 ou ABC1D23.' };

  const ano = body.ano === '' || body.ano == null ? null : Number(body.ano);
  if (ano !== null && (!Number.isInteger(ano) || ano < 1980 || ano > 2030)) {
    return { error: 'Ano inválido. Informe um ano entre 1980 e 2030.' };
  }

  const tipo = body.tipo || 'carro';
  if (tipo !== 'carro' && tipo !== 'moto') return { error: 'Tipo de veículo inválido.' };

  const placaNormalizada = /^[A-Z]{3}\d{4}$/.test(placaSemSeparadores)
    ? `${placaSemSeparadores.slice(0, 3)}-${placaSemSeparadores.slice(3)}`
    : placaSemSeparadores;
  return { dados: { placa: placaNormalizada, marca: marca.trim(), modelo: modelo.trim(), ano, tipo } };
}

// Compara a placa sem hífen e espaços, para "ABC-1234" e "ABC1234" contarem como a mesma.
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

export function listarVeiculos(clienteId: number) {
  return db.prepare('SELECT * FROM veiculos WHERE cliente_id=?').all(clienteId);
}

export function cadastrarVeiculo(clienteId: number, dados: DadosVeiculo): void {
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
    if (atualizacao.changes === 0) throw new AppError(404, 'Veículo não encontrado.');
  });
}

// Veículo com agendamento não cancelado não pode ser excluído; os agendamentos
// cancelados (e suas avaliações) são removidos junto com o veículo.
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

    db.prepare('DELETE FROM avaliacoes WHERE agendamento_id IN (SELECT id FROM agendamentos WHERE veiculo_id=?)').run(
      veiculoId
    );
    db.prepare('DELETE FROM agendamentos WHERE veiculo_id=?').run(veiculoId);
    db.prepare('DELETE FROM veiculos WHERE id=? AND cliente_id=?').run(veiculoId, clienteId);
  });
}

// ─── AVALIAÇÕES ─────────────────────────────────────

// Nota média e total consideram só as avaliações visíveis (não ocultadas pelo admin).
export function recalcularNotaOficina(oficinaId: number): void {
  db.prepare(
    `UPDATE oficinas SET
        nota_media=(SELECT AVG(qtd_estrelas) FROM avaliacoes WHERE oficina_id=? AND ocultada=0),
        total_avaliacoes=(SELECT COUNT(*) FROM avaliacoes WHERE oficina_id=? AND ocultada=0)
        WHERE usuario_id=?`
  ).run(oficinaId, oficinaId, oficinaId);
}

// O cliente avalia (1 a 5 estrelas) um atendimento concluído dele, uma única vez:
// a repetição esbarra na UNIQUE de avaliacoes.agendamento_id (409 no tratarErros).
export function avaliarAtendimento(clienteId: number, dados: DadosAvaliacao): void {
  const { agendamento_id, estrelas, comentario } = dados;
  if (!agendamento_id || !estrelas || estrelas < 1 || estrelas > 5) {
    throw new AppError(400, 'Avaliação inválida.');
  }
  const ag = db
    .prepare(`SELECT * FROM agendamentos WHERE id=? AND cliente_id=? AND status='concluido'`)
    .get(agendamento_id, clienteId) as any;
  if (!ag) throw new AppError(400, 'Agendamento não disponível para avaliação.');

  const transaction = db.transaction(() => {
    db.prepare(
      'INSERT INTO avaliacoes (agendamento_id, cliente_id, oficina_id, qtd_estrelas, comentario) VALUES (?, ?, ?, ?, ?)'
    ).run(agendamento_id, clienteId, ag.oficina_id, estrelas, comentario || '');
    recalcularNotaOficina(ag.oficina_id);
  });
  transaction();
}

// ─── FAVORITOS ──────────────────────────────────────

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

export function favoritarOficina(clienteId: number, oficinaId: number): void {
  garantirOficinaVisivel(oficinaId);
  db.prepare('INSERT OR IGNORE INTO favoritos (cliente_id, oficina_id) VALUES (?, ?)').run(clienteId, oficinaId);
}

export function desfavoritarOficina(clienteId: number, oficinaId: number): void {
  db.prepare('DELETE FROM favoritos WHERE cliente_id=? AND oficina_id=?').run(clienteId, oficinaId);
}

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

export function listarNotificacoes(clienteId: number) {
  const notificacoes = db
    .prepare('SELECT * FROM notificacoes WHERE usuario_id=? ORDER BY criado_em DESC LIMIT 50')
    .all(clienteId);
  const naoLidas = db
    .prepare('SELECT COUNT(*) as total FROM notificacoes WHERE usuario_id=? AND lida=0')
    .get(clienteId) as any;
  return { notificacoes, nao_lidas: naoLidas.total };
}

export function marcarTodasComoLidas(clienteId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE usuario_id=?').run(clienteId);
}

export function marcarComoLida(clienteId: number, notificacaoId: number): void {
  db.prepare('UPDATE notificacoes SET lida=1 WHERE id=? AND usuario_id=?').run(notificacaoId, clienteId);
}
