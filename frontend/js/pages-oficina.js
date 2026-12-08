/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * Telas do perfil oficina: aguardando aprovação, agenda da semana, quadro de solicitações (kanban) com o
 * registro do atendimento (fotos, relato, peças e mão de obra), Ordem de Serviço para impressão,
 * disponibilidade, bloqueios, serviços, perfil, métricas e notificações.
 * Como as telas são desenhadas (o mesmo padrão em todas as funções render...):
 * 1. render...(el) recebe o elemento #app-content (a área central da página);
 * 2. mostra "Carregando..." e busca os dados com await api('/rota') (função de api.js);
 * 3. monta o HTML com template strings (texto entre crases, com ${valor} dentro). lista.map(...) transforma
 *    cada item em um trecho de HTML e .join('') junta todos num texto só;
 * 4. el.innerHTML = html troca o conteúdo da tela;
 * 5. addEventListener liga os formulários e botões às funções que reagem ao clique ou ao envio.
 * Todo texto que veio do banco passa por escapeHtml() antes de entrar no HTML (proteção contra XSS).
 */

/**
 * Telas do perfil Oficina: aguardo da aprovação, agenda da semana, quadro de solicitações com o modal
 * de registro do atendimento (fotos, relato e itens), ordem de serviço para impressão, disponibilidade,
 * bloqueios, serviços próprios, painel de métricas (com CSV) e notificações.
 */
// Oficina Pages

/**
 * Renderiza a tela de bloqueio para oficinas recém-cadastradas ou rejeitadas,
 * permitindo verificar o status de aprovação junto ao administrador e redirecionando automaticamente para a agenda quando aprovada.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta ao endpoint `/oficina/status` falhe.
 */
async function renderOficinaAguardando(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/status');
  const o = data.oficina;
  if (o && o.status_aprovacao === 'aprovada') {
    navegarPara('oficina-agenda');
    return;
  }
  const rejeitada = o && o.status_aprovacao === 'rejeitada';

  el.innerHTML = `
    <div class="row justify-content-center"><div class="col-md-6"><div class="card p-4 text-center">
      <i class="bi ${rejeitada ? 'bi-x-circle text-danger' : 'bi-hourglass-split'}" style="font-size:4rem;${rejeitada ? '' : 'color:var(--tm-accent)'}"></i>
      <h3 class="mt-3">${rejeitada ? 'Cadastro não aprovado' : 'Aguardando aprovação'}</h3>
      <p class="text-muted">${rejeitada ? 'O administrador não aprovou o cadastro da oficina. Entre em contato com o suporte para saber como prosseguir.' : 'Seu cadastro está em análise pelo administrador. Os recursos da oficina serão liberados após a aprovação.'}</p>
      ${rejeitada && o.motivo_rejeicao ? `<div class="alert alert-danger text-start"><strong>Motivo:</strong><br>${escapeHtml(o.motivo_rejeicao)}</div>` : ''}
      <div class="text-start mt-4">
        <strong>Dados enviados:</strong>
        <ul>
          <li>Nome fantasia: ${escapeHtml(o?.nome_fantasia || '')}</li>
          <li>CNPJ: ${escapeHtml(o?.cnpj || '')}</li>
        </ul>
      </div>
      <button id="btn-verificar-aprovacao" class="btn btn-outline-primary mt-3"><i class="bi bi-arrow-clockwise"></i> Verificar aprovação</button>
    </div></div></div>`;
  document.getElementById('btn-verificar-aprovacao').addEventListener('click', async () => {
    try {
      await renderOficinaAguardando(el);
    } catch (err) {
      showToast(err.error || 'Não foi possível verificar a aprovação.', 'error');
    }
  });
}

/**
 * Renderiza a grade de agenda semanal da oficina (08h às 18h, segunda a domingo),
 * com navegação entre semanas, alerta de solicitações pendentes e abertura do modal de atendimento ao clicar em um slot ocupado.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {URLSearchParams} [params] - Parâmetros de rota contendo `inicio` (data base `YYYY-MM-DD` da semana).
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta à API `/oficina/agenda` falhe.
 */
async function renderOficinaAgenda(el, params) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const inicio = params ? params.get('inicio') : null;
  const url = inicio ? `/oficina/agenda?inicio=${inicio}` : '/oficina/agenda';
  const data = await api(url);

  const diasNome = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
  const dias = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(data.inicio + 'T12:00:00');
    d.setDate(d.getDate() + i);
    dias.push(d.toISOString().split('T')[0]);
  }

  // Indexa agendamentos por data (YYYY-MM-DD) e hora cheia (HH) para montagem O(1) da matriz semanal
  // Build grid
  const grid = {};
  data.agendamentos.forEach(a => {
    const dt = new Date(a.data_hora);
    const day = dt.toISOString().split('T')[0];
    const hour = String(dt.getHours()).padStart(2, '0');
    if (!grid[day]) grid[day] = {};
    grid[day][hour] = a;
  });

  let thead = '<th>Horário</th>' + dias.map(d => {
    const dt = new Date(d + 'T12:00:00');
    return `<th>${diasNome[dt.getDay()]}<br><small>${dt.toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit'})}</small></th>`;
  }).join('');

  let tbody = '';
  for (let h = 8; h < 19; h++) {
    const hStr = String(h).padStart(2, '0');
    tbody += `<tr><td><strong>${hStr}:00</strong></td>`;
    dias.forEach(d => {
      const a = grid[d] && grid[d][hStr];
      tbody += '<td>';
      if (a) {
        tbody += `<div class="agenda-slot agenda-${a.status}" style="cursor:pointer" 
          onclick="abrirAtendimento(${a.id})"
          title="${escapeHtml(a.cliente_nome)} - ${escapeHtml(a.servico)}">
          <strong>${escapeHtml(a.servico)}</strong><br><small>${escapeHtml(a.cliente_nome)} (${escapeHtml(a.placa)})</small></div>`;
      }
      tbody += '</td>';
    });
    tbody += '</tr>';
  }

  const prevWeek = new Date(data.inicio + 'T12:00:00');
  prevWeek.setDate(prevWeek.getDate() - 7);
  const nextWeek = new Date(data.inicio + 'T12:00:00');
  nextWeek.setDate(nextWeek.getDate() + 7);

  const inicioFmt = new Date(data.inicio + 'T12:00:00').toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit'});
  const fimFmt = new Date(data.fim + 'T12:00:00').toLocaleDateString('pt-BR', {day:'2-digit', month:'2-digit'});

  el.innerHTML = `
    <div class="d-flex justify-content-between align-items-center mb-3 flex-wrap">
      <h3 class="mb-0"><i class="bi bi-calendar-week text-tm-primary"></i> Agenda da Semana</h3>
      <div>
        <a class="btn btn-sm btn-outline-secondary" href="#oficina-agenda?inicio=${prevWeek.toISOString().split('T')[0]}"><i class="bi bi-chevron-left"></i></a>
        <span class="mx-2">${inicioFmt} — ${fimFmt}</span>
        <a class="btn btn-sm btn-outline-secondary" href="#oficina-agenda?inicio=${nextWeek.toISOString().split('T')[0]}"><i class="bi bi-chevron-right"></i></a>
        <a class="btn btn-sm btn-tm-primary ms-2" href="#oficina-agenda">Hoje</a>
      </div>
    </div>
    ${data.pendentes > 0 ? `<div class="alert alert-warning d-flex justify-content-between align-items-center">
      <span><i class="bi bi-bell-fill"></i> Você tem <strong>${data.pendentes}</strong> solicitação(ões) pendente(s)</span>
      <a href="#oficina-solicitacoes" class="btn btn-sm btn-tm-accent">Ver solicitações</a>
    </div>` : ''}
    <div class="card p-3">
      <div class="agenda-wrapper">
        <table class="agenda-tabela"><thead><tr>${thead}</tr></thead><tbody>${tbody}</tbody></table>
      </div>
      <div class="mt-3 small">
        <span class="badge agenda-solicitado">Solicitado</span>
        <span class="badge agenda-confirmado">Confirmado</span>
        <span class="badge agenda-em_andamento">Em andamento</span>
        <span class="badge agenda-concluido">Concluído</span>
      </div>
    </div>`;
}

// ─── FLUXO DE ATENDIMENTO ───────────────────────────
// Quadro de solicitações (kanban) e registro do serviço feito pela oficina:
// fotos, relato, peças, produtos e mão de obra. O cliente acompanha só o status.

// const define valores fixos usados por várias funções. Cada objeto descreve uma coluna do quadro:
// o status que ela mostra, o título, o ícone (Bootstrap Icons) e o texto para quando estiver vazia.
const COLUNAS_QUADRO = [
  { status: 'solicitado', titulo: 'Demanda', descricao: 'Novas solicitações', icone: 'bi-inbox', vazio: 'Nenhuma solicitação nova.' },
  { status: 'confirmado', titulo: 'Confirmados', descricao: 'Aguardando o veículo', icone: 'bi-calendar-check', vazio: 'Nenhum veículo aguardado.' },
  { status: 'em_andamento', titulo: 'Em andamento', descricao: 'Veículo em serviço', icone: 'bi-wrench-adjustable', vazio: 'Nenhum veículo em serviço.' },
  { status: 'concluido', titulo: 'Concluídos', descricao: 'OS pronta para impressão', icone: 'bi-check2-circle', vazio: 'Nenhum serviço concluído.' }
];

const TIPOS_ITEM_ATENDIMENTO = {
  peca_instalada: { nome: 'Peça instalada', grupo: 'Peças instaladas', icone: 'bi-box-arrow-in-down' },
  produto: { nome: 'Produto utilizado', grupo: 'Produtos utilizados', icone: 'bi-droplet' },
  mao_de_obra: { nome: 'Mão de obra', grupo: 'Mão de obra', icone: 'bi-person-gear' },
  peca_retirada: { nome: 'Peça retirada', grupo: 'Peças retiradas', icone: 'bi-box-arrow-up' }
};
const UNIDADES_ITEM_ATENDIMENTO = ['un', 'L', 'ml', 'kg', 'g', 'm', 'par', 'jogo', 'kit', 'h'];
const SUGESTOES_ITEM_ATENDIMENTO = [
  'Óleo do motor', 'Filtro de óleo', 'Filtro de ar', 'Filtro de combustível', 'Filtro de cabine',
  'Pastilha de freio', 'Disco de freio', 'Fluido de freio', 'Vela de ignição', 'Correia dentada',
  'Aditivo de radiador', 'Palheta do limpador', 'Lâmpada', 'Bateria', 'Pneu', 'Mão de obra mecânica'
];

const ACOES_ATENDIMENTO = {
  confirmar: { pergunta: 'Aceitar esta solicitação? O cliente será avisado.', sucesso: 'Solicitação aceita.' },
  recusar: { sucesso: 'Solicitação recusada.' },
  iniciar: {
    pergunta: 'Iniciar o atendimento? Faça isso quando o veículo chegar: a OS é aberta e o cliente é avisado.',
    sucesso: 'Atendimento iniciado. Registre as fotos e o relato do cliente.'
  },
  concluir: {
    pergunta: 'Concluir o serviço? Depois disso o registro não pode mais ser alterado e a OS fica liberada para impressão.',
    sucesso: 'Serviço concluído. A OS já pode ser impressa.'
  },
  cancelar: { sucesso: 'Agendamento cancelado.' }
};

let atendimentoAberto = null;      // resposta de /oficina/agendamento/:id exibida no modal
let atendimentoAlterado = false;   // fotos/itens mudaram: recarrega a tela ao fechar o modal
let registroTextoAlterado = false; // relato digitado e ainda não salvo

