/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * Telas do perfil administrador. Cada função render... desenha uma tela; as outras (aprovarOficina,
 * alterarStatusUsuario...) são chamadas pelos botões dessas telas.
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
 * Telas do perfil Administrador: dashboard (com CSV), oficinas aguardando aprovação e detalhes da
 * oficina, gestão de usuários e detalhe do usuário, ranking, moderação de avaliações e notificações.
 */
// Admin Pages — Enhanced v2.0

/**
 * Renderiza o Dashboard Administrativo com os indicadores gerais da plataforma (totais de clientes,
 * oficinas, aprovações pendentes, agendamentos, taxa de conclusão e receita estimada), evolução mensal,
 * top oficinas, agendamentos recentes e botão de exportação de métricas em CSV.
 *
 * @param {HTMLElement} el Elemento contêiner principal onde o painel será renderizado.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta a `/admin/dashboard` falhe.
 */
async function renderAdminDashboard(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  // Busca os dados do painel no back-end (GET /api/admin/dashboard). O await espera a resposta.
  const data = await api('/admin/dashboard');

  const mesesNome = ['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
  // reverse inverte a lista (mês mais antigo primeiro) e map gera uma linha de HTML para cada mês.
  const porMesHtml = data.por_mes.reverse().map(m => {
    const [ano, mes] = m.mes.split('-');
    return `<div class="d-flex justify-content-between align-items-center py-2 border-bottom" style="border-color:var(--tm-gray-100)!important">
      <span class="small fw-medium">${mesesNome[parseInt(mes)-1]}/${ano}</span>
      <div><span class="badge bg-primary bg-opacity-10 text-primary me-1">${m.total} agend.</span>
      <span class="badge bg-success bg-opacity-10 text-success">${m.concluidos} concl.</span></div>
    </div>`;
  }).join('');

  const topHtml = data.top_oficinas.map((o, i) => `
    <div class="d-flex justify-content-between align-items-center py-2 border-bottom" style="border-color:var(--tm-gray-100)!important">
      <div><span class="fw-bold me-2">${i+1}º</span>${escapeHtml(o.nome_fantasia)}</div>
      <div class="estrelas small">${parseFloat(o.nota_media).toFixed(1)} ★ <span class="text-muted">(${o.total_avaliacoes})</span></div>
    </div>`).join('');

  let recentesHtml = data.recentes.map(r => `
    <tr>
      <td class="small">${fmtData(r.data_hora)}</td>
      <td class="small">${escapeHtml(r.cliente)}</td>
      <td class="small">${escapeHtml(r.nome_fantasia)}</td>
      <td class="small">${escapeHtml(r.servico)}</td>
      <td>${badgeStatus(r.status)}</td>
    </tr>`).join('');

  el.innerHTML = `
    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-4">
      <h3 class="mb-0"><i class="bi bi-speedometer2 text-tm-primary"></i> Dashboard Administrativo</h3>
      <button id="btn-exportar-metricas-admin" class="btn btn-outline-success"><i class="bi bi-filetype-csv"></i> Exportar CSV</button>
    </div>
    <div class="row g-3 mb-4">
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Clientes</div><h3>${data.total_clientes}</h3></div></div>
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Oficinas</div><h3 class="text-success">${data.total_oficinas}</h3></div></div>
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Pendentes</div><h3 class="text-warning">${data.pendentes}</h3></div></div>
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Agendamentos</div><h3>${data.total_agendamentos}</h3></div></div>
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Taxa Conclusão</div><h3 class="text-tm-primary">${data.taxa_conclusao}%</h3></div></div>
      <div class="col-6 col-md-2"><div class="card p-3 text-center"><div class="text-muted small">Receita Total</div><h3 class="text-success" style="font-size:1.1rem">${fmtMoney(data.receita_total)}</h3></div></div>
    </div>

    <div class="row g-3 mb-4">
      <div class="col-md-6"><div class="card p-4">
        <h6 class="fw-bold mb-3"><i class="bi bi-bar-chart text-tm-primary"></i> Agendamentos por Mês</h6>
        ${porMesHtml || '<p class="text-muted small">Sem dados</p>'}
      </div></div>
      <div class="col-md-6"><div class="card p-4">
        <h6 class="fw-bold mb-3"><i class="bi bi-trophy text-warning"></i> Top Oficinas</h6>
        ${topHtml || '<p class="text-muted small">Sem dados</p>'}
        <a href="#admin-ranking" class="small mt-2 d-block">Ver ranking completo →</a>
      </div></div>
    </div>

    <div class="card p-4">
      <h6 class="fw-bold mb-3"><i class="bi bi-clock-history text-tm-primary"></i> Agendamentos Recentes</h6>
      <div class="table-responsive">
        <table class="table table-sm table-hover">
          <thead><tr><th>Data</th><th>Cliente</th><th>Oficina</th><th>Serviço</th><th>Status</th></tr></thead>
          <tbody>${recentesHtml}</tbody>
        </table>
      </div>
    </div>`;

  // Só depois do innerHTML o botão existe na página e pode receber o evento de clique.
  // O botão fica desativado durante o download (disabled) e volta no finally, dando certo ou errado.
  document.getElementById('btn-exportar-metricas-admin').addEventListener('click', async (event) => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      await baixarCsv('/admin/metricas/exportar', 'techmotors-metricas-admin.csv');
      showToast('Métricas administrativas exportadas.', 'success');
    } catch (err) {
      showToast(err.error || err.message || 'Erro ao exportar métricas.', 'error');
    } finally {
      button.disabled = false;
    }
  });
}