/**
 * Formata o número sequencial da Ordem de Serviço com 5 dígitos preenchidos com zeros à esquerda.
 *
 * @param {number|string} numero - Número sequencial da OS.
 * @returns {string} Código da OS formatado (ex.: `"00042"`).
 */
function fmtNumeroOS(numero) {
  return String(numero).padStart(5, '0');
}

/**
 * Formata valores monetários da Ordem de Serviço em Real Brasileiro (`R$`) ou traço caso ausente.
 *
 * @param {number|string|null|undefined} valor - Valor monetário a ser formatado.
 * @returns {string} Valor formatado em BRL ou `"—"`.
 */
function fmtValorOS(valor) {
  if (valor === null || valor === undefined) return '—';
  return Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/**
 * Formata a quantidade de um item lançado na Ordem de Serviço com até 2 casas decimais no padrão brasileiro.
 *
 * @param {number|string} qtd - Quantidade numérica do item.
 * @returns {string} Quantidade formatada.
 */
function fmtQuantidade(qtd) {
  return Number(qtd).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
}

/**
 * Renderiza o quadro Kanban operacional da oficina (`Demanda`, `Confirmados`, `Em andamento`, `Concluídos`),
 * além da gaveta opcional de solicitações arquivadas (`recusado` e `cancelado`).
 *
 * @param {HTMLElement} el - Elemento container principal onde o quadro será renderizado.
 * @param {URLSearchParams} [params] - Parâmetros da URL (ex.: `status=recusado` ou `status=cancelado` para exibir arquivo).
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta a `/oficina/quadro` ou `/oficina/solicitacoes` falhe.
 */
async function renderOficinaSolicitacoes(el, params) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const arquivo = ['recusado', 'cancelado'].includes(params && params.get('status')) ? params.get('status') : null;
  const [data, arquivados] = await Promise.all([
    api('/oficina/quadro'),
    arquivo ? api(`/oficina/solicitacoes?status=${arquivo}`) : null
  ]);

  const colunasHtml = COLUNAS_QUADRO.map(coluna => {
    const lista = data.colunas[coluna.status];
    const total = data.totais[coluna.status] || 0;
    const cards = lista.length ? lista.map(cardQuadroAtendimento).join('') : `<div class="kanban-vazio">${coluna.vazio}</div>`;
    const mais = total > lista.length
      ? `<a href="#oficina-metricas" class="kanban-mais">Mostrando os ${lista.length} mais recentes · ver histórico</a>`
      : '';
    return `
      <section class="kanban-coluna" data-status="${coluna.status}" aria-labelledby="kanban-${coluna.status}">
        <header class="kanban-coluna-header">
          <div>
            <h2 class="kanban-coluna-titulo" id="kanban-${coluna.status}"><i class="bi ${coluna.icone}"></i> ${coluna.titulo}</h2>
            <div class="kanban-coluna-descricao">${coluna.descricao}</div>
          </div>
          <span class="kanban-contador" title="${total} agendamento(s)">${total}</span>
        </header>
        <div class="kanban-lista">${cards}${mais}</div>
      </section>`;
  }).join('');

  const botaoArquivo = (status, rotulo) => {
    const ativo = arquivo === status;
    return `<a class="btn btn-sm ${ativo ? 'btn-secondary' : 'btn-outline-secondary'}" href="#oficina-solicitacoes${ativo ? '' : '?status=' + status}"${ativo ? ' aria-current="true"' : ''}>${rotulo} (${data.totais[status] || 0})</a>`;
  };
  const arquivoHtml = !arquivados ? '' : arquivados.agendamentos.length
    ? `<div class="kanban-arquivo-lista">${arquivados.agendamentos.map(cardQuadroAtendimento).join('')}</div>`
    : '<p class="small text-muted mt-3 mb-0">Nenhum agendamento nesta categoria.</p>';

  el.innerHTML = `
    <div id="tela-atendimentos">
      <h3 class="mb-1"><i class="bi bi-kanban text-tm-primary"></i> Solicitações</h3>
      <p class="text-muted small mb-3">Acompanhe cada agendamento da demanda à ordem de serviço.</p>
      <div class="kanban">${colunasHtml}</div>
      <div class="kanban-arquivo">
        <div class="d-flex align-items-center flex-wrap gap-2">
          <span class="small fw-semibold text-muted">Encerrados sem atendimento:</span>
          ${botaoArquivo('recusado', 'Recusadas')}
          ${botaoArquivo('cancelado', 'Canceladas')}
        </div>
        ${arquivoHtml}
      </div>
    </div>`;

  document.getElementById('tela-atendimentos').addEventListener('click', (event) => {
    const botaoAcao = event.target.closest('[data-acao-atendimento]');
    if (botaoAcao) {
      executarAcaoAtendimento(Number(botaoAcao.dataset.id), botaoAcao.dataset.acaoAtendimento);
      return;
    }
    const botaoAbrir = event.target.closest('[data-abrir-atendimento]');
    if (botaoAbrir) abrirAtendimento(Number(botaoAbrir.dataset.abrirAtendimento));
  });
}

/**
 * Constrói o card HTML de um agendamento para exibição nas colunas do quadro Kanban,
 * incluindo contadores de registro (OS, fotos e itens) e botões de transição de status conforme a etapa atual.
 *
 * @param {Object} a - Objeto do agendamento retornado pelo endpoint `/oficina/quadro`.
 * @returns {string} Marcação HTML do card Kanban.
 */
function cardQuadroAtendimento(a) {
  const botao = (acao, classe, icone, rotulo) =>
    `<button type="button" class="btn btn-sm ${classe}" data-acao-atendimento="${acao}" data-id="${a.id}"><i class="bi ${icone}"></i> ${rotulo}</button>`;
  const botaoRegistro = `<button type="button" class="btn btn-sm btn-outline-primary" data-abrir-atendimento="${a.id}"><i class="bi bi-clipboard2-check"></i> Registro</button>`;
  // Mapeia as transições permitidas no Kanban para cada status do agendamento
  const acoes = {
    solicitado: botao('confirmar', 'btn-success', 'bi-check-lg', 'Aceitar') + botao('recusar', 'btn-outline-danger', 'bi-x-lg', 'Recusar'),
    confirmado: botao('iniciar', 'btn-tm-primary', 'bi-play-fill', 'Iniciar atendimento') + botao('cancelar', 'btn-outline-danger', 'bi-x-circle', 'Cancelar'),
    em_andamento: botaoRegistro + botao('concluir', 'btn-success', 'bi-check2-circle', 'Concluir'),
    concluido: botaoRegistro + (a.numero_os ? `<a class="btn btn-sm btn-outline-secondary" href="#oficina-os?id=${a.id}"><i class="bi bi-printer"></i> Imprimir OS</a>` : '')
  }[a.status] || '';
  const registro = ['em_andamento', 'concluido'].includes(a.status) ? `
      <div class="kanban-card-registro">
        ${a.numero_os ? `<span><i class="bi bi-file-earmark-text"></i> OS ${fmtNumeroOS(a.numero_os)}</span>` : ''}
        <span title="Fotos registradas"><i class="bi bi-camera"></i> ${a.total_fotos}</span>
        <span title="Peças, produtos e mão de obra"><i class="bi bi-box-seam"></i> ${a.total_itens}</span>
      </div>` : '';
  // Defeito reclamado (relato registrado pela oficina) | Serviço solicitado (escolhido pelo cliente); vazio vira "—"
  const relato = (rotulo, valor) => `
          <span class="kanban-card-relato-item">
            <span class="kanban-card-rotulo">${rotulo}</span>
            <span class="kanban-card-valor">${valor ? escapeHtml(valor) : '—'}</span>
          </span>`;
  return `
    <article class="kanban-card" data-status="${a.status}">
      <button type="button" class="kanban-card-abrir" data-abrir-atendimento="${a.id}">
        <span class="kanban-card-data"><i class="bi bi-calendar3"></i> ${fmtData(a.data_hora)}</span>
        <span class="kanban-card-relato">${relato('Defeito reclamado', a.defeito_reclamado)}${relato('Serviço solicitado', a.servico)}
        </span>
      </button>
      <div class="kanban-card-info"><i class="bi bi-person"></i> ${escapeHtml(a.cliente_nome)}${a.cliente_tel ? ` · ${escapeHtml(a.cliente_tel)}` : ''}</div>
      <div class="kanban-card-info"><i class="bi bi-car-front"></i> ${escapeHtml(a.marca)} ${escapeHtml(a.modelo)} ${a.ano || ''} <span class="placa-badge placa-badge-sm">${escapeHtml(a.placa)}</span></div>
      <div class="kanban-card-info text-muted"><i class="bi bi-clock"></i> ~${a.duracao_minutos} min · ${fmtMoney(a.valor_estimado)}</div>
      ${a.motivo_cancelamento && ['cancelado', 'recusado'].includes(a.status) ? `<div class="kanban-card-info text-muted"><i class="bi bi-chat-left-text"></i> ${escapeHtml(a.motivo_cancelamento)}</div>` : ''}
      ${registro}
      ${acoes ? `<div class="kanban-card-acoes">${acoes}</div>` : ''}
    </article>`;
}

/**
 * Executa uma transição de estado no ciclo de vida do atendimento (`confirmar`, `recusar`, `iniciar`, `concluir`, `cancelar`),
 * salvando automaticamente alterações pendentes no relato técnico antes de concluir a OS e sincronizando o modal/quadro.
 *
 * @param {number} id - Identificador do agendamento.
 * @param {'confirmar'|'recusar'|'iniciar'|'concluir'|'cancelar'} acao - Ação de transição de status a ser executada.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente com toast caso `POST /oficina/solicitacoes/:id/acao` falhe.
 */
async function executarAcaoAtendimento(id, acao) {
  let motivo = '';
  // prompt abre uma caixa para digitar o motivo; se o usuário cancelar, ele devolve null e nada acontece.
  // As outras ações só pedem confirmação, com a pergunta definida em ACOES_ATENDIMENTO.
  if (acao === 'recusar' || acao === 'cancelar') {
    motivo = prompt(acao === 'recusar' ? 'Motivo da recusa:' : 'Motivo do cancelamento (opcional):');
    if (motivo === null) return;
  } else if (!confirm(ACOES_ATENDIMENTO[acao].pergunta)) {
    return;
  }

  const modalEl = document.getElementById('modal-atendimento');
  const noModal = !!(modalEl && modalEl.classList.contains('show') && atendimentoAberto && atendimentoAberto.agendamento.id === id);
  try {
    // Se o mecânico editou o relato técnico no modal e clicou direto em Concluir, persiste o texto antes de fechar a OS
    if (acao === 'concluir' && noModal && registroTextoAlterado && !(await salvarRegistroAtendimento())) return;
    await api(`/oficina/solicitacoes/${id}/acao`, { method: 'POST', body: { acao, motivo } });
    showToast(ACOES_ATENDIMENTO[acao].sucesso, 'success');
  } catch (err) {
    showToast(err.error || 'Erro ao atualizar o agendamento.', 'error');
    return;
  }

  await recarregarTelaOficina();
  // Ao iniciar, o registro abre em seguida: o primeiro passo é fotografar o veículo.
  if (acao === 'iniciar' || (acao === 'concluir' && noModal)) {
    await abrirAtendimento(id);
  } else if (noModal) {
    registroTextoAlterado = false;
    bootstrap.Modal.getInstance(modalEl).hide();
  }
}

// Recarrega a página atual (quadro ou agenda) mantendo a posição de rolagem.
/**
 * Recarrega a visão ativa da oficina (quadro Kanban ou agenda semanal) preservando as posições de rolagem vertical e horizontal.
 *
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente caso a atualização da página falhe.
 */
async function recarregarTelaOficina() {
  const { page, params } = getHashParams();
  const el = document.getElementById('app-content');
  const rolagem = window.scrollY;
  const rolagemQuadro = document.querySelector('.kanban')?.scrollLeft || 0;
  try {
    if (page === 'oficina-solicitacoes') await renderOficinaSolicitacoes(el, params);
    else if (page === 'oficina-agenda') await renderOficinaAgenda(el, params);
  } catch (err) {
    showToast(err.error || 'Não foi possível atualizar a tela.', 'error');
  }
  atendimentoAlterado = false;
  window.scrollTo(0, rolagem);
  const quadro = document.querySelector('.kanban');
  if (quadro) quadro.scrollLeft = rolagemQuadro;
}

/**
 * Garante que a estrutura DOM do modal de registro de atendimento exista no `<body>` e registra todos os delegadores de eventos
 * para fotos, relato técnico, itens da OS e proteção contra perda de alterações não salvas.
 *
 * @returns {HTMLElement} Elemento DOM do modal `#modal-atendimento`.
 */
function garantirModalAtendimento() {
  // Modal é a janela que abre por cima da página (componente do Bootstrap). Ele é criado só na primeira vez;
  // nas próximas, o mesmo elemento é reaproveitado.
  let modalEl = document.getElementById('modal-atendimento');
  if (modalEl) return modalEl;

  // O modal fica no <body> para sobreviver às recargas do quadro e da agenda.
  document.body.insertAdjacentHTML('beforeend', `
    <div class="modal fade atd-modal" id="modal-atendimento" tabindex="-1" aria-labelledby="modal-atendimento-titulo" aria-hidden="true">
      <div class="modal-dialog modal-lg modal-dialog-scrollable modal-fullscreen-sm-down">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title fw-bold" id="modal-atendimento-titulo"></h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Fechar"></button>
          </div>
          <div class="modal-body" id="modal-atendimento-body"></div>
          <div class="modal-footer" id="modal-atendimento-footer"></div>
          <input type="file" id="atd-input-camera" class="d-none" accept="image/*" capture="environment">
          <input type="file" id="atd-input-galeria" class="d-none" accept="image/*" multiple>
        </div>
      </div>
    </div>`);
  modalEl = document.getElementById('modal-atendimento');

  modalEl.addEventListener('click', (event) => {
    const botao = event.target.closest('button');
    if (!botao || !atendimentoAberto) return;
    const id = atendimentoAberto.agendamento.id;
    if (botao.dataset.acaoAtendimento) executarAcaoAtendimento(id, botao.dataset.acaoAtendimento);
    else if (botao.dataset.selecionarFoto) document.getElementById(`atd-input-${botao.dataset.selecionarFoto}`).click();
    else if (botao.dataset.excluirFoto) excluirFotoAtendimento(Number(botao.dataset.excluirFoto));
    else if (botao.dataset.editarItem) editarItemAtendimento(Number(botao.dataset.editarItem));
    else if (botao.dataset.excluirItem) excluirItemAtendimento(Number(botao.dataset.excluirItem));
    else if (botao.id === 'btn-cancelar-item') limparFormItemAtendimento();
    else if (botao.id === 'btn-imprimir-os-modal') {
      bootstrap.Modal.getInstance(modalEl).hide();
      navegarPara('oficina-os', { id });
    }
  });
  modalEl.addEventListener('change', (event) => {
    if (event.target.matches('#atd-input-camera, #atd-input-galeria')) {
      const arquivos = [...event.target.files];
      event.target.value = '';
      if (arquivos.length) enviarFotosAtendimento(arquivos);
    } else if (event.target.id === 'item-tipo') {
      atualizarCampoValorItem();
    }
  });
  modalEl.addEventListener('input', (event) => {
    if (event.target.closest('#form-registro-atendimento')) registroTextoAlterado = true;
  });
  modalEl.addEventListener('submit', (event) => {
    event.preventDefault();
    if (event.target.id === 'form-registro-atendimento') salvarRegistroAtendimento();
    else if (event.target.id === 'form-item-atendimento') salvarItemAtendimento();
  });
  modalEl.addEventListener('hide.bs.modal', (event) => {
    if (registroTextoAlterado && !confirm('O relato tem alterações não salvas. Fechar mesmo assim?')) event.preventDefault();
  });
  modalEl.addEventListener('hidden.bs.modal', () => {
    atendimentoAberto = null;
    registroTextoAlterado = false;
    if (atendimentoAlterado) recarregarTelaOficina();
  });
  window.addEventListener('hashchange', () => bootstrap.Modal.getInstance(modalEl)?.hide());
  return modalEl;
}

/**
 * Abre o modal de atendimento e carrega da API todos os dados do agendamento, fotos de vistoria,
 * relato técnico e itens lançados na Ordem de Serviço.
 *
 * @param {number} id - Identificador do agendamento a ser inspecionado ou editado.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente exibindo mensagem de erro no corpo do modal caso `/oficina/agendamento/:id` falhe.
 */
async function abrirAtendimento(id) {
  const modalEl = garantirModalAtendimento();
  const body = document.getElementById('modal-atendimento-body');
  if (!modalEl.classList.contains('show')) {
    document.getElementById('modal-atendimento-titulo').innerHTML = '<i class="bi bi-clipboard2-check"></i> Atendimento';
    body.innerHTML = '<div class="loading">Carregando...</div>';
    document.getElementById('modal-atendimento-footer').innerHTML = '';
    // bootstrap é o objeto global criado pelo bootstrap.bundle.min.js (carregado no index.html); .show() abre o modal.
    bootstrap.Modal.getOrCreateInstance(modalEl).show();
  }
  try {
    atendimentoAberto = await api(`/oficina/agendamento/${id}`);
    registroTextoAlterado = false;
    renderModalAtendimento();
  } catch (err) {
    body.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.error || 'Erro ao carregar o atendimento.')}</div>`;
  }
}

/**
 * Renderiza o conteúdo completo do modal de atendimento com base no estado `atendimentoAberto`,
 * habilitando edição de fotos, relato e itens apenas quando o status é `em_andamento`.
 *
 * @returns {void}
 */
function renderModalAtendimento() {
  const { agendamento: a, fotos, itens, totais } = atendimentoAberto;
  const editavel = a.status === 'em_andamento';
  const temRegistro = ['em_andamento', 'concluido'].includes(a.status) || fotos.length || itens.length;
  const dicas = {
    solicitado: 'Aceite a solicitação para colocá-la na fila de atendimento.',
    confirmado: 'Quando o veículo chegar, clique em <strong>Iniciar atendimento</strong> para abrir a OS e registrar fotos, relato, peças, produtos e mão de obra.'
  };

  document.getElementById('modal-atendimento-titulo').innerHTML = a.numero_os
    ? `<i class="bi bi-file-earmark-text"></i> OS ${fmtNumeroOS(a.numero_os)}`
    : `<i class="bi bi-calendar-event"></i> Agendamento #${String(a.id).padStart(5, '0')}`;

  document.getElementById('modal-atendimento-body').innerHTML = `
    ${htmlResumoAtendimento(a)}
    ${temRegistro ? `
      <section class="atd-secao" id="atd-fotos">${htmlFotosAtendimento(fotos, editavel)}</section>
      <section class="atd-secao">${htmlTextosAtendimento(a, editavel)}</section>
      <section class="atd-secao">
        <h6 class="atd-secao-titulo"><i class="bi bi-box-seam"></i> Peças, produtos e mão de obra</h6>
        ${editavel ? htmlFormItemAtendimento() : ''}
        <div id="atd-itens">${htmlListaItensAtendimento(itens, totais, editavel)}</div>
      </section>` : ''}
    ${!temRegistro && dicas[a.status] ? `<div class="alert alert-light border small mt-3 mb-0"><i class="bi bi-info-circle text-tm-primary"></i> ${dicas[a.status]}</div>` : ''}`;

  document.getElementById('modal-atendimento-footer').innerHTML = htmlAcoesModalAtendimento(a);
  if (editavel) atualizarCampoValorItem();
}

/**
 * Gera o bloco HTML de resumo cadastral do atendimento (cliente, veículo, serviço agendado e carimbos de data/hora).
 *
 * @param {Object} a - Dados do agendamento.
 * @returns {string} Marcação HTML do cabeçalho de resumo do modal.
 */
function htmlResumoAtendimento(a) {
  return `
    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
      <span class="small text-muted">Agendamento #${String(a.id).padStart(5, '0')}${a.numero_os ? ` · OS ${fmtNumeroOS(a.numero_os)}` : ''}</span>
      ${badgeStatus(a.status)}
    </div>
    <div class="row g-2">
      <div class="col-md-6"><div class="atd-info">
        <div class="atd-info-rotulo"><i class="bi bi-person"></i> Cliente</div>
        <div class="fw-semibold">${escapeHtml(a.cliente_nome)}</div>
        ${a.cliente_telefone ? `<div class="small text-muted"><i class="bi bi-telephone"></i> ${escapeHtml(a.cliente_telefone)}</div>` : ''}
        <div class="small text-muted text-break"><i class="bi bi-envelope"></i> ${escapeHtml(a.cliente_email)}</div>
      </div></div>
      <div class="col-md-6"><div class="atd-info">
        <div class="atd-info-rotulo"><i class="bi bi-car-front"></i> Veículo</div>
        <div class="fw-semibold">${escapeHtml(a.marca)} ${escapeHtml(a.modelo)} ${a.ano || ''}</div>
        <span class="placa-badge mt-1">${escapeHtml(a.placa)}</span>
      </div></div>
      <div class="col-md-6"><div class="atd-info">
        <div class="atd-info-rotulo"><i class="bi bi-tools"></i> Serviço agendado</div>
        <div class="fw-semibold">${escapeHtml(a.servico)}</div>
        <div class="small text-muted">${escapeHtml(a.categoria)} · ~${a.duracao_minutos} min · ${fmtMoney(a.valor_estimado)}</div>
      </div></div>
      <div class="col-md-6"><div class="atd-info">
        <div class="atd-info-rotulo"><i class="bi bi-calendar3"></i> Datas</div>
        <div class="small"><span class="text-muted">Agendado para</span> ${fmtData(a.data_hora)}</div>
        ${a.iniciado_em ? `<div class="small"><span class="text-muted">Início do atendimento</span> ${fmtData(a.iniciado_em)}</div>` : ''}
        ${a.concluido_em ? `<div class="small"><span class="text-muted">Conclusão</span> ${fmtData(a.concluido_em)}</div>` : ''}
      </div></div>
    </div>
    ${a.motivo_cancelamento && ['cancelado', 'recusado'].includes(a.status) ? `<div class="alert alert-light border small mt-3 mb-0"><strong>Motivo:</strong> ${escapeHtml(a.motivo_cancelamento)}</div>` : ''}`;
}

/**
 * Gera o bloco HTML da galeria de fotos do veículo no modal de atendimento, incluindo botões de captura via câmera ou galeria.
 *
 * @param {Array<Object>} fotos - Lista de fotos associadas ao agendamento.
 * @param {boolean} editavel - Indica se o atendimento está em andamento e permite enviar/excluir fotos.
 * @returns {string} Marcação HTML da seção de fotos.
 */