// ─── APROVAÇÕES ─────────────────────────────────────
/**
 * Renderiza a fila de oficinas mecânicas recém-cadastradas que aguardam aprovação ou rejeição
 * pelo administrador para poderem operar na plataforma.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a listagem `/admin/pendentes` falhe.
 */
async function renderAdminPendentes(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/admin/pendentes');

  if (data.pendentes.length === 0) {
    el.innerHTML = `<h3 class="mb-4"><i class="bi bi-hourglass-split text-tm-primary"></i> Oficinas Aguardando Aprovação</h3>
      <div class="alert alert-success"><i class="bi bi-check-circle"></i> Nenhuma oficina pendente.</div>`;
    return;
  }

  let html = data.pendentes.map(o => `
    <div class="card p-3 mb-3">
      <div class="row align-items-center">
        <div class="col-md-8">
          <h5 class="fw-bold">${escapeHtml(o.nome_fantasia)}</h5>
          <div class="small"><strong>CNPJ:</strong> ${escapeHtml(o.cnpj)} · <strong>Razão:</strong> ${escapeHtml(o.razao_social || '—')}</div>
          <div class="small"><strong>Endereço:</strong> ${escapeHtml(o.logradouro || '')} ${escapeHtml(o.numero || '')}, ${escapeHtml(o.bairro || '')} — ${escapeHtml(o.cidade || '')}/${escapeHtml(o.uf || '')}</div>
          <div class="small"><strong>Responsável:</strong> ${escapeHtml(o.nome)} · ${escapeHtml(o.email)} · ${escapeHtml(o.telefone || '')}</div>
          <div class="text-muted small mt-1">Cadastrada em ${fmtData(o.criado_em)}</div>
        </div>
        <div class="col-md-4 text-end mt-2 mt-md-0">
          <a href="#admin-oficina?id=${o.usuario_id}" class="btn btn-outline-primary btn-sm mb-1"><i class="bi bi-eye"></i> Detalhes</a>
          <button class="btn btn-success btn-sm mb-1" onclick="aprovarOficina(${o.usuario_id})"><i class="bi bi-check"></i> Aprovar</button>
          <button class="btn btn-outline-danger btn-sm mb-1" onclick="rejeitarOficina(${o.usuario_id})"><i class="bi bi-x"></i> Rejeitar</button>
        </div>
      </div>
    </div>`).join('');

  el.innerHTML = `<h3 class="mb-4"><i class="bi bi-hourglass-split text-tm-primary"></i> Aprovações (${data.pendentes.length})</h3>${html}`;
}

/**
 * Solicita confirmação e envia requisição para aprovar o cadastro de uma oficina mecânica pendente,
 * recarregando a lista de aprovações em seguida.
 *
 * @param {number} id Identificador de usuário (`usuario_id`) da oficina a ser aprovada.
 * @returns {Promise<void>}
 */