function htmlFotosAtendimento(fotos, editavel) {
  const botoes = editavel ? `
    <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
      <button type="button" class="btn btn-sm btn-tm-primary" data-selecionar-foto="camera"><i class="bi bi-camera"></i> Tirar foto</button>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-selecionar-foto="galeria"><i class="bi bi-images"></i> Galeria</button>
      <span class="small text-muted" id="atd-fotos-status" role="status"></span>
    </div>` : '';
  const grade = fotos.length
    ? `<div class="atd-fotos-grade">${fotos.map(f => `
        <figure class="atd-foto">
          <a href="${escapeAttr(f.url)}" target="_blank" rel="noopener" title="Abrir em tamanho real">
            <img src="${escapeAttr(f.url)}" alt="Foto do veículo registrada em ${fmtData(f.criado_em)}" loading="lazy">
          </a>
          ${editavel ? `<button type="button" class="atd-foto-excluir" data-excluir-foto="${f.id}" aria-label="Excluir foto"><i class="bi bi-trash3"></i></button>` : ''}
        </figure>`).join('')}</div>`
    : `<p class="small text-muted mb-0">${editavel ? 'Fotografe o veículo na chegada (lataria, painel, quilometragem) e as peças substituídas.' : 'Nenhuma foto registrada.'}</p>`;
  return `
    <h6 class="atd-secao-titulo"><i class="bi bi-camera"></i> Fotos do veículo <span class="text-muted fw-normal">(${fotos.length})</span></h6>
    ${botoes}${grade}`;
}

/**
 * Gera a seção HTML de relato técnico do atendimento (defeito reclamado pelo cliente e defeito constatado/serviços executados),
 * alternando entre modo somente leitura e formulário editável.
 *
 * @param {Object} a - Dados do agendamento contendo `defeito_reclamado` e `descricao_servicos`.
 * @param {boolean} editavel - Indica se os campos de texto devem ser renderizados como formulário editável.
 * @returns {string} Marcação HTML da seção de relato.
 */
function htmlTextosAtendimento(a, editavel) {
  const titulo = '<h6 class="atd-secao-titulo"><i class="bi bi-card-text"></i> Relato e serviços</h6>';
  if (!editavel) {
    const bloco = (rotulo, texto) => `
      <div class="mb-2">
        <div class="atd-info-rotulo">${rotulo}</div>
        <div class="atd-texto">${texto ? escapeHtml(texto) : '<span class="text-muted">Não informado.</span>'}</div>
      </div>`;
    return titulo + bloco('Defeito reclamado', a.defeito_reclamado) + bloco('Defeito constatado / descrição dos serviços', a.descricao_servicos);
  }
  return `${titulo}
    <form id="form-registro-atendimento">
      <div class="mb-2">
        <label class="form-label" for="atd-defeito">Defeito reclamado (o que o cliente relatou ou pediu)</label>
        <textarea id="atd-defeito" class="form-control" rows="2" maxlength="2000" placeholder="Ex.: Troca de óleo; luz do airbag acesa no painel">${escapeHtml(a.defeito_reclamado || '')}</textarea>
      </div>
      <div class="mb-2">
        <label class="form-label" for="atd-descricao">Defeito constatado / descrição dos serviços</label>
        <textarea id="atd-descricao" class="form-control" rows="4" maxlength="2000" placeholder="O que foi encontrado e os serviços que serão ou foram realizados.">${escapeHtml(a.descricao_servicos || '')}</textarea>
      </div>
      <div class="d-flex justify-content-between align-items-center flex-wrap gap-2">
        <span class="small text-muted">Esses textos saem na ordem de serviço.</span>
        <button class="btn btn-sm btn-tm-primary"><i class="bi bi-check-lg"></i> Salvar relato</button>
      </div>
    </form>`;
}

/**
 * Gera o formulário HTML para lançamento ou edição de peças instaladas, produtos utilizados, mão de obra e peças retiradas na OS.
 *
 * @returns {string} Marcação HTML do formulário de itens do atendimento.
 */
function htmlFormItemAtendimento() {
  const tipos = Object.entries(TIPOS_ITEM_ATENDIMENTO).map(([valor, t]) => `<option value="${valor}">${t.nome}</option>`).join('');
  const unidades = UNIDADES_ITEM_ATENDIMENTO.map(u => `<option value="${u}">${u}</option>`).join('');
  return `
    <form id="form-item-atendimento" class="atd-item-form row g-2">
      <input type="hidden" id="item-id">
      <div class="col-sm-5">
        <label class="form-label" for="item-tipo">Tipo</label>
        <select id="item-tipo" class="form-select form-select-sm">${tipos}</select>
      </div>
      <div class="col-sm-7">
        <label class="form-label" for="item-descricao">Descrição *</label>
        <input id="item-descricao" class="form-control form-control-sm" maxlength="120" list="item-sugestoes" placeholder="Ex.: Filtro de óleo" required>
        <datalist id="item-sugestoes">${SUGESTOES_ITEM_ATENDIMENTO.map(s => `<option value="${s}">`).join('')}</datalist>
      </div>
      <div class="col-6 col-sm-3">
        <label class="form-label" for="item-codigo">Código</label>
        <input id="item-codigo" class="form-control form-control-sm" maxlength="40" placeholder="Opcional">
      </div>
      <div class="col-6 col-sm-2">
        <label class="form-label" for="item-quantidade">Qtd. *</label>
        <input type="number" id="item-quantidade" class="form-control form-control-sm" min="0.01" max="9999" step="0.01" value="1" required>
      </div>
      <div class="col-6 col-sm-2">
        <label class="form-label" for="item-unidade">Unid.</label>
        <select id="item-unidade" class="form-select form-select-sm">${unidades}</select>
      </div>
      <div class="col-6 col-sm-3">
        <label class="form-label" for="item-valor">Valor unit. (R$)</label>
        <input type="number" id="item-valor" class="form-control form-control-sm" min="0" max="1000000" step="0.01" placeholder="0,00">
      </div>
      <div class="col-sm-2 d-flex align-items-end">
        <button class="btn btn-sm btn-tm-primary w-100" id="btn-salvar-item"><i class="bi bi-plus-lg"></i> Adicionar</button>
      </div>
      <div class="col-12 d-none" id="item-edicao-aviso">
        <span class="small text-muted">Editando um item já lançado.</span>
        <button type="button" class="btn btn-sm btn-link p-0 ms-1 align-baseline" id="btn-cancelar-item">Cancelar edição</button>
      </div>
    </form>`;
}

/**
 * Gera a listagem agrupada de itens lançados no atendimento e o quadro totalizador financeiro da Ordem de Serviço.
 *
 * @param {Array<Object>} itens - Lista de itens registrados no atendimento.
 * @param {{pecas_produtos: number, mao_de_obra: number, geral: number}} totais - Subtotais e total geral calculados para a OS.
 * @param {boolean} editavel - Indica se os botões de editar e remover item devem ser exibidos.
 * @returns {string} Marcação HTML da lista agrupada de itens e totais da OS.
 */
function htmlListaItensAtendimento(itens, totais, editavel) {
  if (!itens.length) return '<p class="small text-muted mb-0">Nenhuma peça, produto ou mão de obra lançada.</p>';
  const grupos = Object.entries(TIPOS_ITEM_ATENDIMENTO).map(([tipo, info]) => {
    const doTipo = itens.filter(i => i.tipo === tipo);
    if (!doTipo.length) return '';
    return `
      <div class="atd-itens-grupo">
        <div class="atd-itens-grupo-titulo"><i class="bi ${info.icone}"></i> ${info.grupo}</div>
        <ul class="list-unstyled mb-0">${doTipo.map(i => `
          <li class="atd-item">
            <span class="atd-item-qtd">${fmtQuantidade(i.quantidade)} ${escapeHtml(i.unidade)}</span>
            <span class="atd-item-desc">${escapeHtml(i.descricao)}${i.codigo ? ` <span class="text-muted small">· cód. ${escapeHtml(i.codigo)}</span>` : ''}</span>
            <span class="atd-item-valor">${tipo === 'peca_retirada' ? '' : fmtValorOS(i.valor_total)}</span>
            ${editavel ? `<span class="atd-item-acoes">
              <button type="button" class="btn btn-sm btn-link p-1" data-editar-item="${i.id}" aria-label="Editar ${escapeAttr(i.descricao)}"><i class="bi bi-pencil"></i></button>
              <button type="button" class="btn btn-sm btn-link text-danger p-1" data-excluir-item="${i.id}" aria-label="Excluir ${escapeAttr(i.descricao)}"><i class="bi bi-trash3"></i></button>
            </span>` : ''}
          </li>`).join('')}
        </ul>
      </div>`;
  }).join('');
  return `${grupos}
    <dl class="atd-itens-totais">
      <div><dt>Peças e produtos</dt><dd>${fmtValorOS(totais.pecas_produtos)}</dd></div>
      <div><dt>Mão de obra</dt><dd>${fmtValorOS(totais.mao_de_obra)}</dd></div>
      <div class="atd-itens-total"><dt>Total da OS</dt><dd>${fmtValorOS(totais.geral)}</dd></div>
    </dl>`;
}

/**
 * Gera os botões de ação do rodapé do modal de atendimento de acordo com o status atual do agendamento.
 *
 * @param {Object} a - Objeto do agendamento exibido no modal.
 * @returns {string} Marcação HTML dos botões do rodapé do modal.
 */
function htmlAcoesModalAtendimento(a) {
  const botao = (acao, classe, icone, rotulo) =>
    `<button type="button" class="btn ${classe}" data-acao-atendimento="${acao}"><i class="bi ${icone}"></i> ${rotulo}</button>`;
  const fechar = '<button type="button" class="btn btn-outline-secondary" data-bs-dismiss="modal">Fechar</button>';
  if (a.status === 'solicitado') {
    return botao('recusar', 'btn-outline-danger me-auto', 'bi-x-lg', 'Recusar') + botao('confirmar', 'btn-success', 'bi-check-lg', 'Aceitar');
  }
  if (a.status === 'confirmado') {
    return botao('cancelar', 'btn-outline-danger me-auto', 'bi-x-circle', 'Cancelar') + botao('iniciar', 'btn-tm-primary', 'bi-play-fill', 'Iniciar atendimento');
  }
  if (a.status === 'em_andamento') {
    return botao('cancelar', 'btn-outline-danger me-auto', 'bi-x-circle', 'Cancelar atendimento') + botao('concluir', 'btn-success', 'bi-check2-circle', 'Concluir serviço');
  }
  if (a.status === 'concluido' && a.numero_os) {
    return fechar + '<button type="button" class="btn btn-tm-primary" id="btn-imprimir-os-modal"><i class="bi bi-printer"></i> Imprimir OS</button>';
  }
  return fechar;
}

// Recarrega só uma seção do modal, para não perder o relato que está sendo digitado.
/**
 * Atualiza parcialmente apenas a seção de fotos ou de itens do modal aberto via API,
 * preservando eventual texto que esteja sendo digitado simultaneamente nos campos de relato técnico.
 *
 * @param {'fotos'|'itens'} secao - Seção do modal a ser re-renderizada.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta a `/oficina/agendamento/:id` falhe.
 */
async function atualizarAtendimentoAberto(secao) {
  if (!atendimentoAberto) return;
  const id = atendimentoAberto.agendamento.id;
  const data = await api(`/oficina/agendamento/${id}`);
  if (!atendimentoAberto || atendimentoAberto.agendamento.id !== id) return;
  atendimentoAberto = data;
  const editavel = data.agendamento.status === 'em_andamento';
  if (secao === 'fotos') document.getElementById('atd-fotos').innerHTML = htmlFotosAtendimento(data.fotos, editavel);
  else document.getElementById('atd-itens').innerHTML = htmlListaItensAtendimento(data.itens, data.totais, editavel);
}

/**
 * Salva no backend o defeito reclamado pelo cliente e o laudo/descrição dos serviços executados na Ordem de Serviço.
 *
 * @returns {Promise<boolean>} `true` se o relato foi salvo com sucesso, ou `false` em caso de erro.
 * @throws {Error} Tratado internamente com toast caso `PUT /oficina/agendamento/:id/registro` falhe.
 */