async function aprovarOficina(id) {
  // confirm abre a caixa "OK/Cancelar" do navegador. Se aprovar der certo, mostra a mensagem (showToast)
  // e redesenha a lista; se der erro, o catch mostra a mensagem que veio do back-end (err.error).
  if (!confirm('Aprovar esta oficina?')) return;
  try {
    await api(`/admin/aprovar/${id}`, { method: 'POST' });
    showToast('Oficina aprovada!', 'success');
    await renderAdminPendentes(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

/**
 * Solicita o motivo via prompt e envia requisição para rejeitar o cadastro de uma oficina pendente,
 * atualizando a lista de pendências.
 *
 * @param {number} id Identificador de usuário (`usuario_id`) da oficina a ser rejeitada.
 * @returns {Promise<void>}
 */
async function rejeitarOficina(id) {
  const motivo = prompt('Motivo da rejeição:');
  if (motivo === null) return;
  try {
    await api(`/admin/rejeitar/${id}`, { method: 'POST', body: { motivo } });
    showToast('Oficina rejeitada.', 'warning');
    await renderAdminPendentes(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

// ─── OFICINA DETALHES ───────────────────────────────
/**
 * Renderiza a tela administrativa com os detalhes cadastrais, responsável, endereço, avaliações
 * e catálogo de serviços de uma oficina específica, permitindo aprová-la ou rejeitá-la quando pendente.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @param {URLSearchParams} params Parâmetros da rota contendo `id` (`usuario_id` da oficina).
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a oficina não seja encontrada (404).
 */
async function renderAdminOficina(el, params) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const id = params.get('id');
  const data = await api(`/admin/oficina/${id}`);
  const o = data.oficina;

  let servicosHtml = data.servicos.length > 0
    ? `<div class="row g-2">${data.servicos.map(s => `<div class="col-md-6"><div class="rounded-3 p-2" style="background:var(--tm-gray-50)"><strong class="small">${escapeHtml(s.nome)}</strong> · ${fmtMoney(s.preco)} · ${s.duracao_minutos}min</div></div>`).join('')}</div>`
    : '<p class="text-muted small">Nenhum serviço cadastrado.</p>';

  let acoesHtml = '';
  if (o.status_aprovacao === 'pendente') {
    acoesHtml = `<div class="d-flex gap-2 mt-3">
      <button class="btn btn-success" onclick="aprovarOficina(${o.usuario_id})"><i class="bi bi-check"></i> Aprovar</button>
      <button class="btn btn-outline-danger" onclick="rejeitarOficina(${o.usuario_id})"><i class="bi bi-x"></i> Rejeitar</button>
    </div>`;
  }

  el.innerHTML = `
    <div class="d-flex align-items-center gap-2 mb-3">
      <button class="btn btn-outline-secondary btn-sm" onclick="history.back()"><i class="bi bi-arrow-left"></i></button>
      <span class="small text-muted">Detalhes da Oficina</span>
    </div>
    <div class="card p-4">
      <div class="d-flex justify-content-between align-items-start flex-wrap">
        <div><h3 class="fw-bold">${escapeHtml(o.nome_fantasia)}</h3>${badgeStatus(o.status_aprovacao)}</div>
        <div class="text-end"><div class="estrelas">${parseFloat(o.nota_media||0).toFixed(1)} ★</div><small class="text-muted">${o.total_avaliacoes} avaliações</small></div>
      </div>
      <hr>
      <div class="row g-3">
        <div class="col-md-6">
          <h6 class="fw-bold">Dados da Empresa</h6>
          <p class="small mb-1"><strong>CNPJ:</strong> ${escapeHtml(o.cnpj)}</p>
          <p class="small mb-1"><strong>Razão Social:</strong> ${escapeHtml(o.razao_social || '—')}</p>
          <p class="small mb-1"><strong>Endereço:</strong> ${escapeHtml(o.logradouro||'')} ${escapeHtml(o.numero||'')}, ${escapeHtml(o.bairro||'')} — ${escapeHtml(o.cidade||'')}/${escapeHtml(o.uf||'')}</p>
          <p class="small mb-1"><strong>CEP:</strong> ${escapeHtml(o.cep||'')}</p>
        </div>
        <div class="col-md-6">
          <h6 class="fw-bold">Responsável</h6>
          <p class="small mb-1"><strong>Nome:</strong> ${escapeHtml(o.nome)}</p>
          <p class="small mb-1"><strong>E-mail:</strong> ${escapeHtml(o.email)}</p>
          <p class="small mb-1"><strong>Telefone:</strong> ${escapeHtml(o.telefone||'—')}</p>
          <p class="small mb-1"><strong>Cadastro:</strong> ${fmtData(o.criado_em)}</p>
        </div>
      </div>
      <hr>
      <h6 class="fw-bold">Serviços (${data.servicos.length})</h6>
      ${servicosHtml}
      ${acoesHtml}
    </div>`;
}

// ─── USUÁRIOS (com busca) ───────────────────────────
/**
 * Renderiza a tela de gestão de usuários da plataforma com abas de filtro por tipo (`Todos`, `Clientes`, `Oficinas`),
 * busca textual por nome/e-mail e seletor rápido para ativar, inativar ou bloquear contas.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @param {URLSearchParams} params Parâmetros de filtro opcionais (`tipo`, `busca`, `status`).
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a listagem `/admin/usuarios` falhe.
 */
async function renderAdminUsuarios(el, params) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const tipoFiltro = (params && params.get('tipo')) || '';
  const busca = (params && params.get('busca')) || '';
  const statusFiltro = (params && params.get('status')) || '';
  // encodeURIComponent protege o texto da busca para ir na URL (espaços, acentos, & ...).
  const url = `/admin/usuarios?tipo=${tipoFiltro}&busca=${encodeURIComponent(busca)}&status=${statusFiltro}`;
  const data = await api(url);

  const tabs = [
    { k: '', n: 'Todos' }, { k: 'cliente', n: 'Clientes' }, { k: 'oficina', n: 'Oficinas' }
  ].map(t => `<li class="nav-item"><a class="nav-link ${tipoFiltro === t.k ? 'active bg-tm-primary' : ''}" href="#admin-usuarios${t.k ? '?tipo=' + t.k : ''}">${t.n}</a></li>`).join('');

  let usersHtml = data.usuarios.map(u => `
    <tr style="cursor:pointer" onclick="navegarPara('admin-usuario', {id:'${u.id}'})">
      <td class="small">
        ${u.foto_url ? `<img src="${u.foto_url}" class="rounded-circle me-1" style="width:24px;height:24px;object-fit:cover">` : '<i class="bi bi-person-circle me-1"></i>'}
        ${escapeHtml(u.nome)}
      </td>
      <td class="small">${escapeHtml(u.email)}</td>
      <td><span class="badge bg-secondary">${u.tipo}</span></td>
      <td>${badgeStatus(u.status)}</td>
      <td class="small">${new Date(u.criado_em).toLocaleDateString('pt-BR')}</td>
      <td onclick="event.stopPropagation()">
        <select class="form-select form-select-sm d-inline-block w-auto" onchange="alterarStatusUsuario(${u.id}, this.value)">
          ${['ativo','inativo','bloqueado'].map(s => `<option value="${s}" ${u.status === s ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
      </td>
    </tr>`).join('');

  el.innerHTML = `
    <h3 class="mb-3"><i class="bi bi-people text-tm-primary"></i> Gestão de Usuários</h3>
    <ul class="nav nav-pills mb-3">${tabs}</ul>
    <div class="card p-3 mb-3">
      <form id="form-busca-usuarios" class="d-flex gap-2">
        <input type="text" id="busca-usuario-q" class="form-control" placeholder="Buscar por nome ou e-mail..." value="${escapeHtml(busca)}">
        <button class="btn btn-tm-primary"><i class="bi bi-search"></i></button>
      </form>
    </div>
    <div class="card p-3">
      <div class="table-responsive">
        <table class="table table-hover mb-0">
          <thead><tr><th>Nome</th><th>E-mail</th><th>Tipo</th><th>Status</th><th>Cadastro</th><th>Ação</th></tr></thead>
          <tbody>${usersHtml || '<tr><td colspan="6" class="text-center text-muted">Nenhum resultado</td></tr>'}</tbody>
        </table>
      </div>
      <div class="small text-muted mt-2">${data.usuarios.length} usuário(s) · Clique na linha para ver detalhes</div>
    </div>`;

  // e.preventDefault() impede o envio padrão do formulário (que recarregaria a página).
  // Em vez disso, a busca vai para a URL e o roteador redesenha a tela com o filtro.
  document.getElementById('form-busca-usuarios').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = document.getElementById('busca-usuario-q').value;
    navegarPara('admin-usuarios', { tipo: tipoFiltro, busca: q });
  });
}

/**
 * Atualiza o status de acesso de um usuário (`ativo`, `inativo` ou `bloqueado`) a partir do seletor
 * administrativo na tabela ou na ficha de detalhes do usuário.
 *
 * @param {number} id Identificador do usuário a ser alterado.
 * @param {string} status Novo status selecionado.
 * @returns {Promise<void>}
 */
async function alterarStatusUsuario(id, status) {
  try {
    await api(`/admin/usuarios/${id}/status`, { method: 'PUT', body: { status } });
    showToast('Status atualizado.', 'success');
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

// ─── DETALHE DO USUÁRIO ─────────────────────────────
/**
 * Renderiza a ficha detalhada de um usuário específico no painel administrativo, exibindo CPF, veículos,
 * agendamentos e avaliações realizadas (para clientes) ou dados empresariais, serviços e atendimentos (para oficinas).
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @param {URLSearchParams} params Parâmetros da rota contendo `id` do usuário.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso o usuário não exista (404).
 */
async function renderAdminUsuarioDetalhe(el, params) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const id = params.get('id');
  const data = await api(`/admin/usuario/${id}`);
  const u = data.user;
  const extra = data.extra;

  let conteudoExtra = '';
  if (u.tipo === 'cliente') {
    const veiculosHtml = (extra.veiculos || []).map(v =>
      `<span class="badge bg-light text-dark me-1 mb-1">${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} · ${escapeHtml(v.placa)}</span>`
    ).join('') || '<span class="text-muted small">Nenhum</span>';

    const agHtml = (extra.agendamentos || []).slice(0, 10).map(a => `
      <tr><td class="small">${fmtData(a.data_hora)}</td><td class="small">${escapeHtml(a.nome_fantasia)}</td><td class="small">${escapeHtml(a.servico)}</td><td>${badgeStatus(a.status)}</td></tr>
    `).join('');

    conteudoExtra = `
      <div class="row g-3">
        <div class="col-md-6"><div class="card p-3"><h6 class="fw-bold small">CPF</h6><p class="mb-0">${escapeHtml(extra.cpf || '—')}</p></div></div>
        <div class="col-md-6"><div class="card p-3"><h6 class="fw-bold small">Veículos</h6><div>${veiculosHtml}</div></div></div>
      </div>
      <div class="card p-3 mt-3">
        <h6 class="fw-bold small">Agendamentos (${(extra.agendamentos||[]).length})</h6>
        ${agHtml ? `<table class="table table-sm mb-0"><thead><tr><th>Data</th><th>Oficina</th><th>Serviço</th><th>Status</th></tr></thead><tbody>${agHtml}</tbody></table>` : '<p class="text-muted small mb-0">Nenhum</p>'}
      </div>
      ${(extra.avaliacoes||[]).length ? `<div class="card p-3 mt-3"><h6 class="fw-bold small">Avaliações feitas (${extra.avaliacoes.length})</h6>${extra.avaliacoes.map(a => `<div class="small"><span class="estrelas">${'★'.repeat(a.qtd_estrelas)}</span> ${escapeHtml(a.nome_fantasia)}</div>`).join('')}</div>` : ''}`;
  } else if (u.tipo === 'oficina' && extra.oficina) {
    const o = extra.oficina;
    const agHtml = (extra.agendamentos || []).slice(0, 10).map(a => `
      <tr><td class="small">${fmtData(a.data_hora)}</td><td class="small">${escapeHtml(a.cliente_nome)}</td><td class="small">${escapeHtml(a.servico)}</td><td>${badgeStatus(a.status)}</td></tr>
    `).join('');

    conteudoExtra = `
      <div class="card p-3"><h6 class="fw-bold small">Dados da Oficina</h6>
        <p class="small mb-1"><strong>${escapeHtml(o.nome_fantasia)}</strong> · CNPJ: ${escapeHtml(o.cnpj)}</p>
        <p class="small mb-1">${escapeHtml(o.logradouro||'')} ${escapeHtml(o.numero||'')}, ${escapeHtml(o.bairro||'')} — ${escapeHtml(o.cidade||'')}/${escapeHtml(o.uf||'')}</p>
        <p class="small mb-0">Nota: <span class="estrelas">${parseFloat(o.nota_media||0).toFixed(1)} ★</span> (${o.total_avaliacoes} avaliações) · Status: ${badgeStatus(o.status_aprovacao)}</p>
      </div>
      <div class="card p-3 mt-3">
        <h6 class="fw-bold small">Serviços (${(extra.servicos||[]).length})</h6>
        ${(extra.servicos||[]).map(s => `<span class="badge bg-light text-dark me-1 mb-1">${escapeHtml(s.nome)} · ${escapeHtml(s.categoria)}</span>`).join('') || '<span class="text-muted small">Nenhum</span>'}
      </div>
      <div class="card p-3 mt-3">
        <h6 class="fw-bold small">Agendamentos (${(extra.agendamentos||[]).length})</h6>
        ${agHtml ? `<table class="table table-sm mb-0"><thead><tr><th>Data</th><th>Cliente</th><th>Serviço</th><th>Status</th></tr></thead><tbody>${agHtml}</tbody></table>` : '<p class="text-muted small mb-0">Nenhum</p>'}
      </div>`;
  }

  el.innerHTML = `
    <div class="d-flex align-items-center gap-2 mb-3">
      <button class="btn btn-outline-secondary btn-sm" onclick="history.back()"><i class="bi bi-arrow-left"></i></button>
      <span class="small text-muted">Detalhes do Usuário</span>
    </div>
    <div class="card p-4 mb-3">
      <div class="d-flex align-items-center gap-3">
        <div class="rounded-circle overflow-hidden d-flex align-items-center justify-content-center" style="width:64px;height:64px;background:var(--tm-primary-50)">
          ${u.foto_url ? `<img src="${u.foto_url}" style="width:100%;height:100%;object-fit:cover">` : '<i class="bi bi-person-fill" style="font-size:2rem;color:var(--tm-primary)"></i>'}
        </div>
        <div class="flex-grow-1">
          <h4 class="fw-bold mb-0">${escapeHtml(u.nome)}</h4>
          <div class="small text-muted">${escapeHtml(u.email)} · ${escapeHtml(u.telefone || '—')}</div>
          <div>${badgeStatus(u.status)} <span class="badge bg-secondary ms-1">${u.tipo}</span></div>
        </div>
        <div>
          <select class="form-select form-select-sm" onchange="alterarStatusUsuario(${u.id}, this.value)">
            ${['ativo','inativo','bloqueado'].map(s => `<option value="${s}" ${u.status === s ? 'selected' : ''}>${s}</option>`).join('')}
          </select>
        </div>
      </div>
      <div class="small text-muted mt-2">Cadastrado em ${fmtData(u.criado_em)}</div>
    </div>
    ${conteudoExtra}`;
}

// ─── RANKING DE OFICINAS ────────────────────────────
/**
 * Renderiza o comparativo de desempenho das oficinas aprovadas na plataforma em duas tabelas:
 * classificação por nota média de avaliação e classificação por volume de agendamentos/receita.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta `/admin/ranking` falhe.
 */
async function renderAdminRanking(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/admin/ranking');

  const porNotaHtml = data.por_nota.map((o, i) => `
    <tr onclick="navegarPara('admin-oficina', {id:'${o.usuario_id}'})" style="cursor:pointer">
      <td><span class="fw-bold">${i+1}º</span></td>
      <td>${escapeHtml(o.nome_fantasia)}</td>
      <td><span class="estrelas">${parseFloat(o.nota_media).toFixed(1)} ★</span></td>
      <td>${o.total_avaliacoes}</td>
      <td class="small text-muted">${escapeHtml(o.cidade||'')}/${escapeHtml(o.uf||'')}</td>
    </tr>`).join('');

  const porVolumeHtml = data.por_volume.map((o, i) => `
    <tr onclick="navegarPara('admin-oficina', {id:'${o.usuario_id}'})" style="cursor:pointer">
      <td><span class="fw-bold">${i+1}º</span></td>
      <td>${escapeHtml(o.nome_fantasia)}</td>
      <td>${o.total_agendamentos}</td>
      <td class="text-success">${o.concluidos}</td>
      <td class="fw-bold">${fmtMoney(o.receita)}</td>
    </tr>`).join('');

  el.innerHTML = `
    <h3 class="mb-4"><i class="bi bi-trophy text-warning"></i> Ranking de Oficinas</h3>
    <div class="row g-3">
      <div class="col-lg-6">
        <div class="card p-4">
          <h6 class="fw-bold mb-3"><i class="bi bi-star-fill text-warning"></i> Por Avaliação</h6>
          <div class="table-responsive">
            <table class="table table-sm table-hover">
              <thead><tr><th>#</th><th>Oficina</th><th>Nota</th><th>Avaliações</th><th>Local</th></tr></thead>
              <tbody>${porNotaHtml || '<tr><td colspan="5" class="text-muted text-center">Sem dados</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </div>
      <div class="col-lg-6">
        <div class="card p-4">
          <h6 class="fw-bold mb-3"><i class="bi bi-graph-up-arrow text-tm-primary"></i> Por Volume</h6>
          <div class="table-responsive">
            <table class="table table-sm table-hover">
              <thead><tr><th>#</th><th>Oficina</th><th>Agendamentos</th><th>Concluídos</th><th>Receita</th></tr></thead>
              <tbody>${porVolumeHtml || '<tr><td colspan="5" class="text-muted text-center">Sem dados</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      </div>
    </div>`;
}

// ─── MODERAÇÃO DE AVALIAÇÕES ────────────────────────
/**
 * Renderiza o painel administrativo de moderação de avaliações, listando notas e comentários
 * enviados por clientes e permitindo ocultar avaliações inadequadas ou restaurá-las.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @returns {Promise<void>}
 * @throws {Error|Object} Propaga erro caso a consulta `/admin/avaliacoes` falhe.
 */
async function renderAdminAvaliacoes(el) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/admin/avaliacoes');

  const avalsHtml = data.avaliacoes.map(a => `
    <div class="card p-3 mb-2 ${a.ocultada ? 'opacity-50' : ''}">
      <div class="d-flex justify-content-between align-items-start">
        <div>
          <div class="d-flex align-items-center gap-2 mb-1">
            <span class="estrelas">${'★'.repeat(a.qtd_estrelas)}${'☆'.repeat(5-a.qtd_estrelas)}</span>
            <strong class="small">${escapeHtml(a.cliente_nome)}</strong>
            <span class="small text-muted">→</span>
            <span class="small fw-medium">${escapeHtml(a.nome_fantasia)}</span>
          </div>
          ${a.comentario ? `<p class="mb-0 small">"${escapeHtml(a.comentario)}"</p>` : '<p class="mb-0 small text-muted"><em>Sem comentário</em></p>'}
          <small class="text-muted">${new Date(a.criado_em).toLocaleDateString('pt-BR')}</small>
          ${a.ocultada ? ' <span class="badge bg-danger">Ocultada</span>' : ''}
        </div>
        <div>
          ${a.ocultada
            ? `<button class="btn btn-sm btn-outline-success" onclick="restaurarAvaliacao(${a.id})"><i class="bi bi-eye"></i> Restaurar</button>`
            : `<button class="btn btn-sm btn-outline-danger" onclick="ocultarAvaliacao(${a.id})"><i class="bi bi-eye-slash"></i> Ocultar</button>`}
        </div>
      </div>
    </div>`).join('');

  const ocultadas = data.avaliacoes.filter(a => a.ocultada).length;

  el.innerHTML = `
    <h3 class="mb-4"><i class="bi bi-chat-square-quote text-tm-primary"></i> Moderação de Avaliações</h3>
    <div class="d-flex justify-content-between align-items-center mb-3">
      <span class="text-muted small">${data.avaliacoes.length} avaliação(ões) · ${ocultadas} ocultada(s)</span>
    </div>
    ${avalsHtml || '<div class="empty-state"><i class="bi bi-chat-square-text"></i><p>Nenhuma avaliação</p></div>'}`;
}

/**
 * Solicita confirmação e oculta uma avaliação da exibição pública da oficina,
 * recarregando a lista de moderação após o recálculo da nota média no backend.
 *
 * @param {number} id Identificador da avaliação a ser ocultada.
 * @returns {Promise<void>}
 */
async function ocultarAvaliacao(id) {
  if (!confirm('Ocultar esta avaliação? Ela não aparecerá mais para os clientes.')) return;
  try {
    await api(`/admin/avaliacoes/${id}/ocultar`, { method: 'POST', body: {} });
    showToast('Avaliação ocultada.', 'info');
    await renderAdminAvaliacoes(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

/**
 * Restaura a visibilidade pública de uma avaliação previamente ocultada e atualiza a tela de moderação.
 *
 * @param {number} id Identificador da avaliação a ser restaurada.
 * @returns {Promise<void>}
 */
async function restaurarAvaliacao(id) {
  try {
    await api(`/admin/avaliacoes/${id}/restaurar`, { method: 'POST', body: {} });
    showToast('Avaliação restaurada.', 'success');
    await renderAdminAvaliacoes(document.getElementById('app-content'));
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

// ─── NOTIFICAÇÕES DO ADMIN ──────────────────────────
/**
 * Renderiza a central de notificações do administrador (como alertas de cadastro de novas oficinas)
 * e marca automaticamente as notificações pendentes como lidas ao abrir a página.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @returns {Promise<void>}
 */
async function renderAdminNotificacoes(el) {
  el.innerHTML = '<div class="loading">Carregando notificações...</div>';

  try {
    const data = await api('/admin/notificacoes');

    if (data.nao_lidas > 0) {
      api('/admin/notificacoes/ler', { method: 'POST', body: {} }).then(() => checkNotifBadgeAdmin());
    }

    if (!data.notificacoes.length) {
      el.innerHTML = `
        <h5 class="fw-bold mb-4"><i class="bi bi-bell text-tm-primary"></i> Notificações</h5>
        <div class="empty-state">
          <i class="bi bi-bell-slash"></i>
          <p>Nenhuma notificação</p>
          <small class="text-muted">Você será notificado quando novas oficinas se cadastrarem.</small>
        </div>`;
      return;
    }

    const iconesTipo = {
      nova_oficina: { icon: 'bi-building-fill-add', color: 'var(--tm-accent)' },
      novo_usuario: { icon: 'bi-person-plus-fill', color: 'var(--tm-primary)' }
    };

    const notifHtml = data.notificacoes.map(n => {
      const icone = iconesTipo[n.tipo] || { icon: 'bi-info-circle-fill', color: 'var(--tm-primary)' };
      const agora = new Date();
      const data_notif = new Date(n.criado_em);
      const diff = Math.floor((agora - data_notif) / 1000);
      let tempo = '';
      if (diff < 60) tempo = 'Agora';
      else if (diff < 3600) tempo = Math.floor(diff / 60) + ' min';
      else if (diff < 86400) tempo = Math.floor(diff / 3600) + 'h';
      else if (diff < 604800) tempo = Math.floor(diff / 86400) + 'd';
      else tempo = data_notif.toLocaleDateString('pt-BR');

      return `
      <div class="card p-3 mb-2 ${n.lida ? 'opacity-75' : ''}" style="${!n.lida ? 'border-left:3px solid ' + icone.color : ''}">
        <div class="d-flex gap-3 align-items-start">
          <i class="bi ${icone.icon}" style="font-size:1.3rem;color:${icone.color};margin-top:2px"></i>
          <div class="flex-grow-1">
            <div class="d-flex justify-content-between align-items-center">
              <strong class="small">${escapeHtml(n.titulo)}</strong>
              <small class="text-muted">${tempo}</small>
            </div>
            <p class="mb-0 small text-muted">${escapeHtml(n.mensagem)}</p>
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