async function salvarRegistroAtendimento() {
  try {
    await api(`/oficina/agendamento/${atendimentoAberto.agendamento.id}/registro`, {
      method: 'PUT',
      body: {
        defeito_reclamado: document.getElementById('atd-defeito').value,
        descricao_servicos: document.getElementById('atd-descricao').value
      }
    });
    registroTextoAlterado = false;
    showToast('Relato salvo.', 'success');
    return true;
  } catch (err) {
    showToast(err.error || 'Erro ao salvar o relato.', 'error');
    return false;
  }
}

/**
 * Habilita ou desabilita o campo de valor unitário no formulário de itens da OS
 * (peças retiradas do veículo são apenas descritivas e não possuem valor cobrado).
 *
 * @returns {void}
 */
function atualizarCampoValorItem() {
  const retirada = document.getElementById('item-tipo').value === 'peca_retirada';
  const valor = document.getElementById('item-valor');
  valor.disabled = retirada;
  if (retirada) valor.value = '';
}

/**
 * Restaura o formulário de lançamento de item do atendimento para o modo de adição,
 * mantendo o último tipo de item selecionado para agilizar lançamentos consecutivos.
 *
 * @returns {void}
 */
function limparFormItemAtendimento() {
  const tipo = document.getElementById('item-tipo').value;
  document.getElementById('form-item-atendimento').reset();
  document.getElementById('item-id').value = '';
  // Mantém o tipo escolhido para facilitar lançamentos em sequência.
  document.getElementById('item-tipo').value = tipo;
  document.getElementById('btn-salvar-item').innerHTML = '<i class="bi bi-plus-lg"></i> Adicionar';
  document.getElementById('item-edicao-aviso').classList.add('d-none');
  atualizarCampoValorItem();
}

/**
 * Carrega os dados de um item já lançado na OS para dentro do formulário do modal em modo de edição.
 *
 * @param {number} itemId - Identificador do item do atendimento a ser editado.
 * @returns {void}
 */
function editarItemAtendimento(itemId) {
  const item = atendimentoAberto.itens.find(i => i.id === itemId);
  if (!item) return;
  document.getElementById('item-id').value = item.id;
  document.getElementById('item-tipo').value = item.tipo;
  document.getElementById('item-descricao').value = item.descricao;
  document.getElementById('item-codigo').value = item.codigo || '';
  document.getElementById('item-quantidade').value = item.quantidade;
  document.getElementById('item-unidade').value = item.unidade;
  document.getElementById('item-valor').value = item.valor_unitario ?? '';
  document.getElementById('btn-salvar-item').innerHTML = '<i class="bi bi-check-lg"></i> Salvar';
  document.getElementById('item-edicao-aviso').classList.remove('d-none');
  atualizarCampoValorItem();
  document.getElementById('form-item-atendimento').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  document.getElementById('item-descricao').focus();
}

/**
 * Cria ou atualiza um item (peça instalada, produto, mão de obra ou peça retirada) na Ordem de Serviço em andamento.
 *
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente com toast caso a requisição `POST` ou `PUT` em `/oficina/agendamento/:id/itens` falhe.
 */
async function salvarItemAtendimento() {
  const id = atendimentoAberto.agendamento.id;
  const itemId = document.getElementById('item-id').value;
  const botao = document.getElementById('btn-salvar-item');
  botao.disabled = true;
  try {
    await api(itemId ? `/oficina/agendamento/${id}/itens/${itemId}` : `/oficina/agendamento/${id}/itens`, {
      method: itemId ? 'PUT' : 'POST',
      body: {
        tipo: document.getElementById('item-tipo').value,
        codigo: document.getElementById('item-codigo').value.trim(),
        descricao: document.getElementById('item-descricao').value.trim(),
        quantidade: document.getElementById('item-quantidade').value,
        unidade: document.getElementById('item-unidade').value,
        valor_unitario: document.getElementById('item-valor').value
      }
    });
    showToast(itemId ? 'Item atualizado.' : 'Item adicionado.', 'success');
    atendimentoAlterado = true;
    limparFormItemAtendimento();
    await atualizarAtendimentoAberto('itens');
    document.getElementById('item-descricao').focus();
  } catch (err) {
    showToast(err.error || 'Erro ao salvar o item.', 'error');
  } finally {
    botao.disabled = false;
  }
}

/**
 * Exclui um item lançado na Ordem de Serviço após confirmação e atualiza os totalizadores do modal.
 *
 * @param {number} itemId - Identificador do item a ser removido.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente com toast caso `DELETE /oficina/agendamento/:id/itens/:itemId` falhe.
 */
async function excluirItemAtendimento(itemId) {
  if (!confirm('Remover este item do registro?')) return;
  try {
    await api(`/oficina/agendamento/${atendimentoAberto.agendamento.id}/itens/${itemId}`, { method: 'DELETE' });
    atendimentoAlterado = true;
    if (document.getElementById('item-id').value === String(itemId)) limparFormItemAtendimento();
    await atualizarAtendimentoAberto('itens');
    showToast('Item removido.', 'success');
  } catch (err) {
    showToast(err.error || 'Erro ao remover o item.', 'error');
  }
}

// Fotos de celular costumam passar de 5 MB: reduz para no máximo 1600 px em JPEG
// antes do envio. Se o navegador não conseguir processar, envia o arquivo original.
/**
 * Redimensiona e comprime imagens capturadas pela câmera ou galeria para no máximo 1600px em JPEG (qualidade 0.85) via Canvas,
 * reduzindo o consumo de banda e evitando rejeição por limite de tamanho no upload.
 *
 * @param {File} arquivo - Arquivo de imagem original selecionado pelo usuário.
 * @returns {Promise<File>} Arquivo JPEG comprimido ou o arquivo original como fallback.
 */
async function prepararFotoParaEnvio(arquivo) {
  try {
    // Reduz a foto no navegador: desenha a imagem menor num <canvas> (uma área de desenho invisível) e
    // exporta como JPEG com qualidade 85%. Assim o envio fica mais rápido e cabe no limite do servidor.
    const imagem = await createImageBitmap(arquivo, { imageOrientation: 'from-image' });
    const escala = Math.min(1, 1600 / Math.max(imagem.width, imagem.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(imagem.width * escala);
    canvas.height = Math.round(imagem.height * escala);
    const contexto = canvas.getContext('2d');
    contexto.fillStyle = '#fff';
    contexto.fillRect(0, 0, canvas.width, canvas.height);
    contexto.drawImage(imagem, 0, 0, canvas.width, canvas.height);
    imagem.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.85));
    const formatoAceito = ['image/jpeg', 'image/png', 'image/webp'].includes(arquivo.type);
    if (blob && (!formatoAceito || blob.size < arquivo.size)) return new File([blob], 'foto.jpg', { type: 'image/jpeg' });
  } catch (err) {
    // segue com o arquivo original
  }
  return arquivo;
}

/**
 * Processa e envia sequencialmente uma lista de fotos de vistoria do veículo para o registro do atendimento.
 *
 * @param {Array<File>} arquivos - Lista de arquivos de imagem selecionados pela câmera ou galeria.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente com toast caso o upload via `apiUpload` falhe.
 */
async function enviarFotosAtendimento(arquivos) {
  const id = atendimentoAberto.agendamento.id;
  const status = document.getElementById('atd-fotos-status');
  document.querySelectorAll('#atd-fotos [data-selecionar-foto]').forEach(b => { b.disabled = true; });
  let enviadas = 0;
  try {
    for (const arquivo of arquivos) {
      status.textContent = `Enviando ${enviadas + 1} de ${arquivos.length}...`;
      const foto = await prepararFotoParaEnvio(arquivo);
      // FormData monta o corpo no formato multipart/form-data, o usado para enviar arquivos.
      // O campo se chama "foto" porque é esse nome que o Multer espera no back-end (single('foto')).
      const formData = new FormData();
      formData.append('foto', foto, foto.name);
      await apiUpload(`/oficina/agendamento/${id}/fotos`, formData);
      enviadas++;
    }
    showToast(enviadas === 1 ? 'Foto adicionada.' : `${enviadas} fotos adicionadas.`, 'success');
  } catch (err) {
    showToast(err.error || err.message || 'Não foi possível enviar a foto.', 'error');
  }
  if (enviadas) atendimentoAlterado = true;
  if (atendimentoAberto && atendimentoAberto.agendamento.id === id) await atualizarAtendimentoAberto('fotos');
}

/**
 * Remove uma foto do registro de atendimento após confirmação do usuário.
 *
 * @param {number} fotoId - Identificador da foto a ser excluída.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente com toast caso `DELETE /oficina/agendamento/:id/fotos/:fotoId` falhe.
 */
async function excluirFotoAtendimento(fotoId) {
  if (!confirm('Excluir esta foto?')) return;
  try {
    await api(`/oficina/agendamento/${atendimentoAberto.agendamento.id}/fotos/${fotoId}`, { method: 'DELETE' });
    atendimentoAlterado = true;
    await atualizarAtendimentoAberto('fotos');
    showToast('Foto removida.', 'success');
  } catch (err) {
    showToast(err.error || 'Erro ao remover a foto.', 'error');
  }
}

// ─── ORDEM DE SERVIÇO ───────────────────────────────
// Documento descritivo (sem valor fiscal), impresso em duas vias para assinatura.
/**
 * Renderiza a tela de visualização e impressão da Ordem de Serviço (OS) em duas vias ("Via do cliente" e "Via da oficina").
 *
 * @param {HTMLElement} el - Elemento container principal onde a OS será injetada.
 * @param {URLSearchParams} params - Parâmetros de rota contendo `id` do agendamento concluído.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta aos dados da OS (`/oficina/agendamento/:id/os`) falhe.
 */
async function renderOficinaOS(el, params) {
  const id = params.get('id');
  if (!id) {
    el.innerHTML = '<div class="alert alert-warning">Ordem de serviço não informada. Abra a OS pelo quadro de Solicitações.</div>';
    return;
  }
  el.innerHTML = '<div class="loading">Gerando ordem de serviço...</div>';
  const data = await api(`/oficina/agendamento/${encodeURIComponent(id)}/os`);
  el.innerHTML = `
    <div class="os-toolbar no-print">
      <a href="#oficina-solicitacoes" class="btn btn-sm btn-outline-secondary"><i class="bi bi-arrow-left"></i> Voltar ao quadro</a>
      <div class="d-flex align-items-center flex-wrap gap-2 ms-auto">
        <span class="small text-muted">Sai em duas vias: cliente e oficina.</span>
        <button type="button" id="btn-imprimir-os" class="btn btn-tm-primary"><i class="bi bi-printer"></i> Imprimir OS</button>
      </div>
    </div>
    ${htmlViaOrdemServico(data, 'Via do cliente')}
    ${htmlViaOrdemServico(data, 'Via da oficina')}`;
  document.getElementById('btn-imprimir-os').addEventListener('click', () => window.print());
}

/**
 * Monta o HTML completo de uma via da Ordem de Serviço (OS) para impressão (`Via do cliente` ou `Via da oficina`),
 * incluindo cabeçalho comercial, metadados do agendamento, dados do cliente e veículo, relato técnico,
 * tabela discriminada de peças/produtos e mão de obra, peças retiradas e blocos de assinatura.
 *
 * @param {{ os: Object, oficina: Object, itens: Array<Object>, totais: Object }} dados - Dados consolidados da Ordem de Serviço retornados pela API.
 * @param {string} via - Identificação da via impressa (ex.: `'Via do cliente'` ou `'Via da oficina'`).
 * @returns {string} HTML formatado da via da Ordem de Serviço.
 */
function htmlViaOrdemServico({ os, oficina, itens, totais }, via) {
  const endereco = [
    [oficina.logradouro, oficina.numero].filter(Boolean).join(', '),
    oficina.bairro,
    [oficina.cidade, oficina.uf].filter(Boolean).join('/'),
    oficina.cep ? `CEP ${oficina.cep}` : ''
  ].filter(Boolean).map(escapeHtml).join(' · ');
  const contato = [oficina.telefone ? `Fone ${oficina.telefone}` : '', oficina.email].filter(Boolean).map(escapeHtml).join(' · ');
  const campo = (rotulo, valor, classe = '') => `
    <div class="os-campo ${classe}">
      <span class="os-campo-rotulo">${rotulo}</span>
      <span class="os-campo-valor">${valor ? escapeHtml(String(valor)) : '—'}</span>
    </div>`;
  const linhas = (lista) => lista.map(i => `
    <tr>
      <td>${i.codigo ? escapeHtml(i.codigo) : '—'}</td>
      <td>${escapeHtml(i.descricao)}</td>
      <td class="text-end text-nowrap">${fmtQuantidade(i.quantidade)} ${escapeHtml(i.unidade)}</td>
      <td class="text-end text-nowrap">${fmtValorOS(i.valor_unitario)}</td>
      <td class="text-end text-nowrap">${fmtValorOS(i.valor_total)}</td>
    </tr>`).join('');
  const grupo = (titulo, lista) => lista.length ? `<tr class="os-grupo"><td colspan="5">${titulo}</td></tr>${linhas(lista)}` : '';
  const pecas = itens.filter(i => i.tipo === 'peca_instalada' || i.tipo === 'produto');
  const maoDeObra = itens.filter(i => i.tipo === 'mao_de_obra');
  const retiradas = itens.filter(i => i.tipo === 'peca_retirada');
  const local = [oficina.cidade, oficina.uf].filter(Boolean).join('/');

  return `
    <article class="os-documento">
      <header class="os-cabecalho">
        <div>
          <div class="os-oficina-nome">${escapeHtml(oficina.nome_fantasia)}</div>
          ${oficina.razao_social ? `<div>${escapeHtml(oficina.razao_social)}</div>` : ''}
          <div>CNPJ ${escapeHtml(oficina.cnpj)}</div>
          ${endereco ? `<div>${endereco}</div>` : ''}
          ${contato ? `<div>${contato}</div>` : ''}
        </div>
        <div class="os-numero">
          <div class="os-numero-rotulo">Ordem de serviço</div>
          <div class="os-numero-valor">Nº ${fmtNumeroOS(os.numero_os)}</div>
          <div class="os-via">${via}</div>
        </div>
      </header>

      <div class="os-meta">
        <span><strong>Abertura:</strong> ${fmtData(os.iniciado_em)}</span>
        <span><strong>Conclusão:</strong> ${fmtData(os.concluido_em)}</span>
        <span><strong>Agendamento:</strong> #${String(os.id).padStart(5, '0')} · ${fmtData(os.data_hora)}</span>
      </div>

      <section class="os-bloco">
        <h2 class="os-bloco-titulo">Dados do cliente</h2>
        <div class="os-campos">
          ${campo('Nome', os.cliente_nome, 'os-campo-largo')}
          ${campo('CPF', os.cliente_cpf)}
          ${campo('Telefone', os.cliente_telefone)}
          ${campo('E-mail', os.cliente_email, 'os-campo-largo')}
        </div>
      </section>

      <section class="os-bloco">
        <h2 class="os-bloco-titulo">Dados do veículo</h2>
        <div class="os-campos">
          ${campo('Marca', os.marca)}
          ${campo('Modelo', os.modelo)}
          ${campo('Ano', os.ano)}
          ${campo('Placa', os.placa)}
        </div>
      </section>

      <div class="os-caixas">
        <section class="os-caixa">
          <h2 class="os-bloco-titulo">Defeito reclamado</h2>
          <p>${os.defeito_reclamado ? escapeHtml(os.defeito_reclamado) : '—'}</p>
        </section>
        <section class="os-caixa">
          <h2 class="os-bloco-titulo">Serviço solicitado</h2>
          <p>${os.servico ? escapeHtml(os.servico) : '—'}</p>
        </section>
      </div>
      <section class="os-caixa os-caixa-larga">
        <h2 class="os-bloco-titulo">Defeito constatado / descrição dos serviços</h2>
        <p>${os.descricao_servicos ? escapeHtml(os.descricao_servicos) : '—'}</p>
      </section>

      <section class="os-bloco">
        <h2 class="os-bloco-titulo">Peças / mão de obra</h2>
        <table class="os-tabela">
          <thead><tr><th>Código</th><th>Descrição</th><th class="text-end">Qtde.</th><th class="text-end">Valor unit.</th><th class="text-end">Valor</th></tr></thead>
          <tbody>
            ${grupo('Peças e produtos', pecas)}
            ${grupo('Mão de obra', maoDeObra)}
            ${pecas.length || maoDeObra.length ? '' : '<tr><td colspan="5" class="text-center">Nenhum item lançado.</td></tr>'}
          </tbody>
          <tfoot>
            <tr><td colspan="4" class="text-end">Peças e produtos</td><td class="text-end text-nowrap">${fmtValorOS(totais.pecas_produtos)}</td></tr>
            <tr><td colspan="4" class="text-end">Mão de obra</td><td class="text-end text-nowrap">${fmtValorOS(totais.mao_de_obra)}</td></tr>
            <tr class="os-total"><td colspan="4" class="text-end">Total</td><td class="text-end text-nowrap">${fmtValorOS(totais.geral)}</td></tr>
          </tfoot>
        </table>
      </section>

      ${retiradas.length ? `
      <section class="os-bloco">
        <h2 class="os-bloco-titulo">Peças retiradas do veículo</h2>
        <p class="mb-0">${retiradas.map(i => `${fmtQuantidade(i.quantidade)} ${escapeHtml(i.unidade)} · ${escapeHtml(i.descricao)}${i.codigo ? ` (cód. ${escapeHtml(i.codigo)})` : ''}`).join('; ')}</p>
      </section>` : ''}

      <div class="os-assinaturas">
        <div>
          <div class="os-assinatura-linha"></div>
          <div class="fw-semibold">${escapeHtml(oficina.nome_fantasia)}</div>
          <div class="os-assinatura-rotulo">Assinatura / carimbo da oficina</div>
        </div>
        <div>
          <div class="os-assinatura-linha"></div>
          <div class="fw-semibold">${escapeHtml(os.cliente_nome)}</div>
          <div class="os-assinatura-rotulo">Assinatura do cliente</div>
        </div>
      </div>

      <footer class="os-rodape">
        <span>${local ? `${escapeHtml(local)}, ` : ''}${new Date().toLocaleDateString('pt-BR')}</span>
        <strong>Documento sem valor fiscal</strong>
        <span>Emitido pelo TechMotors</span>
      </footer>
    </article>`;
}

/**
 * Renderiza a tela de configuração da grade de disponibilidade semanal da oficina (de domingo a sábado),
 * permitindo ativar/desativar dias de expediente e definir os horários de abertura e fechamento.
 *
 * @param {HTMLElement} el - Elemento contêiner principal onde a grade será renderizada.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta a `/oficina/disponibilidade` falhe.
 */
async function renderOficinaDisponibilidade(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/disponibilidade');
  const dias = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const atual = {};
  data.disponibilidade.forEach(d => atual[d.dia_semana] = d);

  let rows = dias.map((nome, i) => {
    const a = atual[i];
    return `<tr>
      <td><input type="checkbox" id="disp-ativo-${i}" ${a ? 'checked' : ''}></td>
      <td>${nome}</td>
      <td><input type="time" id="disp-inicio-${i}" value="${a ? a.hora_inicio.substring(0,5) : '08:00'}" class="form-control" style="max-width:120px"></td>
      <td><input type="time" id="disp-fim-${i}" value="${a ? a.hora_fim.substring(0,5) : '18:00'}" class="form-control" style="max-width:120px"></td>
    </tr>`;
  }).join('');

  el.innerHTML = `
    <h3 class="mb-4"><i class="bi bi-clock text-tm-primary"></i> Disponibilidade Semanal</h3>
    <div class="card p-4">
      <form id="form-disp">
        <table class="table"><thead><tr><th></th><th>Dia</th><th>Início</th><th>Fim</th></tr></thead><tbody>${rows}</tbody></table>
        <button class="btn btn-tm-primary">Salvar Disponibilidade</button>
      </form>
    </div>`;

  document.getElementById('form-disp').addEventListener('submit', async (e) => {
    e.preventDefault();
    const diasData = dias.map((_, i) => ({
      dia_semana: i,
      ativo: document.getElementById(`disp-ativo-${i}`).checked,
      hora_inicio: document.getElementById(`disp-inicio-${i}`).value,
      hora_fim: document.getElementById(`disp-fim-${i}`).value
    }));
    try {
      await api('/oficina/disponibilidade', { method: 'PUT', body: { dias: diasData } });
      showToast('Disponibilidade atualizada.', 'success');
    } catch (err) { showToast(err.error || 'Erro', 'error'); }
  });
}

/**
 * Renderiza a tela de gerenciamento de bloqueios de agenda da oficina (feriados, recessos ou manutenção),
 * exibindo o formulário de criação de novo intervalo bloqueado e a lista de bloqueios ativos.
 *
 * @param {HTMLElement} el - Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta a `/oficina/bloqueios` falhe.
 */
async function renderOficinaBloqueios(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/bloqueios');

  let bloqueiosHtml = data.bloqueios.length === 0
    ? '<p class="text-muted">Nenhum bloqueio cadastrado.</p>'
    : data.bloqueios.map(b => `
      <div class="d-flex justify-content-between align-items-center border-bottom py-2">
        <div>
          <strong>${fmtData(b.data_inicio)}</strong> até <strong>${fmtData(b.data_fim)}</strong>
          ${b.motivo ? `<div class="text-muted small">${escapeHtml(b.motivo)}</div>` : ''}
        </div>
        <button class="btn btn-sm btn-outline-danger" onclick="excluirBloqueio(${b.id})"><i class="bi bi-trash"></i></button>
      </div>`).join('');

  el.innerHTML = `
    <h3 class="mb-4"><i class="bi bi-ban text-tm-primary"></i> Bloquear Datas</h3>
    <div class="card p-4 mb-4">
      <h5>Novo bloqueio</h5>
      <form id="form-bloqueio" class="row g-3">
        <div class="col-md-3"><label class="form-label">Início</label><input type="datetime-local" id="bloq-inicio" class="form-control" required></div>
        <div class="col-md-3"><label class="form-label">Fim</label><input type="datetime-local" id="bloq-fim" class="form-control" required></div>
        <div class="col-md-4"><label class="form-label">Motivo</label><input id="bloq-motivo" class="form-control" placeholder="Ex: Feriado"></div>
        <div class="col-md-2 d-flex align-items-end"><button class="btn btn-tm-primary w-100">Bloquear</button></div>
      </form>
    </div>
    <div class="card p-4"><h5>Bloqueios cadastrados</h5>${bloqueiosHtml}</div>`;

  document.getElementById('form-bloqueio').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/oficina/bloqueios', { method: 'POST', body: {
        data_inicio: document.getElementById('bloq-inicio').value,
        data_fim: document.getElementById('bloq-fim').value,
        motivo: document.getElementById('bloq-motivo').value
      }});
      showToast('Datas bloqueadas.', 'success');
      await renderOficinaBloqueios(el);
    } catch (err) { showToast(err.error || 'Erro', 'error'); }
  });
}

/**
 * Solicita confirmação ao usuário e remove um período de bloqueio de datas da agenda da oficina.
 *
 * @param {number} id - Identificador do bloqueio a ser excluído.
 * @returns {Promise<void>}
 */
async function excluirBloqueio(id) {
  if (!confirm('Remover bloqueio?')) return;
  try {
    await api(`/oficina/bloqueios/${id}`, { method: 'DELETE' });
    showToast('Bloqueio removido.', 'success');
    await renderOficinaBloqueios(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

/**
 * Renderiza a tela de gestão do catálogo próprio de serviços automotivos da oficina,
 * permitindo cadastrar, editar e remover serviços com categoria (padrão ou personalizada),
 * modalidade de preço (`fixo`, `a_partir_de` ou `orcamento`), valor e duração estimada em minutos.
 *
 * @param {HTMLElement} el - Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta a `/oficina/servicos` falhe.
 */
async function renderOficinaServicos(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/servicos');

  const categoriasPadrao = [
    'Manutenção Preventiva',
    'Suspensão',
    'Freios',
    'Pneus',
    'Elétrica',
    'Climatização',
    'Diagnóstico'
  ];
  const categorias = [...new Set([...categoriasPadrao, ...data.categorias.map(c => c.categoria).filter(Boolean)])];
  const categoriaOptions = categorias.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
  const modalidadeLabel = { fixo: 'Preço fixo', a_partir_de: 'A partir de', orcamento: 'Sob orçamento' };
  const meusHtml = data.meus_servicos.length
    ? data.meus_servicos.map(s => `
      <tr>
        <td><strong>${escapeHtml(s.servico_nome)}</strong>${s.descricao ? `<div class="small text-muted">${escapeHtml(s.descricao)}</div>` : ''}</td>
        <td>${escapeHtml(s.categoria || '—')}</td>
        <td>${modalidadeLabel[s.preco_modalidade] || escapeHtml(s.preco_modalidade)}</td>
        <td>${s.preco_modalidade === 'orcamento' ? 'Sob consulta' : fmtMoney(s.preco)}</td>
        <td>${s.duracao_minutos} min</td>
        <td class="text-nowrap">
          <button type="button" class="btn btn-sm btn-outline-primary me-1" data-editar-servico="${s.id}" aria-label="Editar ${escapeHtml(s.servico_nome)}"><i class="bi bi-pencil"></i></button>
          <button type="button" class="btn btn-sm btn-outline-danger" data-excluir-servico="${s.id}" aria-label="Remover ${escapeHtml(s.servico_nome)}"><i class="bi bi-trash"></i></button>
        </td>
      </tr>`).join('')
    : '<tr><td colspan="6" class="text-center text-muted py-4">Você ainda não cadastrou serviços. Adicione o primeiro acima.</td></tr>';

  el.innerHTML = `
    <h3 class="mb-3"><i class="bi bi-tools text-tm-primary"></i> Serviços Oferecidos</h3>
    <div class="card p-4 mb-4">
      <h5 id="titulo-form-servico">Cadastrar serviço</h5>
      <p class="text-muted small">Defina os serviços, preços e duração que sua oficina oferece aos clientes.</p>
      <form id="form-servico" class="row g-3">
        <input type="hidden" id="srv-id">
        <div class="col-md-4"><label for="srv-nome" class="form-label">Nome do serviço *</label><input id="srv-nome" class="form-control" list="srv-sugestoes" maxlength="100" placeholder="Ex.: Troca de óleo" required><datalist id="srv-sugestoes"><option value="Scanner / Diagnóstico"></datalist></div>
        <div class="col-md-3">
          <label for="srv-categoria" class="form-label">Categoria *</label>
          <select id="srv-categoria" class="form-select" required>
            <option value="">Selecione uma categoria...</option>
            ${categoriaOptions}
            <option value="__outra__">Outra categoria...</option>
          </select>
          <input id="srv-categoria-outra" class="form-control mt-2 d-none" maxlength="80" placeholder="Digite uma nova categoria" aria-label="Nova categoria">
        </div>
        <div class="col-md-5"><label for="srv-descricao" class="form-label">Descrição</label><input id="srv-descricao" class="form-control" maxlength="250" placeholder="Detalhes do serviço (opcional)"></div>
        <div class="col-md-4"><label for="srv-mod" class="form-label">Como informar o preço?</label><select id="srv-mod" class="form-select"><option value="fixo">Preço fixo</option><option value="a_partir_de" selected>A partir de</option><option value="orcamento">Sob orçamento</option></select></div>
        <div class="col-md-3"><label for="srv-preco" class="form-label">Preço (R$)</label><input type="number" min="0" step="0.01" id="srv-preco" class="form-control" placeholder="Ex.: 120,00"></div>
        <div class="col-md-3"><label for="srv-dur" class="form-label">Duração estimada (min) *</label><input type="number" min="1" max="1440" id="srv-dur" class="form-control" value="60" required></div>
        <div class="col-md-2 d-flex align-items-end"><button id="btn-salvar-servico" class="btn btn-tm-primary w-100"><i class="bi bi-plus-lg"></i> Adicionar</button></div>
        <div class="col-12"><button type="button" id="btn-cancelar-edicao" class="btn btn-outline-secondary d-none">Cancelar edição</button></div>
      </form>
    </div>
    <div class="card p-3">
      <div class="d-flex justify-content-between align-items-center mb-2"><h5 class="mb-0">Seus serviços</h5><span class="text-muted small">${data.meus_servicos.length} serviço(s)</span></div>
      <div class="table-responsive"><table class="table align-middle"><thead><tr><th>Serviço</th><th>Categoria</th><th>Modalidade</th><th>Preço</th><th>Duração</th><th>Ações</th></tr></thead><tbody>${meusHtml}</tbody></table></div>
    </div>`;

  const form = document.getElementById('form-servico');
  const inputPreco = document.getElementById('srv-preco');
  const selectModalidade = document.getElementById('srv-mod');
  const selectCategoria = document.getElementById('srv-categoria');
  const inputCategoriaOutra = document.getElementById('srv-categoria-outra');
  const updateCategoriaField = () => {
    const outraCategoria = selectCategoria.value === '__outra__';
    inputCategoriaOutra.classList.toggle('d-none', !outraCategoria);
    inputCategoriaOutra.required = outraCategoria;
    if (!outraCategoria) inputCategoriaOutra.value = '';
  };
  const updatePrecoField = () => {
    const sobOrcamento = selectModalidade.value === 'orcamento';
    inputPreco.disabled = sobOrcamento;
    inputPreco.required = !sobOrcamento;
    if (sobOrcamento) inputPreco.value = '';
  };
  const resetForm = () => {
    form.reset();
    document.getElementById('srv-id').value = '';
    document.getElementById('titulo-form-servico').textContent = 'Cadastrar serviço';
    document.getElementById('btn-salvar-servico').innerHTML = '<i class="bi bi-plus-lg"></i> Adicionar';
    document.getElementById('btn-cancelar-edicao').classList.add('d-none');
    updateCategoriaField();
    updatePrecoField();
  };
  selectCategoria.addEventListener('change', updateCategoriaField);
  selectModalidade.addEventListener('change', updatePrecoField);
  updateCategoriaField();
  updatePrecoField();
  document.getElementById('btn-cancelar-edicao').addEventListener('click', resetForm);

  el.querySelectorAll('[data-editar-servico]').forEach(button => {
    button.addEventListener('click', () => {
      const service = data.meus_servicos.find(s => s.id === Number(button.dataset.editarServico));
      if (!service) return;
      document.getElementById('srv-id').value = service.id;
      document.getElementById('srv-nome').value = service.servico_nome;
      const categoriaCadastrada = categorias.includes(service.categoria);
      selectCategoria.value = categoriaCadastrada ? service.categoria : '__outra__';
      inputCategoriaOutra.value = categoriaCadastrada ? '' : (service.categoria || '');
      document.getElementById('srv-descricao').value = service.descricao || '';
      selectModalidade.value = service.preco_modalidade;
      inputPreco.value = service.preco ?? '';
      document.getElementById('srv-dur').value = service.duracao_minutos;
      document.getElementById('titulo-form-servico').textContent = 'Editar serviço';
      document.getElementById('btn-salvar-servico').innerHTML = '<i class="bi bi-check-lg"></i> Salvar';
      document.getElementById('btn-cancelar-edicao').classList.remove('d-none');
      updateCategoriaField();
      updatePrecoField();
      document.getElementById('srv-nome').focus();
    });
  });
  el.querySelectorAll('[data-excluir-servico]').forEach(button => {
    button.addEventListener('click', () => excluirServico(Number(button.dataset.excluirServico)));
  });

  document.getElementById('form-servico').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const id = document.getElementById('srv-id').value;
      const categoria = selectCategoria.value === '__outra__'
        ? inputCategoriaOutra.value.trim()
        : selectCategoria.value;
      await api(id ? `/oficina/servicos/${id}` : '/oficina/servicos', { method: id ? 'PUT' : 'POST', body: {
        nome: document.getElementById('srv-nome').value.trim(),
        categoria,
        descricao: document.getElementById('srv-descricao').value.trim(),
        preco_modalidade: document.getElementById('srv-mod').value,
        preco: document.getElementById('srv-preco').value,
        duracao: parseInt(document.getElementById('srv-dur').value)
      }});
      showToast(id ? 'Serviço atualizado.' : 'Serviço adicionado.', 'success');
      await renderOficinaServicos(el);
    } catch (err) { showToast(err.error || 'Erro', 'error'); }
  });
}

/**
 * Solicita confirmação e exclui um serviço do catálogo próprio da oficina, recarregando a tabela em seguida.
 *
 * @param {number} id - Identificador do serviço da oficina (`oficina_servicos.id`).
 * @returns {Promise<void>}
 */
async function excluirServico(id) {
  if (!confirm('Remover este serviço da lista oferecida pela sua oficina?')) return;
  try {
    await api(`/oficina/servicos/${id}`, { method: 'DELETE' });
    showToast('Serviço removido.', 'success');
    await renderOficinaServicos(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

/**
 * Renderiza o formulário de edição dos dados cadastrais e endereço comercial da oficina mecânica.
 * Usada pela rota #oficina-perfil, que não aparece no menu: o "Meu Perfil" do menu abre renderPerfil
 * (pages-auth.js), que também atende a oficina.
 *
 * @param {HTMLElement} el - Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta a `/oficina/perfil` falhe.
 */
async function renderOficinaPerfil(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/perfil');
  const o = data.perfil;

  el.innerHTML = `
    <h3 class="mb-4"><i class="bi bi-building text-tm-primary"></i> Perfil da Oficina</h3>
    <div class="card p-4">
      <form id="form-perfil" class="row g-3">
        <div class="col-md-6"><label class="form-label">Nome responsável</label><input id="prf-nome" class="form-control" value="${escapeHtml(o.nome)}"></div>
        <div class="col-md-6"><label class="form-label">Telefone</label><input id="prf-tel" class="form-control" value="${escapeHtml(o.telefone || '')}"></div>
        <div class="col-md-6"><label class="form-label">Nome Fantasia</label><input id="prf-nf" class="form-control" value="${escapeHtml(o.nome_fantasia)}"></div>
        <div class="col-md-6"><label class="form-label">Razão Social</label><input id="prf-rs" class="form-control" value="${escapeHtml(o.razao_social || '')}"></div>
        <div class="col-md-8"><label class="form-label">Logradouro</label><input id="prf-log" class="form-control" value="${escapeHtml(o.logradouro || '')}"></div>
        <div class="col-md-4"><label class="form-label">Número</label><input id="prf-num" class="form-control" value="${escapeHtml(o.numero || '')}"></div>
        <div class="col-md-4"><label class="form-label">Bairro</label><input id="prf-bairro" class="form-control" value="${escapeHtml(o.bairro || '')}"></div>
        <div class="col-md-3"><label class="form-label">Cidade</label><input id="prf-cidade" class="form-control" value="${escapeHtml(o.cidade || '')}"></div>
        <div class="col-md-2"><label class="form-label" for="prf-uf">UF</label>${htmlSelectUf('prf-uf')}</div>
        <div class="col-md-3"><label class="form-label">CEP</label><input id="prf-cep" class="form-control" value="${escapeHtml(o.cep || '')}"></div>
        <div class="col-md-6"><label class="form-label">E-mail</label><input class="form-control" value="${escapeHtml(o.email)}" disabled></div>
        <div class="col-md-6"><label class="form-label">CNPJ</label><input class="form-control" value="${escapeHtml(o.cnpj)}" disabled></div>
        <div class="col-12"><button class="btn btn-tm-primary">Salvar Alterações</button></div>
      </form>
    </div>`;
  selecionarUf(document.getElementById('prf-uf'), o.uf);

  document.getElementById('form-perfil').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/oficina/perfil', { method: 'PUT', body: {
        nome: document.getElementById('prf-nome').value,
        telefone: document.getElementById('prf-tel').value,
        nome_fantasia: document.getElementById('prf-nf').value,
        razao_social: document.getElementById('prf-rs').value,
        logradouro: document.getElementById('prf-log').value,
        numero: document.getElementById('prf-num').value,
        bairro: document.getElementById('prf-bairro').value,
        cidade: document.getElementById('prf-cidade').value,
        uf: document.getElementById('prf-uf').value,
        cep: document.getElementById('prf-cep').value
      }});
      showToast('Perfil atualizado.', 'success');
    } catch (err) { showToast(err.error || 'Erro', 'error'); }
  });
}

/**
 * Renderiza o painel gerencial de métricas da oficina com indicadores de agendamentos do dia,
 * solicitações pendentes, receita mensal e acumulada, nota média de avaliações, resumo por status,
 * histórico recente de atendimentos concluídos e botão de exportação em CSV.
 *
 * @param {HTMLElement} el - Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso as consultas a `/oficina/metricas` ou `/oficina/historico` falhem.
 */
async function renderOficinaMetricas(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/oficina/metricas');
  const historico = await api('/oficina/historico');

  // Dashboard cards
  const hojeCount = data.agendamentos_hoje.length;
  const hojeHtml = data.agendamentos_hoje.length > 0
    ? data.agendamentos_hoje.map(a => {
      const hora = new Date(a.data_hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
      return `<div class="d-flex justify-content-between align-items-center py-2 border-bottom" style="border-color:var(--tm-gray-100)!important">
        <div>
          <strong class="small">${hora}</strong>
          <span class="ms-2 small">${escapeHtml(a.servico)}</span>
        </div>
        <div class="text-end">
          <span class="small text-muted">${escapeHtml(a.cliente_nome)}</span>
          ${badgeStatus(a.status)}
        </div>
      </div>`;
    }).join('')
    : '<div class="text-center text-muted py-3 small"><i class="bi bi-calendar-check"></i> Nenhum agendamento para hoje</div>';

  // Histórico
  const historicoHtml = historico.historico.length > 0
    ? historico.historico.slice(0, 10).map(h => {
      const dataFmt = new Date(h.data_hora).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' });
      return `
      <tr>
        <td class="small">${dataFmt}</td>
        <td class="small">${escapeHtml(h.cliente_nome)}</td>
        <td class="small">${escapeHtml(h.servico)}</td>
        <td class="small">${escapeHtml(h.placa)}</td>
        <td class="small fw-bold">${fmtMoney(h.valor_estimado)}</td>
        <td>${h.qtd_estrelas ? `<span class="estrelas small">${'★'.repeat(h.qtd_estrelas)}</span>` : '<span class="text-muted small">—</span>'}</td>
      </tr>`;
    }).join('')
    : '<tr><td colspan="6" class="text-center text-muted py-3">Nenhum atendimento concluído</td></tr>';

  el.innerHTML = `
    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4">
      <h3 class="mb-0"><i class="bi bi-graph-up text-tm-primary"></i> Painel da Oficina</h3>
      <button id="btn-exportar-metricas-oficina" class="btn btn-outline-success"><i class="bi bi-filetype-csv"></i> Exportar CSV</button>
    </div>

    <!-- Dashboard rápido -->
    <div class="row g-3 mb-4">
      <div class="col-6 col-md-3">
        <div class="card p-3 text-center">
          <div class="text-muted small">Hoje</div>
          <h2 class="mb-0">${hojeCount}</h2>
          <div class="small text-muted">agendamento(s)</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card p-3 text-center">
          <div class="text-muted small">Pendentes</div>
          <h2 class="mb-0 text-warning">${data.pendentes}</h2>
          <div class="small text-muted">solicitações</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card p-3 text-center">
          <div class="text-muted small">Receita do mês</div>
          <h2 class="mb-0 text-success" style="font-size:1.3rem">${fmtMoney(data.receita_mes)}</h2>
          <div class="small text-muted">${data.mes_total} atendimento(s)</div>
        </div>
      </div>
      <div class="col-6 col-md-3">
        <div class="card p-3 text-center">
          <div class="text-muted small">Avaliação</div>
          <h2 class="mb-0 estrelas">${parseFloat(data.nota_media).toFixed(1)} ★</h2>
          <div class="small text-muted">${data.total_avaliacoes} avaliações</div>
        </div>
      </div>
    </div>

    <!-- Agenda de hoje -->
    <div class="row g-3 mb-4">
      <div class="col-lg-6">
        <div class="card p-4">
          <div class="d-flex justify-content-between align-items-center mb-3">
            <h6 class="fw-bold mb-0"><i class="bi bi-calendar-day text-tm-primary"></i> Agenda de Hoje</h6>
            <a href="#oficina-agenda" class="small">Ver semana →</a>
          </div>
          ${hojeHtml}
        </div>
      </div>
      <div class="col-lg-6">
        <div class="card p-4">
          <h6 class="fw-bold mb-3"><i class="bi bi-bar-chart text-tm-primary"></i> Resumo Geral</h6>
          <div class="row g-2">
            <div class="col-6">
              <div class="rounded-3 p-2 text-center" style="background:var(--tm-gray-50)">
                <div class="small text-muted">Solicitados</div>
                <div class="fw-bold text-warning">${data.por_status.solicitado || 0}</div>
              </div>
            </div>
            <div class="col-6">
              <div class="rounded-3 p-2 text-center" style="background:var(--tm-gray-50)">
                <div class="small text-muted">Confirmados</div>
                <div class="fw-bold text-primary">${data.por_status.confirmado || 0}</div>
              </div>
            </div>
            <div class="col-6">
              <div class="rounded-3 p-2 text-center" style="background:var(--tm-gray-50)">
                <div class="small text-muted">Concluídos</div>
                <div class="fw-bold text-success">${data.por_status.concluido || 0}</div>
              </div>
            </div>
            <div class="col-6">
              <div class="rounded-3 p-2 text-center" style="background:var(--tm-gray-50)">
                <div class="small text-muted">Receita total</div>
                <div class="fw-bold text-success">${fmtMoney(data.receita)}</div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Histórico de atendimentos -->
    <div class="card p-4">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <h6 class="fw-bold mb-0"><i class="bi bi-clock-history text-tm-primary"></i> Histórico de Atendimentos</h6>
        <span class="small text-muted">${historico.historico.length} concluído(s)</span>
      </div>
      <div class="table-responsive">
        <table class="table table-sm">
          <thead><tr>
            <th>Data</th><th>Cliente</th><th>Serviço</th><th>Placa</th><th>Valor</th><th>Avaliação</th>
          </tr></thead>
          <tbody>${historicoHtml}</tbody>
        </table>
      </div>
    </div>`;

  document.getElementById('btn-exportar-metricas-oficina').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await baixarCsv('/oficina/metricas/exportar', 'techmotors-metricas-oficina.csv');
      showToast('Métricas da oficina exportadas.', 'success');
    } catch (err) {
      showToast(err.error || err.message || 'Erro ao exportar métricas.', 'error');
    } finally {
      button.disabled = false;
    }
  });
}

// ─── NOTIFICAÇÕES DA OFICINA ────────────────────────
/**
 * Renderiza a central de notificações da oficina (novas solicitações e cancelamentos feitos pelos clientes)
 * e marca automaticamente todas as notificações pendentes como lidas ao carregar a tela.
 *
 * @param {HTMLElement} el - Elemento contêiner principal da página.
 * @returns {Promise<void>}
 */
async function renderOficinaNotificacoes(el) {
  el.innerHTML = '<div class="loading">Carregando notificações...</div>';

  try {
    const data = await api('/oficina/notificacoes');

    // Marcar como lidas
    if (data.nao_lidas > 0) {
      api('/oficina/notificacoes/ler', { method: 'POST', body: {} }).then(() => checkNotifBadgeOficina());
    }

    if (!data.notificacoes.length) {
      el.innerHTML = `
        <h5 class="fw-bold mb-4"><i class="bi bi-bell text-tm-primary"></i> Notificações</h5>
        <div class="empty-state">
          <i class="bi bi-bell-slash"></i>
          <p>Nenhuma notificação</p>
          <small class="text-muted">Você será notificado quando clientes agendarem ou cancelarem.</small>
        </div>`;
      return;
    }

    const iconesTipo = {
      novo_agendamento: { icon: 'bi-calendar-plus-fill', color: 'var(--tm-primary)' },
      cancelado: { icon: 'bi-x-circle-fill', color: 'var(--tm-danger)' },
      avaliacao: { icon: 'bi-star-fill', color: '#F59E0B' }
    };

    const notifHtml = data.notificacoes.map(n => {
      const icone = iconesTipo[n.tipo] || { icon: 'bi-info-circle-fill', color: 'var(--tm-primary)' };
      const tempo = timeAgoOficina(n.criado_em);
      return `
      <div class="card p-3 mb-2 ${n.lida ? 'opacity-75' : ''}" style="${!n.lida ? 'border-left:3px solid ' + icone.color : ''}">
        <div class="d-flex gap-3 align-items-start">
          <i class="bi ${icone.icon}" style="font-size:1.3rem;color:${icone.color};margin-top:2px"></i>
          <div class="flex-grow-1">
            <div class="d-flex justify-content-between align-items-center">
              <strong class="small">${escapeHtml(n.titulo)}</strong>
              <small class="text-muted">${tempo}</small>
            </div>
            <p class="mb-0 small text-muted">${escapeHtml(fmtDatasNoTexto(n.mensagem))}</p>
            ${n.link ? `<a href="${n.link}" class="small">Ver →</a>` : ''}
          </div>
        </div>
      </div>`;
    }).join('');

    el.innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-4">
        <h5 class="fw-bold mb-0"><i class="bi bi-bell text-tm-primary"></i> Notificações</h5>
        <span class="text-muted small">${data.notificacoes.length} notificação(ões)</span>
      </div>
      ${notifHtml}`;
  } catch (err) {
    el.innerHTML = `<div class="alert alert-danger">Erro: ${escapeHtml(err.message || err.error || 'Erro')}</div>`;
  }
}

/**
 * Calcula e formata o tempo decorrido desde uma data/hora ISO em formato relativo curto
 * (`'Agora'`, `'X min'`, `'Xh'`, `'Xd'` ou data completa após 7 dias) para exibição nas notificações da oficina.
 *
 * @param {string} dateStr - Data/hora de criação da notificação em formato ISO.
 * @returns {string} Representação textual do tempo decorrido.
 */
function timeAgoOficina(dateStr) {
  const now = new Date();
  const date = new Date(dateStr);
  const diff = Math.floor((now - date) / 1000);
  if (diff < 60) return 'Agora';
  if (diff < 3600) return Math.floor(diff / 60) + ' min';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h';
  if (diff < 604800) return Math.floor(diff / 86400) + 'd';
  return date.toLocaleDateString('pt-BR');
}
