/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * Telas do perfil cliente: início, busca de oficinas, detalhes da oficina, assistente de agendamento
 * em 4 passos, meus agendamentos, veículos, avaliação, histórico, favoritos, notificações e comprovante.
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
 * Telas do perfil Cliente: início, busca de oficinas, página da oficina, assistente de agendamento
 * em 4 passos (serviços, data e horário, veículo e confirmação), Meus Agendamentos, veículos, avaliação,
 * histórico, favoritos, notificações e comprovante.
 */
// ═══════════════════════════════════════════
// Cliente Pages — Redesigned UX v2.0
// ═══════════════════════════════════════════

// Geolocalização
let userLocation = { lat: null, lng: null };
// Resultado do último pedido de localização: 'ativa', 'negada' (o usuário recusou), 'indisponivel' ou 'sem_resposta'
let situacaoLocalizacao = null;
// Redesenha a tela atual quando a localização chega depois do prazo de espera
// (ex.: cliente recém-cadastrado que demora a responder ao pedido de permissão do navegador)
let aoReceberLocalizacaoTardia = null;

/**
 * Obtém a posição geográfica atual do cliente via Geolocation API do navegador para priorizar oficinas próximas.
 * Não deixa a tela presa no "carregando": se o navegador não responder em 8 segundos (pedido de permissão
 * ainda aberto), segue sem localização; se ela chegar depois, chama `aoReceberLocalizacaoTardia`.
 *
 * @returns {Promise<{lat: number|null, lng: number|null}|null>} Coordenadas capturadas do usuário ou `null` caso indisponível/negado.
 */
function obterLocalizacao() {
  // Promise representa um resultado que chega depois. O navegador pergunta ao usuário se pode usar a
  // localização; a Promise termina (resolve) com a posição, ou com null se ele negar ou não responder em 8 segundos.
  return new Promise((resolve) => {
    if (!navigator.geolocation) { situacaoLocalizacao = 'indisponivel'; resolve(null); return; }
    let respondido = false;
    const responder = (valor) => { if (!respondido) { respondido = true; resolve(valor); } };
    const espera = setTimeout(() => { situacaoLocalizacao = 'sem_resposta'; responder(null); }, 8000);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        clearTimeout(espera);
        userLocation.lat = pos.coords.latitude;
        userLocation.lng = pos.coords.longitude;
        situacaoLocalizacao = 'ativa';
        if (respondido && aoReceberLocalizacaoTardia) aoReceberLocalizacaoTardia();
        responder(userLocation);
      },
      (erro) => {
        clearTimeout(espera);
        situacaoLocalizacao = erro && erro.code === 1 ? 'negada' : 'indisponivel';
        responder(null);
      },
      { timeout: 5000 }
    );
  });
}

/**
 * Calcula a distância linear em quilômetros entre as coordenadas do cliente e da oficina utilizando a fórmula de Haversine.
 *
 * @param {number|null} lat1 - Latitude de origem (cliente).
 * @param {number|null} lng1 - Longitude de origem (cliente).
 * @param {number|null} lat2 - Latitude de destino (oficina).
 * @param {number|null} lng2 - Longitude de destino (oficina).
 * @returns {number|null} Distância calculada em quilômetros ou `null` se alguma coordenada estiver ausente.
 */
function calcularDistanciaKm(lat1, lng1, lat2, lng2) {
  if (!lat1 || !lng1 || !lat2 || !lng2) return null;
  // Fórmula de Haversine considerando o raio médio da Terra (6371 km)
  // Math.PI/180 converte graus em radianos, a unidade que seno e cosseno usam.
  const R = 6371, dLat = (lat2-lat1)*Math.PI/180, dLng = (lng2-lng1)*Math.PI/180;
  const a = Math.sin(dLat/2)**2 + Math.cos(lat1*Math.PI/180)*Math.cos(lat2*Math.PI/180)*Math.sin(dLng/2)**2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

/**
 * Formata a distância em quilômetros ou metros em uma badge HTML para exibição nos cards de oficina.
 *
 * @param {number|null} km - Distância em quilômetros.
 * @returns {string} Marcação HTML da tag de distância ou string vazia se nula.
 */
function fmtDistancia(km) {
  if (km === null) return '';
  if (km < 1) return `<span class="dist-tag"><i class="bi bi-geo-alt-fill"></i>${Math.round(km*1000)}m</span>`;
  return `<span class="dist-tag"><i class="bi bi-geo-alt-fill"></i>${km.toFixed(1)} km</span>`;
}

// Ícones por categoria
/**
 * Resolve a classe de ícone do Bootstrap Icons correspondente à categoria de serviço automotivo.
 *
 * @param {string} cat - Nome da categoria de serviço automotivo.
 * @returns {string} Classe CSS do ícone Bootstrap Icons.
 */
function catIcon(cat) {
  const icons = {
    'Scanner / Diagnóstico': 'bi-tools', 'Diagnóstico': 'bi-tools', 'Manutenção Preventiva': 'bi-wrench', 'Suspensão': 'bi-arrows-expand',
    'Freios': 'bi-disc', 'Pneus': 'bi-circle', 'Elétrica': 'bi-lightning',
    'Climatização': 'bi-snow'
  };
  return icons[cat] || 'bi-tools';
}

/**
 * Normaliza e filtra a lista de categorias vindas da API para exibição na vitrine do cliente,
 * unificando categorias de diagnóstico sob "Scanner / Diagnóstico".
 *
 * @param {Array<{categoria: string}>} categorias - Lista bruta de objetos de categoria retornada pelo backend.
 * @returns {Array<string>} Lista de nomes de categorias únicos prontos para exibição.
 */
function categoriasParaExibicao(categorias) {
  const categoriasVisiveis = categorias
    .map(c => c.categoria)
    .filter(categoria => categoria && categoria !== 'Manutenção Preventiva' && categoria !== 'Diagnóstico');
  categoriasVisiveis.push('Scanner / Diagnóstico');
  return [...new Set(categoriasVisiveis)];
}

// ─── HOME ───────────────────────────────────────────
/**
 * Renderiza a página inicial (Home) do cliente com busca rápida, atalhos de categorias de serviço
 * e vitrine de oficinas próximas (quando GPS ativo) ou em destaque.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a chamada à API `/cliente/home` falhe.
 */
async function renderClienteHome(el) {
  // Mostra o aviso de carregamento e espera a localização (ou a recusa) antes de buscar as oficinas:
  // com ela, a lista vem ordenada por distância.
  el.innerHTML = '<div class="loading">Preparando sua experiência...</div>';
  await obterLocalizacao();

  let url = '/cliente/home';
  if (userLocation.lat) url += `?lat=${userLocation.lat}&lng=${userLocation.lng}`;
  const data = await api(url);
  const user = getUser();
  const firstName = user.nome.split(' ')[0];

  const categoriasHtml = categoriasParaExibicao(data.categorias).map(categoria => `
    <div class="col-4 col-md-2">
      <a href="#cliente-busca?categoria=${encodeURIComponent(categoria)}" class="text-decoration-none">
        <div class="categoria-card">
          <i class="bi ${catIcon(categoria)} categoria-icon"></i>
          <div class="mt-2 small fw-medium text-dark">${escapeHtml(categoria)}</div>
        </div>
      </a>
    </div>`).join('');

  const oficinasHtml = data.oficinas.map(o => {
    const dist = calcularDistanciaKm(userLocation.lat, userLocation.lng, o.latitude, o.longitude);
    return `
    <div class="col-md-6 col-lg-4">
      <a href="#cliente-oficina?id=${o.usuario_id}" class="text-decoration-none">
        <div class="card card-oficina p-3 h-100">
          <div class="d-flex justify-content-between align-items-start">
            <h6 class="text-tm-primary fw-bold mb-1">${escapeHtml(o.nome_fantasia)}</h6>
            ${dist !== null ? fmtDistancia(dist) : ''}
          </div>
          <div class="mb-2">${estrelas(o.nota_media, o.total_avaliacoes)}</div>
          <div class="text-muted small"><i class="bi bi-geo-alt"></i> ${escapeHtml(o.bairro || '')}, ${escapeHtml(o.cidade || '')}</div>
        </div>
      </a>
    </div>`;
  }).join('');

  const locBadge = userLocation.lat
    ? '<span class="loc-badge active"><i class="bi bi-geo-alt-fill"></i> GPS ativo</span>'
    : '<span class="loc-badge inactive"><i class="bi bi-geo-alt"></i> Sem localização</span>';

  el.innerHTML = `
    <div class="hero">
      <div class="container">
        <h2>Olá, ${escapeHtml(firstName)} 👋</h2>
        <p>Encontre a oficina ideal para o seu veículo</p>
        <div class="search-glass mt-3">
          <form id="form-busca-home" class="d-flex gap-2">
            <input id="busca-home-q" class="form-control" placeholder="O que você precisa? Ex: troca de óleo, alinhamento...">
            <button class="btn btn-tm-accent px-4"><i class="bi bi-search"></i></button>
          </form>
        </div>
      </div>
    </div>

    <div class="section-header mt-4">
      <h4>Serviços</h4>
      <a href="#cliente-busca" class="text-decoration-none small fw-medium">Ver todos <i class="bi bi-arrow-right"></i></a>
    </div>
    <div class="row g-2 g-md-3">${categoriasHtml}</div>

    <div class="section-header mt-4">
      <h4>${userLocation.lat ? 'Oficinas próximas' : 'Oficinas em destaque'}</h4>
      ${locBadge}
    </div>
    <div class="row g-3">${oficinasHtml}</div>`;

  document.getElementById('form-busca-home').addEventListener('submit', (e) => {
    e.preventDefault();
    navegarPara('cliente-busca', { q: document.getElementById('busca-home-q').value });
  });

  // Permissão concedida depois do prazo: troca "Oficinas em destaque" por "Oficinas próximas"
  aoReceberLocalizacaoTardia = userLocation.lat ? null : () => {
    aoReceberLocalizacaoTardia = null;
    if (currentPage === 'cliente-home') renderClienteHome(el).catch(() => {});
  };
}

// ─── BUSCA ──────────────────────────────────────────
/**
 * Renderiza a tela de busca avançada de oficinas com filtros combinados por termo livre,
 * categoria de serviço, cidade e ordenação geográfica por proximidade.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {URLSearchParams} params - Parâmetros da URL (`q`, `categoria`, `cidade`).
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta à API `/cliente/busca` falhe.
 */
async function renderClienteBusca(el, params) {
  el.innerHTML = '<div class="loading">Buscando oficinas...</div>';
  const q = params.get('q') || '', categoria = params.get('categoria') || '', cidade = params.get('cidade') || '';
  // Primeiro acesso (ex.: cliente recém-cadastrado, sem filtros): pede a localização para já listar por distância
  if (!userLocation.lat) await obterLocalizacao();
  const locQuery = userLocation.lat ? `&lat=${userLocation.lat}&lng=${userLocation.lng}` : '';

  const data = await api(`/cliente/busca?q=${encodeURIComponent(q)}&categoria=${encodeURIComponent(categoria)}&cidade=${encodeURIComponent(cidade)}${locQuery}`);
  const catOptions = categoriasParaExibicao(data.categorias)
    .map(c => `<option value="${escapeHtml(c)}" ${categoria === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');

  const oficinasHtml = data.oficinas.length === 0
    ? `<div class="empty-state"><i class="bi bi-search"></i><p>Nenhuma oficina encontrada.<br><small class="text-muted">Tente outros filtros.</small></p></div>`
    : data.oficinas.map(o => {
      const dist = calcularDistanciaKm(userLocation.lat, userLocation.lng, o.latitude, o.longitude);
      const servicos = o.servicos_preview && o.servicos_preview.length
        ? `<div class="mt-2 d-flex flex-wrap gap-1">${o.servicos_preview.map(s => `<span class="badge bg-light text-dark fw-normal" style="font-size:.7rem">${escapeHtml(s)}</span>`).join('')}</div>`
        : '';
      return `
      <div class="col-md-6 col-lg-4">
        <a href="#cliente-oficina?id=${o.usuario_id}" class="text-decoration-none">
          <div class="card card-oficina p-3 h-100">
            <div class="d-flex justify-content-between align-items-start">
              <h6 class="text-tm-primary fw-bold mb-1">${escapeHtml(o.nome_fantasia)}</h6>
              ${dist !== null ? fmtDistancia(dist) : ''}
            </div>
            <div class="mb-1">${estrelas(o.nota_media, o.total_avaliacoes)}</div>
            <div class="text-muted small"><i class="bi bi-geo-alt"></i> ${escapeHtml(o.bairro||'')}, ${escapeHtml(o.cidade||'')}/${escapeHtml(o.uf||'')}</div>
            ${o.telefone ? `<div class="text-muted small"><i class="bi bi-telephone"></i> ${escapeHtml(o.telefone)}</div>` : ''}
            ${servicos}
            <div class="mt-2 pt-2" style="border-top:1px solid var(--tm-gray-100)">
              <span class="btn btn-sm btn-tm-accent w-100"><i class="bi bi-calendar-plus"></i> Ver detalhes e agendar</span>
            </div>
          </div>
        </a>
      </div>`;
    }).join('');

  el.innerHTML = `
    <div class="d-flex align-items-center gap-2 mb-3">
      <a href="#cliente-home" class="btn btn-outline-secondary btn-sm"><i class="bi bi-arrow-left"></i></a>
      <h5 class="mb-0 fw-bold">Buscar Oficinas</h5>
    </div>
    <div class="card p-3 mb-4">
      <form id="form-busca" class="row g-2 align-items-end">
        <div class="col-md-4"><label class="form-label">Serviço ou oficina</label>
          <input id="busca-q" value="${escapeHtml(q)}" class="form-control" placeholder="Ex: troca de óleo"></div>
        <div class="col-md-3"><label class="form-label">Categoria</label>
          <select id="busca-cat" class="form-select"><option value="">Todas</option>${catOptions}</select></div>
        <div class="col-md-3"><label class="form-label">Cidade</label>
          <input id="busca-cidade" value="${escapeHtml(cidade)}" class="form-control" placeholder="Brasília"></div>
        <div class="col-md-2"><button class="btn btn-tm-primary w-100"><i class="bi bi-search"></i> Filtrar</button></div>
      </form>
    </div>
    ${userLocation.lat ? '' : `
    <div class="alert alert-warning d-flex flex-wrap align-items-center gap-2 py-2 mb-3" role="status">
      <i class="bi bi-geo-alt"></i>
      <span class="flex-grow-1">Ative a localização para ver as oficinas mais próximas</span>
      <button type="button" class="btn btn-sm btn-outline-dark" id="btn-ativar-localizacao"><i class="bi bi-crosshair"></i> Usar minha localização</button>
    </div>`}
    <p class="text-muted small mb-3">${data.oficinas.length} resultado(s) ${userLocation.lat ? '· ordenados por proximidade' : ''}</p>
    <div class="row g-3">${oficinasHtml}</div>`;

  document.getElementById('form-busca').addEventListener('submit', (e) => {
    e.preventDefault();
    navegarPara('cliente-busca', { q: document.getElementById('busca-q').value, categoria: document.getElementById('busca-cat').value, cidade: document.getElementById('busca-cidade').value });
  });

  // Sem localização: a lista fica na ordem normal (nota) e é refeita por distância assim que a localização chegar
  const refazerBusca = () => renderClienteBusca(el, params).catch(err => showToast(err.error || 'Erro ao buscar oficinas', 'error'));
  aoReceberLocalizacaoTardia = userLocation.lat ? null : () => {
    aoReceberLocalizacaoTardia = null;
    if (currentPage === 'cliente-busca') refazerBusca();
  };
  document.getElementById('btn-ativar-localizacao')?.addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    await obterLocalizacao();
    if (userLocation.lat) { refazerBusca(); return; }
    btn.disabled = false;
    showToast(situacaoLocalizacao === 'negada'
      ? 'A localização está bloqueada para este site. Libere o acesso nas configurações do navegador e tente de novo.'
      : 'Não foi possível obter sua localização.', 'warning');
  });
}

// ─── DETALHES DA OFICINA ────────────────────────────
/**
 * Renderiza o perfil público da oficina para o cliente, exibindo catálogo de serviços,
 * horários de funcionamento, mapa interativo, controle de favorito e modal de avaliações.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {URLSearchParams} params - Parâmetros de rota contendo `id` da oficina.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a busca dos dados da oficina (`/cliente/oficina/:id`) falhe.
 */
async function renderClienteOficina(el, params) {
  el.innerHTML = '<div class="loading">Carregando detalhes...</div>';
  const id = params.get('id');
  const data = await api(`/cliente/oficina/${id}`);
  const o = data.oficina;
  const dias = ['Domingo','Segunda','Terça','Quarta','Quinta','Sexta','Sábado'];
  const dist = calcularDistanciaKm(userLocation.lat, userLocation.lng, o.latitude, o.longitude);

  const servicosHtml = data.servicos.map(s => {
    let preco = s.preco_modalidade==='fixo' ? fmtMoney(s.preco) : s.preco_modalidade==='a_partir_de' ? 'A partir de '+fmtMoney(s.preco) : 'Sob orçamento';
    return `<div class="col-md-6"><div class="p-3 rounded-3" style="background:var(--tm-gray-50);border:1px solid var(--tm-gray-200)">
      <div class="d-flex justify-content-between align-items-start">
        <strong class="small">${escapeHtml(s.servico_nome)}</strong>
        <span class="badge bg-primary bg-opacity-10 text-primary">${preco}</span>
      </div>
      <div class="small text-muted mt-1"><i class="bi bi-clock"></i> ~${s.duracao_minutos} min · ${escapeHtml(s.categoria)}</div>
    </div></div>`;
  }).join('');

  const dispHtml = data.disponibilidade.map(d =>
    `<div class="d-flex justify-content-between py-1 border-bottom" style="border-color:var(--tm-gray-100)!important">
      <span class="small fw-medium">${dias[d.dia_semana]}</span>
      <span class="small text-muted">${d.hora_inicio.substring(0,5)} — ${d.hora_fim.substring(0,5)}</span>
    </div>`
  ).join('');

  // Mini mapa - usa OpenStreetMap embed que abre no Google Maps ao clicar
  const hasCoords = o.latitude && o.longitude;
  const googleMapsUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${o.latitude},${o.longitude}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(o.logradouro + ' ' + o.numero + ' ' + o.bairro + ' ' + o.cidade + ' ' + o.uf)}`;
  const miniMapHtml = hasCoords
    ? `<div class="card p-0 overflow-hidden mb-3 mini-map-container">
        <a href="${googleMapsUrl}" target="_blank" rel="noopener" title="Abrir no Google Maps" class="d-block position-relative">
          <iframe
            src="https://www.openstreetmap.org/export/embed.html?bbox=${o.longitude-0.005},${o.latitude-0.003},${o.longitude+0.005},${o.latitude+0.003}&layer=mapnik&marker=${o.latitude},${o.longitude}"
            style="width:100%;height:200px;border:none;pointer-events:none;">
          </iframe>
          <div class="mini-map-overlay">
            <i class="bi bi-box-arrow-up-right"></i> Abrir no Google Maps
          </div>
        </a>
      </div>`
    : `<div class="card p-3 mb-3 text-center">
        <a href="${googleMapsUrl}" target="_blank" rel="noopener" class="text-decoration-none">
          <i class="bi bi-geo-alt-fill text-tm-primary" style="font-size:2rem"></i>
          <div class="small fw-medium mt-1">Ver localização no Google Maps</div>
          <div class="small text-muted">${escapeHtml(o.logradouro)} ${escapeHtml(o.numero)}, ${escapeHtml(o.bairro)}</div>
        </a>
      </div>`;

  // Avaliações preview (máximo 3 na página, com botão para ver todas)
  const avalsPreview = data.avaliacoes.slice(0, 3).map(a => `
    <div class="p-3 rounded-3 mb-2" style="background:var(--tm-gray-50)">
      <div class="d-flex justify-content-between align-items-center mb-1">
        <span class="estrelas">${'★'.repeat(a.qtd_estrelas)}${'☆'.repeat(5-a.qtd_estrelas)}</span>
        <small class="text-muted">${new Date(a.criado_em).toLocaleDateString('pt-BR')}</small>
      </div>
      ${a.comentario ? `<p class="mb-1 small">"${escapeHtml(a.comentario)}"</p>` : ''}
      <small class="text-muted fw-medium">— ${escapeHtml(a.cliente_nome)}</small>
    </div>`).join('');

  const avalsSection = data.avaliacoes.length > 0
    ? `<div class="card p-4 mt-3">
        <div class="d-flex justify-content-between align-items-center mb-3">
          <h6 class="fw-bold mb-0"><i class="bi bi-chat-quote text-tm-primary"></i> Avaliações</h6>
          <button class="btn btn-sm btn-outline-primary" id="btn-ver-avaliacoes">
            <i class="bi bi-star"></i> Ver todas (${o.total_avaliacoes})
          </button>
        </div>
        <div id="avaliacoes-container">${avalsPreview}</div>
      </div>`
    : '';

  // Estrelas clicáveis no header
  const estrelasHtml = `<span class="estrelas-clicaveis" id="estrelas-header" style="cursor:pointer" title="Clique para ver avaliações">
    ${'★'.repeat(Math.round(o.nota_media))}${'☆'.repeat(5 - Math.round(o.nota_media))}
    <span class="text-muted ms-1">${parseFloat(o.nota_media || 0).toFixed(1)} (${o.total_avaliacoes || 0})</span>
  </span>`;

  el.innerHTML = `
    <div class="d-flex align-items-center gap-2 mb-3">
      <a href="#cliente-busca" class="btn btn-outline-secondary btn-sm"><i class="bi bi-arrow-left"></i></a>
      <span class="small text-muted">Detalhes da oficina</span>
    </div>
    <div class="card p-4 mb-3">
      <div class="d-flex justify-content-between align-items-start flex-wrap gap-3">
        <div>
          <h4 class="text-tm-primary fw-bold mb-1">${escapeHtml(o.nome_fantasia)}</h4>
          <div class="d-flex align-items-center gap-2 mb-2">
            ${estrelasHtml}
            ${dist !== null ? fmtDistancia(dist) : ''}
          </div>
          <div class="text-muted small mb-1"><i class="bi bi-geo-alt"></i> ${escapeHtml(o.logradouro)} ${escapeHtml(o.numero)}, ${escapeHtml(o.bairro)} — ${escapeHtml(o.cidade)}/${escapeHtml(o.uf)}</div>
          ${o.telefone ? `<div class="text-muted small"><i class="bi bi-telephone"></i> ${escapeHtml(o.telefone)}</div>` : ''}
        </div>
        <div class="d-flex gap-2">
          <button id="btn-favoritar" class="btn btn-outline-danger btn-lg" title="Favoritar">
            <i class="bi bi-heart"></i>
          </button>
          <a href="#cliente-agendar?oficina_id=${id}" class="btn btn-tm-accent btn-lg">
            <i class="bi bi-calendar-plus"></i> Agendar
          </a>
        </div>
      </div>
    </div>

    <div class="row g-3">
      <div class="col-lg-8">
        <div class="card p-4">
          <h6 class="fw-bold mb-3"><i class="bi bi-tools text-tm-primary"></i> Serviços oferecidos</h6>
          <div class="row g-2">${servicosHtml}</div>
        </div>
        ${avalsSection}
      </div>
      <div class="col-lg-4">
        ${miniMapHtml}
        <div class="card p-4">
          <h6 class="fw-bold mb-3"><i class="bi bi-clock text-tm-primary"></i> Horários</h6>
          ${dispHtml}
        </div>
      </div>
    </div>

    <!-- Modal de todas as avaliações -->
    <div class="modal fade" id="modal-avaliacoes" tabindex="-1">
      <div class="modal-dialog modal-dialog-scrollable modal-lg">
        <div class="modal-content">
          <div class="modal-header">
            <h5 class="modal-title fw-bold"><i class="bi bi-star-fill text-warning"></i> Avaliações — ${escapeHtml(o.nome_fantasia)}</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body" id="modal-avaliacoes-body">
            <div class="loading">Carregando avaliações...</div>
          </div>
        </div>
      </div>
    </div>`;

  // Event: clicar nas estrelas ou botão "Ver todas" abre modal com todas as avaliações
  /**
   * Abre o modal de avaliações e carrega do backend o histórico completo de feedbacks da oficina.
   *
   * @returns {Promise<void>}
   * @throws {Error} Tratado internamente exibindo alerta visual caso `/cliente/oficina/:id/avaliacoes` falhe.
   */
  async function abrirAvaliacoes() {
    const modal = new bootstrap.Modal(document.getElementById('modal-avaliacoes'));
    modal.show();
    const body = document.getElementById('modal-avaliacoes-body');
    try {
      const resp = await api(`/cliente/oficina/${id}/avaliacoes`);
      if (!resp.avaliacoes.length) {
        body.innerHTML = '<div class="empty-state"><i class="bi bi-chat-square-text"></i><p>Nenhuma avaliação ainda</p></div>';
        return;
      }
      const mediaHtml = `
        <div class="text-center mb-4 p-3 rounded-3" style="background:var(--tm-primary-50)">
          <div style="font-size:2.5rem;letter-spacing:2px" class="estrelas">${'★'.repeat(Math.round(o.nota_media))}${'☆'.repeat(5-Math.round(o.nota_media))}</div>
          <div class="fw-bold fs-4">${parseFloat(o.nota_media||0).toFixed(1)} / 5.0</div>
          <div class="text-muted small">${o.total_avaliacoes} avaliação(ões)</div>
        </div>`;
      const listaHtml = resp.avaliacoes.map(a => `
        <div class="p-3 rounded-3 mb-2" style="background:var(--tm-gray-50)">
          <div class="d-flex justify-content-between align-items-center mb-1">
            <div>
              <span class="estrelas">${'★'.repeat(a.qtd_estrelas)}${'☆'.repeat(5-a.qtd_estrelas)}</span>
              <strong class="ms-2 small">${escapeHtml(a.cliente_nome)}</strong>
            </div>
            <small class="text-muted">${new Date(a.criado_em).toLocaleDateString('pt-BR')}</small>
          </div>
          ${a.comentario ? `<p class="mb-0 small mt-1">"${escapeHtml(a.comentario)}"</p>` : '<p class="mb-0 small text-muted mt-1"><em>Sem comentário</em></p>'}
        </div>`).join('');
      body.innerHTML = mediaHtml + listaHtml;
    } catch (err) {
      body.innerHTML = '<div class="alert alert-danger">Erro ao carregar avaliações.</div>';
    }
  }

  document.getElementById('estrelas-header')?.addEventListener('click', abrirAvaliacoes);
  document.getElementById('btn-ver-avaliacoes')?.addEventListener('click', abrirAvaliacoes);

  // Favorite toggle
  const btnFav = document.getElementById('btn-favoritar');
  if (btnFav) {
    // Check if already favorited
    api(`/cliente/favorito/${id}`).then(data => {
      if (data.favoritado) {
        btnFav.innerHTML = '<i class="bi bi-heart-fill"></i>';
        btnFav.classList.add('btn-danger');
        btnFav.classList.remove('btn-outline-danger');
      }
    }).catch(() => {});

    btnFav.addEventListener('click', async () => {
      const isFav = btnFav.classList.contains('btn-danger');
      try {
        if (isFav) {
          await api(`/cliente/favoritos/${id}`, { method: 'DELETE' });
          btnFav.innerHTML = '<i class="bi bi-heart"></i>';
          btnFav.classList.remove('btn-danger');
          btnFav.classList.add('btn-outline-danger');
          showToast('Removido dos favoritos', 'info');
        } else {
          await api(`/cliente/favoritos/${id}`, { method: 'POST', body: {} });
          btnFav.innerHTML = '<i class="bi bi-heart-fill"></i>';
          btnFav.classList.add('btn-danger');
          btnFav.classList.remove('btn-outline-danger');
          showToast('Oficina favoritada! ❤️', 'success');
        }
      } catch (err) { showToast(err.error || 'Erro', 'error'); }
    });
  }
}

// ─── AGENDAMENTO WIZARD ─────────────────────────────
// Estado compartilhado entre as 4 etapas do wizard de agendamento (Serviço -> Agenda -> Veículo -> Confirmação)
let agendaState = { oficina_id: null, servico_ids: [], data: '', hora: '', veiculo_id: null };

/**
 * Controlador principal do wizard de agendamento em 4 passos do cliente.
 * Gerencia o cabeçalho de progresso e delega a renderização para a etapa ativa.
 *
 * @param {HTMLElement} el - Elemento container principal onde o wizard será renderizado.
 * @param {URLSearchParams} params - Parâmetros da URL contendo `oficina_id` e `passo` (1 a 4).
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a consulta aos dados da oficina (`/cliente/oficina/:id`) falhe.
 */
async function renderClienteAgendar(el, params) {
  const oficina_id = params.get('oficina_id') || agendaState.oficina_id;
  const passoPedido = parseInt(params.get('passo') || '1');
  agendaState.oficina_id = oficina_id;

  el.innerHTML = '<div class="loading">Carregando...</div>';
  // Promise.all faz as duas buscas ao mesmo tempo e espera as duas terminarem; é mais rápido que uma depois da outra.
  const [oData, vData] = await Promise.all([api(`/cliente/oficina/${oficina_id}`), api('/cliente/veiculos')]);
  const oficina = oData.oficina;
  const veiculos = vData.veiculos;
  // Veículo obrigatório: sem nenhum cadastrado, o assistente fica no passo 1 com a escolha do serviço bloqueada
  const passo = veiculos.length ? passoPedido : 1;

  const passos = [1,2,3,4].map((n, i) => {
    const titulos = ['Serviço','Agenda','Veículo','Confirmar'];
    return `<div class="passo ${passo < n ? 'inativo' : ''}"><div class="passo-num">${passo > n ? '<i class="bi bi-check"></i>' : n}</div><div class="passo-titulo">${titulos[i]}</div></div>`;
  }).join('');

  let content = '';
  if (passo === 1) content = await renderAgendarPasso1(oficina_id, oData.servicos, veiculos.length > 0);
  else if (passo === 2) content = await renderAgendarPasso2(oficina_id);
  else if (passo === 3) content = await renderAgendarPasso3(oficina_id, veiculos);
  else if (passo === 4) content = await renderAgendarPasso4(oficina_id, oficina, veiculos);

  el.innerHTML = `
    <div class="d-flex align-items-center gap-2 mb-3">
      <a href="#cliente-oficina?id=${oficina_id}" class="btn btn-outline-secondary btn-sm"><i class="bi bi-arrow-left"></i></a>
      <h5 class="mb-0 fw-bold">${escapeHtml(oficina.nome_fantasia)}</h5>
    </div>
    <div class="wizard-steps">${passos}</div>
    ${content}`;
}

/**
 * Gera o aviso exibido quando o cliente não tem veículo cadastrado, com o botão que leva ao cadastro
 * de veículo e, depois de salvar, volta para o agendamento desta oficina (`voltar_oficina`).
 *
 * @param {string|number} oficina_id - Identificador da oficina do agendamento em andamento.
 * @returns {string} HTML do alerta.
 */
function htmlAvisoSemVeiculo(oficina_id) {
  return `
    <div class="alert alert-warning d-flex flex-wrap align-items-center gap-3 mb-3" role="alert">
      <i class="bi bi-car-front fs-4"></i>
      <div class="flex-grow-1">
        <strong>Cadastre um veículo antes de agendar um serviço</strong>
        <div class="small">Depois do cadastro, você volta direto para este agendamento.</div>
      </div>
      <a href="#cliente-veiculos?voltar_oficina=${encodeURIComponent(oficina_id)}" class="btn btn-tm-primary btn-sm"><i class="bi bi-plus-circle"></i> Cadastrar veículo</a>
    </div>`;
}

/**
 * Renderiza o Passo 1 do wizard de agendamento: seleção múltipla de serviços oferecidos pela oficina.
 * Sem veículo cadastrado, os serviços aparecem bloqueados junto com o aviso para cadastrar um veículo.
 *
 * @param {string|number} oficina_id - Identificador da oficina escolhida.
 * @param {Array<Object>} servicos - Lista de serviços disponíveis na oficina com preço e duração.
 * @param {boolean} temVeiculo - Se o cliente já tem pelo menos um veículo cadastrado.
 * @returns {Promise<string>} HTML do passo 1 do wizard.
 */
async function renderAgendarPasso1(oficina_id, servicos, temVeiculo) {
  const html = servicos.map(s => {
    let preco = s.preco_modalidade==='fixo' ? fmtMoney(s.preco) : s.preco_modalidade==='a_partir_de' ? 'A partir de '+fmtMoney(s.preco) : 'Sob orçamento';
    const checked = temVeiculo && agendaState.servico_ids.includes(s.servico_id);
    return `<div class="col-md-6">
      <label class="servico-card border rounded p-3 d-flex align-items-start gap-3 w-100 ${checked?'selecionado':''} ${temVeiculo?'':'bloqueado'}">
        <input type="checkbox" class="servico-check form-check-input mt-1 flex-shrink-0" value="${s.servico_id}" ${checked?'checked':''} ${temVeiculo?'':'disabled'}>
        <div class="flex-grow-1">
          <strong>${escapeHtml(s.servico_nome)}</strong>
          <div class="d-flex justify-content-between align-items-center mt-1">
            <span class="small text-muted"><i class="bi bi-clock"></i> ${s.duracao_minutos} min</span>
            <span class="small fw-semibold text-tm-primary">${preco}</span>
          </div>
        </div>
      </label>
    </div>`;
  }).join('');

  setTimeout(() => {
    document.querySelectorAll('.servico-check').forEach(chk => {
      chk.addEventListener('change', function() { this.closest('label').classList.toggle('selecionado', this.checked); });
    });
    document.getElementById('btn-passo1')?.addEventListener('click', () => {
      if (!temVeiculo) { showToast('Cadastre um veículo antes de agendar um serviço.', 'warning'); return; }
      const sel = [...document.querySelectorAll('.servico-check:checked')].map(c => parseInt(c.value));
      if (!sel.length) { showToast('Selecione pelo menos um serviço.', 'warning'); return; }
      agendaState.servico_ids = sel;
      navegarPara('cliente-agendar', { oficina_id, passo: '2' });
    });
  }, 50);

  return `
    <div class="card p-4">
      ${temVeiculo ? '' : htmlAvisoSemVeiculo(oficina_id)}
      <h6 class="fw-bold mb-1">Selecione os serviços</h6>
      <p class="text-muted small mb-3">Escolha um ou mais serviços para agendar</p>
      <div class="row g-2 mb-3">${html}</div>
      <button id="btn-passo1" class="btn btn-tm-primary" ${temVeiculo?'':'disabled'}>Continuar <i class="bi bi-arrow-right"></i></button>
    </div>`;
}

// Nomes dos meses para o cabeçalho do calendário do agendamento
const NOMES_MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];

/**
 * Monta a data local (`AAAA-MM-DD`) daqui a N dias com o relógio do navegador, sem converter para UTC
 * (com `toISOString`, depois das 21h o "amanhã" viraria depois de amanhã).
 *
 * @param {number} dias - Quantidade de dias a somar a hoje.
 * @returns {string} Data no formato `AAAA-MM-DD`.
 */
function dataLocalDaqui(dias) {
  const d = new Date();
  d.setDate(d.getDate() + dias);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * Soma (ou subtrai) meses a um mês no formato `AAAA-MM`.
 *
 * @param {string} mes - Mês de referência.
 * @param {number} quantidade - Meses a somar (negativo para voltar).
 * @returns {string} Novo mês no formato `AAAA-MM`.
 */
function somarMeses(mes, quantidade) {
  const [ano, numero] = mes.split('-').map(Number);
  const d = new Date(ano, numero - 1 + quantidade, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Gera o calendário do mês para o passo 2: dias livres em branco, dias bloqueados pela oficina em
 * vermelho (o motivo aparece ao passar o mouse e ao clicar) e dias sem atendimento ou passados em cinza.
 *
 * @param {{mes: string, dias: Array<{data: string, situacao: string, motivo: string|null}>}} calendario - Resposta de `/cliente/calendario`.
 * @param {string} dataSelecionada - Data escolhida (`AAAA-MM-DD`).
 * @param {string} mesMinimo - Mês atual (`AAAA-MM`): não deixa voltar para meses passados.
 * @returns {string} HTML do calendário.
 */
function htmlCalendarioAgendamento(calendario, dataSelecionada, mesMinimo) {
  const [ano, mes] = calendario.mes.split('-').map(Number);
  const vazios = '<span class="cal-vazio"></span>'.repeat(new Date(ano, mes - 1, 1).getDay());
  const descricao = { livre: 'Disponível', fechado: 'A oficina não atende neste dia', passado: 'Data já passou' };
  const dias = calendario.dias.map(d => {
    const texto = d.situacao === 'bloqueado' ? `Dia indisponível${d.motivo ? ' — Motivo: ' + d.motivo : ''}` : descricao[d.situacao];
    const inativo = d.situacao === 'fechado' || d.situacao === 'passado';
    return `<button type="button" class="cal-dia cal-dia-${d.situacao}${d.data === dataSelecionada ? ' selecionado' : ''}" data-data="${d.data}" title="${escapeAttr(texto)}" aria-label="${fmtDataBR(d.data)}: ${escapeAttr(texto)}" ${inativo ? 'disabled' : ''}>${Number(d.data.substring(8))}</button>`;
  }).join('');
  return `
    <div class="cal-cabecalho">
      <button type="button" class="btn btn-sm btn-outline-secondary" data-cal-mes="-1" aria-label="Mês anterior" ${calendario.mes <= mesMinimo ? 'disabled' : ''}><i class="bi bi-chevron-left"></i></button>
      <strong>${NOMES_MESES[mes - 1]} de ${ano}</strong>
      <button type="button" class="btn btn-sm btn-outline-secondary" data-cal-mes="1" aria-label="Próximo mês"><i class="bi bi-chevron-right"></i></button>
    </div>
    <div class="cal-grade">
      ${['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map(letra => `<span class="cal-semana">${letra}</span>`).join('')}
      ${vazios}${dias}
    </div>
    <div class="cal-legenda">
      <span><i class="cal-amostra cal-amostra-livre"></i> Disponível</span>
      <span><i class="cal-amostra cal-amostra-bloqueado"></i> Bloqueado pela oficina</span>
      <span><i class="cal-amostra cal-amostra-fechado"></i> Sem atendimento</span>
    </div>`;
}

/**
 * Gera o aviso de dia bloqueado pela oficina, com o motivo que ela cadastrou (ou só "Dia indisponível").
 *
 * @param {string} data - Data bloqueada (`AAAA-MM-DD`).
 * @param {string|null} motivo - Motivo do bloqueio.
 * @returns {string} HTML do alerta.
 */
function htmlDiaBloqueado(data, motivo) {
  return `
    <div class="alert alert-danger mb-0" role="status">
      <i class="bi bi-calendar-x"></i> <strong>${fmtDataBR(data)} — Dia indisponível.</strong>
      <div class="small mt-1">${motivo ? `Motivo: ${escapeHtml(motivo)}` : 'A oficina bloqueou a agenda neste dia. Escolha outra data.'}</div>
    </div>`;
}

/**
 * Gera os horários do dia escolhido: em branco os disponíveis (clicáveis) e em vermelho os
 * indisponíveis (já ocupados ou bloqueados pela oficina), que não podem ser escolhidos.
 *
 * @param {Object|null} dia - Dia do calendário (`data`, `situacao`, `motivo`).
 * @param {Object|null} grade - Resposta de `/cliente/horarios` (ou `null` enquanto carrega).
 * @returns {string} HTML da área de horários.
 */
function htmlHorariosAgendamento(dia, grade) {
  const vazio = (texto) => `<div class="text-center py-4 text-muted"><i class="bi bi-calendar-x" style="font-size:2rem"></i><p class="mt-2 small mb-0">${texto}</p></div>`;
  if (!dia) return vazio('Escolha um dia no calendário.');
  if (dia.situacao === 'bloqueado') return htmlDiaBloqueado(dia.data, dia.motivo);
  if (dia.situacao === 'fechado') return vazio('A oficina não atende neste dia.');
  if (dia.situacao === 'passado') return vazio('Esta data já passou.');
  if (!grade) return '<div class="text-center py-4 text-muted small"><span class="spinner-border spinner-border-sm me-2"></span>Carregando horários...</div>';
  if (grade.bloqueio_dia) return htmlDiaBloqueado(dia.data, grade.bloqueio_dia.motivo);
  if (!grade.horarios.length) return vazio('Nenhum horário disponível neste dia');

  const horarios = grade.horarios.map(h => {
    if (h.situacao === 'livre') {
      return `<button type="button" class="slot-horario${h.hora === agendaState.hora ? ' selecionado' : ''}" data-hora="${h.hora}">${h.hora}</button>`;
    }
    const texto = h.situacao === 'bloqueado' ? `Bloqueado pela oficina${h.motivo ? ': ' + h.motivo : ''}` : 'Horário já ocupado';
    return `<span class="slot-horario slot-indisponivel" title="${escapeAttr(texto)}" aria-disabled="true">${h.hora}</span>`;
  }).join('');
  return `
    <div class="small fw-semibold text-muted mb-1">${fmtDataBR(dia.data)}</div>
    <div>${horarios}</div>
    <div class="cal-legenda">
      <span><i class="cal-amostra cal-amostra-livre"></i> Disponível</span>
      <span><i class="cal-amostra cal-amostra-bloqueado"></i> Indisponível (ocupado ou bloqueado)</span>
    </div>`;
}

/**
 * Renderiza o Passo 2 do wizard de agendamento: calendário do mês (dias bloqueados pela oficina em
 * vermelho, com o motivo) e horários do dia escolhido (brancos disponíveis, vermelhos indisponíveis).
 * Trocar de dia ou de mês atualiza só o calendário e os horários, sem recarregar a tela.
 * Redireciona de volta ao Passo 1 caso nenhum serviço tenha sido selecionado no estado `agendaState`.
 *
 * @param {string|number} oficina_id - Identificador da oficina escolhida.
 * @returns {Promise<string>} HTML do passo 2 do wizard.
 * @throws {Error} Erro caso a consulta ao calendário (`/cliente/calendario`) ou aos horários (`/cliente/horarios`) falhe.
 */
async function renderAgendarPasso2(oficina_id) {
  if (!agendaState.servico_ids.length) { navegarPara('cliente-agendar', { oficina_id, passo:'1' }); return ''; }
  const mesMinimo = dataLocalDaqui(0).substring(0, 7);
  const dataJaEscolhida = Boolean(agendaState.data);
  // Define o dia seguinte como data padrão inicial caso o cliente ainda não tenha escolhido uma data
  if (!agendaState.data) agendaState.data = dataLocalDaqui(1);

  let calendario = await api(`/cliente/calendario?oficina_id=${oficina_id}&mes=${agendaState.data.substring(0, 7)}`);
  // Sem data escolhida, começa no primeiro dia livre a partir de amanhã (pula bloqueios e dias sem atendimento)
  if (!dataJaEscolhida) {
    const primeiroLivre = calendario.dias.find(d => d.situacao === 'livre' && d.data >= agendaState.data);
    if (primeiroLivre) agendaState.data = primeiroLivre.data;
  }

  // DESVIO CONHECIDO (Quadro 66 do TCC): a consulta usa duracao=60 fixo, e não a soma das
  // durações dos serviços escolhidos no passo 1; para serviços longos, o servidor pode recusar com 422.
  const buscarGrade = (data) => api(`/cliente/horarios?oficina_id=${oficina_id}&data=${data}&duracao=60`);
  const diaDoCalendario = (data) => calendario.dias.find(d => d.data === data) || null;
  let diaSelecionado = diaDoCalendario(agendaState.data);
  let grade = diaSelecionado && diaSelecionado.situacao === 'livre' ? await buscarGrade(agendaState.data) : null;
  // Horário escolhido antes (ao voltar do passo 3) só continua valendo se ainda estiver livre
  if (!grade || !grade.slots.includes(agendaState.hora)) agendaState.hora = '';

  // Contadores para descartar respostas atrasadas quando o cliente clica rápido em outro dia ou mês
  let pedidoHorarios = 0, pedidoCalendario = 0;
  const desenharCalendario = () => {
    document.getElementById('agendar-calendario').innerHTML = htmlCalendarioAgendamento(calendario, agendaState.data, mesMinimo);
  };
  const desenharHorarios = () => {
    document.getElementById('agendar-horarios').innerHTML = htmlHorariosAgendamento(diaSelecionado, grade);
  };

  async function selecionarDia(data) {
    agendaState.data = data;
    agendaState.hora = '';
    diaSelecionado = diaDoCalendario(data);
    grade = null;
    desenharCalendario();
    desenharHorarios();
    if (!diaSelecionado || diaSelecionado.situacao !== 'livre') return;
    const pedido = ++pedidoHorarios;
    try {
      const resposta = await buscarGrade(data);
      if (pedido !== pedidoHorarios) return;
      grade = resposta;
      desenharHorarios();
    } catch (err) { showToast(err.error || 'Erro ao carregar os horários', 'error'); }
  }

  async function mudarMes(quantidade) {
    const pedido = ++pedidoCalendario;
    try {
      const resposta = await api(`/cliente/calendario?oficina_id=${oficina_id}&mes=${somarMeses(calendario.mes, quantidade)}`);
      if (pedido !== pedidoCalendario) return;
      calendario = resposta;
      desenharCalendario();
    } catch (err) { showToast(err.error || 'Erro ao carregar o calendário', 'error'); }
  }

  setTimeout(() => {
    const raiz = document.getElementById('agendar-passo2');
    raiz?.addEventListener('click', (e) => {
      const botaoMes = e.target.closest('[data-cal-mes]');
      const dia = e.target.closest('.cal-dia[data-data]');
      const horario = e.target.closest('button.slot-horario[data-hora]');
      if (botaoMes) mudarMes(Number(botaoMes.dataset.calMes));
      else if (dia && !dia.disabled) selecionarDia(dia.dataset.data);
      else if (horario) {
        agendaState.hora = horario.dataset.hora;
        raiz.querySelectorAll('.slot-horario.selecionado').forEach(x => x.classList.remove('selecionado'));
        horario.classList.add('selecionado');
      }
    });
    document.getElementById('btn-passo2')?.addEventListener('click', () => {
      if (!agendaState.data || !agendaState.hora) { showToast('Selecione um dia e um horário disponíveis.', 'warning'); return; }
      navegarPara('cliente-agendar', { oficina_id, passo: '3' });
    });
  }, 50);

  return `
    <div class="card p-4" id="agendar-passo2">
      <h6 class="fw-bold mb-3">Escolha data e horário</h6>
      <div class="row g-4 mb-3">
        <div class="col-lg-5">
          <div class="form-label">Data</div>
          <div id="agendar-calendario" class="agenda-calendario">${htmlCalendarioAgendamento(calendario, agendaState.data, mesMinimo)}</div>
        </div>
        <div class="col-lg-7">
          <div class="form-label">Horários</div>
          <div id="agendar-horarios" class="p-3 rounded-3" style="background:var(--tm-gray-50)">${htmlHorariosAgendamento(diaSelecionado, grade)}</div>
        </div>
      </div>
      <div class="d-flex gap-2">
        <a href="#cliente-agendar?oficina_id=${oficina_id}&passo=1" class="btn btn-outline-secondary"><i class="bi bi-arrow-left"></i></a>
        <button id="btn-passo2" class="btn btn-tm-primary">Continuar <i class="bi bi-arrow-right"></i></button>
      </div>
    </div>`;
}

/**
 * Renderiza o Passo 3 do wizard de agendamento: seleção do veículo do cliente que receberá o atendimento.
 *
 * @param {string|number} oficina_id - Identificador da oficina escolhida.
 * @param {Array<Object>} veiculos - Veículos do cliente (carregados em `renderClienteAgendar`).
 * @returns {Promise<string>} HTML do passo 3 do wizard ou aviso solicitando cadastro de veículo.
 */
async function renderAgendarPasso3(oficina_id, veiculos) {
  if (!veiculos.length) return `<div class="card p-4">${htmlAvisoSemVeiculo(oficina_id)}</div>`;

  const html = veiculos.map(v => `
    <div class="col-md-6">
      <label class="veiculo-card d-flex align-items-center gap-3 w-100" style="cursor:pointer">
        <input type="radio" name="veiculo" value="${v.id}" class="veiculo-radio d-none">
        <div class="veiculo-icon"><i class="bi bi-${v.tipo==='moto'?'bicycle':'car-front'}"></i></div>
        <div class="flex-grow-1">
          <strong>${escapeHtml(v.marca)} ${escapeHtml(v.modelo)}</strong>
          <div class="small text-muted">${v.ano} · ${escapeHtml(v.placa)}</div>
        </div>
        <i class="bi bi-check-circle-fill text-tm-primary d-none check-icon"></i>
      </label>
    </div>`).join('');

  setTimeout(() => {
    document.querySelectorAll('.veiculo-card').forEach(card => {
      card.addEventListener('click', function() {
        document.querySelectorAll('.veiculo-card').forEach(c => { c.style.borderColor=''; c.querySelector('.check-icon').classList.add('d-none'); });
        this.style.borderColor = 'var(--tm-primary)';
        this.querySelector('.check-icon').classList.remove('d-none');
        this.querySelector('.veiculo-radio').checked = true;
      });
    });
    document.getElementById('btn-passo3')?.addEventListener('click', () => {
      const sel = document.querySelector('.veiculo-radio:checked');
      if (!sel) { showToast('Selecione um veículo.', 'warning'); return; }
      agendaState.veiculo_id = parseInt(sel.value);
      navegarPara('cliente-agendar', { oficina_id, passo: '4' });
    });
  }, 50);

  return `
    <div class="card p-4">
      <h6 class="fw-bold mb-3">Selecione o veículo</h6>
      <div class="row g-3 mb-3">${html}</div>
      <div class="d-flex gap-2">
        <a href="#cliente-agendar?oficina_id=${oficina_id}&passo=2" class="btn btn-outline-secondary"><i class="bi bi-arrow-left"></i></a>
        <button id="btn-passo3" class="btn btn-tm-primary">Continuar <i class="bi bi-arrow-right"></i></button>
      </div>
    </div>`;
}

/**
 * Renderiza o Passo 4 do wizard de agendamento: resumo de revisão (oficina, data/hora, veículo e forma de pagamento)
 * e submissão final da solicitação de agendamento para a oficina.
 *
 * @param {string|number} oficina_id - Identificador da oficina escolhida.
 * @param {Object} oficina - Dados cadastrais da oficina para exibição no resumo.
 * @param {Array<Object>} veiculos - Veículos do cliente (carregados em `renderClienteAgendar`).
 * @returns {Promise<string>} HTML do passo 4 do wizard.
 * @throws {Error} Erro caso o envio da solicitação (`POST /cliente/agendar`) falhe.
 */
async function renderAgendarPasso4(oficina_id, oficina, veiculos) {
  const v = veiculos.find(x => x.id === agendaState.veiculo_id);
  const dataFmt = new Date(agendaState.data+'T12:00:00').toLocaleDateString('pt-BR', { weekday:'long', day:'numeric', month:'long' });

  setTimeout(() => {
    document.getElementById('btn-confirmar')?.addEventListener('click', async () => {
      const btn = document.getElementById('btn-confirmar');
      btn.disabled = true; btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Enviando...';
      try {
        await api('/cliente/agendar', { method:'POST', body:{ oficina_id:parseInt(oficina_id), servico_ids:agendaState.servico_ids, data:agendaState.data, hora:agendaState.hora, veiculo_id:agendaState.veiculo_id }});
        // Limpa o estado do wizard após confirmar a solicitação com sucesso
        agendaState = { oficina_id:null, servico_ids:[], data:'', hora:'', veiculo_id:null };
        showToast('Agendamento solicitado com sucesso!', 'success');
        navegarPara('cliente-agendamentos');
      } catch (err) { btn.disabled = false; btn.innerHTML = '<i class="bi bi-check-circle"></i> Confirmar'; showToast(err.error||'Erro', 'error'); }
    });
  }, 50);

  return `
    <div class="card p-4 mb-3">
      <h6 class="fw-bold mb-3"><i class="bi bi-clipboard-check text-tm-primary"></i> Confirmação do agendamento</h6>
      <div class="rounded-3 p-3 mb-3" style="background:var(--tm-gray-50)">
        <div class="row g-3">
          <div class="col-sm-6">
            <div class="small text-muted mb-1">Oficina</div>
            <div class="fw-semibold">${escapeHtml(oficina.nome_fantasia)}</div>
          </div>
          <div class="col-sm-6">
            <div class="small text-muted mb-1">Data e hora</div>
            <div class="fw-semibold">${dataFmt}<br>${agendaState.hora}</div>
          </div>
          <div class="col-sm-6">
            <div class="small text-muted mb-1">Veículo</div>
            <div class="fw-semibold">${v ? escapeHtml(v.marca)+' '+escapeHtml(v.modelo) : ''} <span class="text-muted">(${v?escapeHtml(v.placa):''})</span></div>
          </div>
          <div class="col-sm-6">
            <div class="small text-muted mb-1">Pagamento</div>
            <div class="fw-semibold">Direto na oficina</div>
          </div>
        </div>
      </div>
      <div class="alert alert-light border small mb-0"><i class="bi bi-info-circle text-tm-primary"></i> A oficina confirmará seu horário em breve.</div>
    </div>
    <div class="d-flex gap-2">
      <a href="#cliente-agendar?oficina_id=${oficina_id}&passo=3" class="btn btn-outline-secondary"><i class="bi bi-arrow-left"></i></a>
      <button id="btn-confirmar" class="btn btn-tm-accent btn-lg flex-grow-1"><i class="bi bi-check-circle"></i> Confirmar Solicitação</button>
    </div>`;
}

// ─── MEUS AGENDAMENTOS ──────────────────────────────
/**
 * Renderiza a listagem de agendamentos do cliente ordenada por prioridade operacional de status
 * (`em_andamento`, `confirmado`, `solicitado`, `concluido`, `cancelado`, `recusado`), permitindo cancelar, avaliar ou emitir recibo.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a requisição à API `/cliente/agendamentos` falhe.
 */
async function renderClienteAgendamentos(el) {
  el.innerHTML = '<div class="loading">Carregando agendamentos...</div>';
  const data = await api('/cliente/agendamentos');

  if (!data.agendamentos.length) {
    el.innerHTML = `
      <h5 class="fw-bold mb-4">Meus Agendamentos</h5>
      <div class="empty-state">
        <i class="bi bi-calendar-plus"></i>
        <p>Nenhum agendamento ainda</p>
        <a href="#cliente-busca" class="btn btn-tm-primary mt-2">Encontrar oficina</a>
      </div>`;
    return;
  }

  // Group by status
  const statusOrder = ['em_andamento','confirmado','solicitado','concluido','cancelado','recusado'];
  const grouped = {};
  data.agendamentos.forEach(a => { if(!grouped[a.status]) grouped[a.status]=[];  grouped[a.status].push(a); });

  const html = statusOrder.filter(s => grouped[s]).map(status => {
    const items = grouped[status].map(a => `
      <div class="card agendamento-card p-3 mb-2" data-status="${a.status}">
        <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
          <div>
            <div class="d-flex align-items-center gap-2 mb-1">
              <strong>${escapeHtml(a.nome_fantasia)}</strong>
              ${badgeStatus(a.status)}
            </div>
            <div class="small text-muted"><i class="bi bi-tools"></i> ${escapeHtml(a.servico)}</div>
            <div class="small text-muted"><i class="bi bi-calendar3"></i> ${fmtData(a.data_hora)}</div>
            <div class="small text-muted"><i class="bi bi-car-front"></i> ${escapeHtml(a.marca)} ${escapeHtml(a.modelo)} · ${escapeHtml(a.placa)}</div>
          </div>
          <div class="text-end">
            <div class="fw-bold text-tm-primary">${fmtMoney(a.valor_estimado)}</div>
            ${['solicitado','confirmado'].includes(a.status) ?
              `<button class="btn btn-sm btn-outline-danger mt-2" onclick="cancelarAgendamento(${a.id})"><i class="bi bi-x-lg"></i> Cancelar</button>` : ''}
            ${a.status==='concluido' ?
              `<div class="d-flex gap-1 mt-2">
                <a href="#cliente-avaliar?id=${a.id}" class="btn btn-sm btn-tm-primary"><i class="bi bi-star"></i> Avaliar</a>
                <a href="#cliente-comprovante?id=${a.id}" class="btn btn-sm btn-outline-secondary"><i class="bi bi-receipt"></i> Recibo</a>
              </div>` : ''}
          </div>
        </div>
      </div>`).join('');
    return items;
  }).join('');

  el.innerHTML = `<h5 class="fw-bold mb-4">Meus Agendamentos</h5>${html}`;
}

/**
 * Cancela um agendamento solicitado ou confirmado pelo cliente após confirmação em caixa de diálogo.
 *
 * @param {number} id - Identificador do agendamento a ser cancelado.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a chamada `POST /cliente/cancelar/:id` falhe.
 */
async function cancelarAgendamento(id) {
  if (!confirm('Deseja cancelar este agendamento?')) return;
  try {
    await api(`/cliente/cancelar/${id}`, { method:'POST', body:{ motivo:'Cancelado pelo cliente' }});
    showToast('Agendamento cancelado.', 'success');
    await renderClienteAgendamentos(document.getElementById('app-content'));
  } catch (err) { showToast(err.error||'Erro', 'error'); }
}

// ─── VEÍCULOS ───────────────────────────────────────

// Dados de marcas/modelos populares para autocomplete
const marcasPopulares = {
  carro: ['Chevrolet','Fiat','Ford','Honda','Hyundai','Jeep','Nissan','Peugeot','Renault','Toyota','Volkswagen'],
  moto: ['Honda','Yamaha','Suzuki','Kawasaki','BMW','Ducati','Triumph','Harley-Davidson']
};

/**
 * Valida e normaliza placas veiculares brasileiras nos padrões antigo (ABC-1234) e Mercosul (ABC1D23).
 *
 * @param {string} placa - Placa informada pelo usuário no formulário.
 * @returns {{valida: boolean, formato: ('antiga'|'mercosul'|null), normalizada: string}} Resultado da validação e placa padronizada.
 */
function validarPlaca(placa) {
  // Remove espaços e hífens para normalizar
  const p = placa.replace(/[\s-]/g, '').toUpperCase();
  // Placa antiga: ABC1234
  if (/^[A-Z]{3}\d{4}$/.test(p)) return { valida: true, formato: 'antiga', normalizada: p.substring(0,3) + '-' + p.substring(3) };
  // Placa Mercosul: ABC1D23
  if (/^[A-Z]{3}\d[A-Z]\d{2}$/.test(p)) return { valida: true, formato: 'mercosul', normalizada: p.substring(0,3) + p.substring(3,4) + p.substring(4,5) + p.substring(5) };
  // Tenta com hífen: ABC-1234 ou ABC-1D23
  if (/^[A-Z]{3}-?\d{4}$/.test(p)) return { valida: true, formato: 'antiga', normalizada: p.substring(0,3) + '-' + p.replace(/[A-Z-]/g,'') };
  if (/^[A-Z]{3}-?\d[A-Z]\d{2}$/.test(p)) return { valida: true, formato: 'mercosul', normalizada: p.replace(/-/g,'') };
  return { valida: false, formato: null, normalizada: placa };
}

/**
 * Renderiza a tela de gerenciamento da frota de veículos do cliente, incluindo listagem,
 * validação em tempo real de placa e formulário de cadastro ou edição.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {Object|null} [veiculoEdicao=null] - Objeto do veículo caso o formulário seja aberto em modo de edição.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a busca ou gravação na API `/cliente/veiculos` falhe.
 */
async function renderClienteVeiculos(el, veiculoEdicao = null) {
  el.innerHTML = '<div class="loading">Carregando...</div>';
  const data = await api('/cliente/veiculos');
  // Veio do agendamento (cliente sem veículo): depois de cadastrar, volta para a oficina que estava agendando
  const voltarOficina = getHashParams().params.get('voltar_oficina');
  const retornoAgendamento = /^[0-9]+$/.test(voltarOficina || '') ? voltarOficina : null;

  const veiculosHtml = data.veiculos.map(v => `
    <div class="col-md-6 col-lg-4">
      <div class="veiculo-card">
        <div class="d-flex align-items-center gap-3">
          <div class="veiculo-icon">
            <i class="bi bi-${v.tipo==='moto'?'bicycle':'car-front'}"></i>
          </div>
          <div class="flex-grow-1">
            <strong>${escapeHtml(v.marca)} ${escapeHtml(v.modelo)}</strong>
            <div class="small text-muted">${v.ano || '—'} · ${v.tipo==='moto'?'Motocicleta':'Automóvel'}</div>
          </div>
        </div>
        <div class="d-flex justify-content-between align-items-center mt-3 pt-2" style="border-top:1px solid var(--tm-gray-100)">
          <div class="placa-badge">${escapeHtml(v.placa)}</div>
          <div class="d-flex gap-2">
            <button class="btn btn-sm btn-outline-primary btn-editar-veiculo" data-id="${v.id}" aria-label="Editar veículo"><i class="bi bi-pencil"></i></button>
            <button class="btn btn-sm btn-outline-danger" onclick="excluirVeiculo(${v.id})" aria-label="Excluir veículo"><i class="bi bi-trash3"></i></button>
          </div>
        </div>
      </div>
    </div>`).join('');

  el.innerHTML = `
    <div class="d-flex justify-content-between align-items-center mb-4">
      <h5 class="fw-bold mb-0">Meus Veículos</h5>
      <button class="btn btn-tm-primary btn-sm" id="btn-add-veiculo">
        <i class="bi bi-plus-lg"></i> Adicionar
      </button>
    </div>

    ${retornoAgendamento ? `
    <div class="alert alert-info d-flex flex-wrap align-items-center gap-2 small">
      <i class="bi bi-info-circle"></i>
      <span class="flex-grow-1">Cadastre seu veículo para continuar o agendamento.</span>
      <a href="#cliente-agendar?oficina_id=${retornoAgendamento}">Voltar ao agendamento</a>
    </div>` : ''}

    <div id="form-veiculo-card" class="card p-4 mb-4 ${data.veiculos.length && !veiculoEdicao && !retornoAgendamento ? 'd-none' : ''}">
      <h6 class="fw-bold mb-1">${veiculoEdicao ? 'Editar Veículo' : 'Cadastrar Veículo'}</h6>
      <p class="text-muted small mb-3">Aceita placa antiga (ABC-1234) ou Mercosul (ABC1D23)</p>
      <form id="form-veiculo">
        <div class="row g-3">
          <div class="col-md-4 col-6">
            <label class="form-label">Placa *</label>
            <input id="v-placa" class="form-control text-uppercase" placeholder="ABC1D23 ou ABC-1234" required maxlength="8" value="${veiculoEdicao ? escapeHtml(veiculoEdicao.placa) : ''}">
            <div id="v-placa-feedback" class="form-text"></div>
          </div>
          <div class="col-md-2 col-6">
            <label class="form-label">Tipo</label>
            <select id="v-tipo" class="form-select">
              <option value="carro" ${veiculoEdicao?.tipo !== 'moto' ? 'selected' : ''}>🚗 Automóvel</option>
              <option value="moto" ${veiculoEdicao?.tipo === 'moto' ? 'selected' : ''}>🏍️ Motocicleta</option>
            </select>
          </div>
          <div class="col-md-3 col-6">
            <label class="form-label">Marca *</label>
            <input id="v-marca" class="form-control" list="lista-marcas" required placeholder="Ex: Honda" value="${veiculoEdicao ? escapeHtml(veiculoEdicao.marca) : ''}">
            <datalist id="lista-marcas"></datalist>
          </div>
          <div class="col-md-3 col-6">
            <label class="form-label">Modelo *</label>
            <input id="v-modelo" class="form-control" required placeholder="Ex: Civic" value="${veiculoEdicao ? escapeHtml(veiculoEdicao.modelo) : ''}">
          </div>
          <div class="col-md-2 col-4">
            <label class="form-label">Ano</label>
            <input type="number" id="v-ano" min="1980" max="2030" class="form-control" placeholder="2020" value="${veiculoEdicao?.ano || ''}">
          </div>
          <div class="col-md-10 col-8 d-flex align-items-end gap-2">
            <button type="submit" class="btn btn-tm-accent" id="btn-salvar-veiculo">
              <i class="bi ${veiculoEdicao ? 'bi-check-circle' : 'bi-plus-circle'}"></i> ${veiculoEdicao ? 'Salvar Alterações' : 'Cadastrar Veículo'}
            </button>
            <button type="button" class="btn btn-outline-secondary" id="btn-cancelar-veiculo">Cancelar</button>
          </div>
        </div>
      </form>
    </div>

    ${data.veiculos.length ? `<div class="row g-3">${veiculosHtml}</div>` :
      `<div class="empty-state mt-2"><i class="bi bi-car-front"></i><p>Nenhum veículo cadastrado.<br><small>Adicione seu primeiro veículo acima.</small></p></div>`}`;

  // Event listeners
  document.getElementById('btn-add-veiculo')?.addEventListener('click', () => {
    if (veiculoEdicao) {
      renderClienteVeiculos(el).then(() => {
        document.getElementById('form-veiculo-card')?.classList.remove('d-none');
        document.getElementById('v-placa')?.focus();
      });
    } else {
      document.getElementById('form-veiculo-card').classList.remove('d-none');
      document.getElementById('v-placa')?.focus();
    }
  });
  document.getElementById('btn-cancelar-veiculo')?.addEventListener('click', () => {
    if (veiculoEdicao) renderClienteVeiculos(el);
    else document.getElementById('form-veiculo-card').classList.add('d-none');
  });
  el.querySelectorAll('.btn-editar-veiculo').forEach(button => {
    button.addEventListener('click', () => {
      const veiculo = data.veiculos.find(v => v.id === Number(button.dataset.id));
      if (veiculo) renderClienteVeiculos(el, veiculo);
    });
  });

  // Validação de placa em tempo real
  document.getElementById('v-placa')?.addEventListener('input', function() {
    const result = validarPlaca(this.value);
    const fb = document.getElementById('v-placa-feedback');
    if (this.value.length >= 7) {
      if (result.valida) {
        fb.innerHTML = `<span class="text-success"><i class="bi bi-check-circle"></i> Placa ${result.formato === 'mercosul' ? 'Mercosul' : 'formato antigo'}</span>`;
        this.classList.remove('is-invalid');
        this.classList.add('is-valid');
      } else {
        fb.innerHTML = `<span class="text-danger"><i class="bi bi-x-circle"></i> Placa inválida</span>`;
        this.classList.remove('is-valid');
        this.classList.add('is-invalid');
      }
    } else {
      fb.innerHTML = '';
      this.classList.remove('is-valid', 'is-invalid');
    }
  });

  // Atualiza lista de marcas quando tipo muda
  /**
   * Atualiza as opções do `<datalist>` de marcas populares conforme o tipo de veículo selecionado (carro ou moto).
   *
   * @returns {void}
   */
  function atualizarMarcas() {
    const tipo = document.getElementById('v-tipo').value;
    const datalist = document.getElementById('lista-marcas');
    datalist.innerHTML = marcasPopulares[tipo].map(m => `<option value="${m}">`).join('');
  }
  document.getElementById('v-tipo')?.addEventListener('change', atualizarMarcas);
  atualizarMarcas();

  // Submit
  document.getElementById('form-veiculo')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const placaInput = document.getElementById('v-placa').value;
    const result = validarPlaca(placaInput);

    if (!result.valida) {
      showToast('Placa inválida. Use formato ABC-1234 ou ABC1D23.', 'warning');
      return;
    }

    const marca = document.getElementById('v-marca').value.trim();
    const modelo = document.getElementById('v-modelo').value.trim();
    const anoVal = document.getElementById('v-ano').value;
    const tipo = document.getElementById('v-tipo').value;

    if (!marca || !modelo) {
      showToast('Marca e modelo são obrigatórios.', 'warning');
      return;
    }

    const btn = document.getElementById('btn-salvar-veiculo');
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Salvando...';

    try {
      await api(veiculoEdicao ? `/cliente/veiculos/${veiculoEdicao.id}` : '/cliente/veiculos', {
        method: veiculoEdicao ? 'PUT' : 'POST',
        body: {
          placa: result.normalizada,
          marca: marca,
          modelo: modelo,
          ano: anoVal ? parseInt(anoVal) : null,
          tipo: tipo
        }
      });
      if (retornoAgendamento && !veiculoEdicao) {
        showToast('Veículo cadastrado! Continue o seu agendamento.', 'success');
        navegarPara('cliente-agendar', { oficina_id: retornoAgendamento });
        return;
      }
      showToast(veiculoEdicao ? 'Veículo atualizado com sucesso!' : 'Veículo cadastrado com sucesso!', 'success');
      await renderClienteVeiculos(el);
    } catch (err) {
      btn.disabled = false;
      btn.innerHTML = `<i class="bi ${veiculoEdicao ? 'bi-check-circle' : 'bi-plus-circle'}"></i> ${veiculoEdicao ? 'Salvar Alterações' : 'Cadastrar Veículo'}`;
      showToast(err.error || (veiculoEdicao ? 'Erro ao atualizar veículo' : 'Erro ao cadastrar veículo'), 'error');
    }
  });
}

/**
 * Remove um veículo da conta do cliente caso não possua vínculos ativos impeditivos.
 *
 * @param {number} id - Identificador do veículo a ser excluído.
 * @returns {Promise<void>}
 * @throws {Error} Erro (como HTTP 409 em caso de agendamentos vinculados) ao chamar `DELETE /cliente/veiculos/:id`.
 */
async function excluirVeiculo(id) {
  if (!confirm('Remover este veículo?')) return;
  try {
    await api(`/cliente/veiculos/${id}`, { method: 'DELETE' });
    showToast('Veículo removido.', 'success');
    await renderClienteVeiculos(document.getElementById('app-content'));
  } catch (err) {
    showToast(err.error || 'Não foi possível remover o veículo.', err.status === 409 ? 'warning' : 'error');
  }
}

// ─── AVALIAR ────────────────────────────────────────
/**
 * Renderiza o formulário de avaliação pós-atendimento (1 a 5 estrelas e comentário opcional)
 * vinculado a um agendamento concluído.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {URLSearchParams} params - Parâmetros da URL contendo `id` do agendamento concluído.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso o envio da avaliação (`POST /cliente/avaliar`) falhe.
 */
async function renderClienteAvaliar(el, params) {
  const id = params.get('id');
  el.innerHTML = `
    <div class="row justify-content-center">
      <div class="col-md-5">
        <div class="card p-4">
          <div class="text-center mb-4">
            <div class="rounded-circle d-inline-flex align-items-center justify-content-center" style="width:64px;height:64px;background:var(--tm-warning-50)">
              <i class="bi bi-star-fill" style="font-size:1.5rem;color:var(--tm-warning)"></i>
            </div>
            <h5 class="fw-bold mt-3">Como foi sua experiência?</h5>
            <p class="text-muted small">Sua avaliação ajuda outros clientes</p>
          </div>
          <form id="form-avaliar">
            <div class="text-center mb-4" style="font-size:2.5rem;letter-spacing:4px">
              ${[1,2,3,4,5].map(i => `<label style="cursor:pointer"><input type="radio" name="estrelas" value="${i}" hidden><span class="estrela-sel">☆</span></label>`).join('')}
            </div>
            <label class="form-label">Comentário <span class="text-muted small">(opcional)</span></label>
            <textarea id="aval-comentario" class="form-control mb-4" rows="3" placeholder="O que achou do atendimento?"></textarea>
            <button class="btn btn-tm-accent w-100 btn-lg"><i class="bi bi-send"></i> Enviar Avaliação</button>
          </form>
        </div>
      </div>
    </div>`;

  document.querySelectorAll('input[name=estrelas]').forEach((r, i, arr) => {
    r.addEventListener('change', () => arr.forEach((x, j) => x.nextElementSibling.textContent = j<=i ? '★' : '☆'));
  });

  document.getElementById('form-avaliar').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sel = document.querySelector('input[name=estrelas]:checked');
    if (!sel) { showToast('Selecione uma nota.', 'warning'); return; }
    try {
      await api('/cliente/avaliar', { method:'POST', body:{ agendamento_id:parseInt(id), estrelas:parseInt(sel.value), comentario:document.getElementById('aval-comentario').value }});
      showToast('Avaliação enviada. Obrigado!', 'success');
      navegarPara('cliente-agendamentos');
    } catch (err) { showToast(err.error||'Erro', 'error'); }
  });
}


// ─── HISTÓRICO DE SERVIÇOS ──────────────────────────
/**
 * Renderiza a linha do tempo de serviços concluídos nos veículos do cliente,
 * permitindo filtragem por veículo e acesso direto ao comprovante de cada atendimento.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente caso as chamadas `/cliente/veiculos` ou `/cliente/historico` falhem.
 */
async function renderClienteHistorico(el) {
  el.innerHTML = '<div class="loading">Carregando histórico...</div>';

  try {
    const vData = await api('/cliente/veiculos');
    const data = await api('/cliente/historico');

    // Filtro por veículo
    const veiculoOptions = vData.veiculos.map(v =>
      `<option value="${v.id}">${escapeHtml(v.marca)} ${escapeHtml(v.modelo)} (${escapeHtml(v.placa)})</option>`
    ).join('');

    const historicoHtml = data.historico.length === 0
      ? `<div class="empty-state mt-3"><i class="bi bi-clock-history"></i><p>Nenhum serviço concluído ainda</p><small class="text-muted">Seus serviços finalizados aparecerão aqui como um histórico do veículo.</small></div>`
      : data.historico.map(h => {
        const dataFmt = new Date(h.data_hora).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
        return `
        <div class="d-flex gap-3 mb-3">
          <div class="text-center" style="min-width:50px">
            <div class="rounded-circle d-flex align-items-center justify-content-center mx-auto" style="width:40px;height:40px;background:var(--tm-success-50)">
              <i class="bi bi-check-lg" style="color:var(--tm-success)"></i>
            </div>
            <div class="border-start mx-auto" style="width:1px;height:20px;border-color:var(--tm-gray-200)!important"></div>
          </div>
          <div class="card p-3 flex-grow-1">
            <div class="d-flex justify-content-between align-items-start flex-wrap gap-2">
              <div>
                <strong>${escapeHtml(h.servico)}</strong>
                <span class="badge bg-light text-dark ms-1" style="font-size:.7rem">${escapeHtml(h.categoria)}</span>
                <div class="small text-muted mt-1"><i class="bi bi-building"></i> ${escapeHtml(h.nome_fantasia)}</div>
                <div class="small text-muted"><i class="bi bi-car-front"></i> ${escapeHtml(h.marca)} ${escapeHtml(h.modelo)} · ${escapeHtml(h.placa)}</div>
              </div>
              <div class="text-end">
                <div class="small text-muted">${dataFmt}</div>
                <div class="fw-bold">${fmtMoney(h.valor_estimado)}</div>
                ${h.qtd_estrelas ? `<div class="estrelas small">${'★'.repeat(h.qtd_estrelas)}${'☆'.repeat(5-h.qtd_estrelas)}</div>` : ''}
                <a href="#cliente-comprovante?id=${h.id}" class="btn btn-sm btn-outline-secondary mt-1"><i class="bi bi-receipt"></i></a>
              </div>
            </div>
          </div>
        </div>`;
      }).join('');

    el.innerHTML = `
      <div class="d-flex justify-content-between align-items-center mb-4 flex-wrap gap-2">
        <h5 class="fw-bold mb-0"><i class="bi bi-clock-history text-tm-primary"></i> Histórico de Serviços</h5>
        <div class="d-flex gap-2 align-items-center">
          <select id="filtro-veiculo" class="form-select form-select-sm" style="width:auto">
            <option value="">Todos os veículos</option>
            ${veiculoOptions}
          </select>
        </div>
      </div>
      <div id="historico-lista">${historicoHtml}</div>`;

    document.getElementById('filtro-veiculo')?.addEventListener('change', async function() {
      const vId = this.value;
      const url = vId ? `/cliente/historico?veiculo_id=${vId}` : '/cliente/historico';
      const fresh = await api(url);
      const lista = document.getElementById('historico-lista');
      if (!fresh.historico.length) {
        lista.innerHTML = '<div class="empty-state"><i class="bi bi-clock-history"></i><p>Nenhum serviço para este veículo</p></div>';
      } else {
        // Re-render (simplificado - recarrega a página)
        await renderClienteHistorico(el);
        document.getElementById('filtro-veiculo').value = vId;
      }
    });
  } catch (err) {
    el.innerHTML = `<div class="alert alert-danger">Erro: ${escapeHtml(err.message || err.error || 'Erro')}</div>`;
  }
}

// ─── FAVORITOS ──────────────────────────────────────
/**
 * Renderiza a grade de oficinas favoritadas pelo cliente com cálculo de distância e atalho para agendamento.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente caso a chamada `/cliente/favoritos` falhe.
 */
async function renderClienteFavoritos(el) {
  el.innerHTML = '<div class="loading">Carregando favoritos...</div>';

  try {
    const data = await api('/cliente/favoritos');

    if (!data.favoritos.length) {
      el.innerHTML = `
        <h5 class="fw-bold mb-4"><i class="bi bi-heart text-tm-primary"></i> Oficinas Favoritas</h5>
        <div class="empty-state">
          <i class="bi bi-heart"></i>
          <p>Nenhuma oficina favoritada</p>
          <small class="text-muted">Favorite oficinas para acessá-las rapidamente.</small>
          <div class="mt-3"><a href="#cliente-busca" class="btn btn-tm-primary">Buscar oficinas</a></div>
        </div>`;
      return;
    }

    const oficinasHtml = data.favoritos.map(f => {
      const dist = calcularDistanciaKm(userLocation.lat, userLocation.lng, f.latitude, f.longitude);
      return `
      <div class="col-md-6 col-lg-4">
        <div class="card card-oficina p-3 h-100 position-relative">
          <button class="btn btn-sm position-absolute top-0 end-0 m-2 text-danger" onclick="removerFavorito(${f.oficina_id}, this)" title="Remover">
            <i class="bi bi-heart-fill"></i>
          </button>
          <a href="#cliente-oficina?id=${f.oficina_id}" class="text-decoration-none">
            <h6 class="text-tm-primary fw-bold mb-1 pe-4">${escapeHtml(f.nome_fantasia)}</h6>
            <div class="mb-1">${estrelas(f.nota_media, f.total_avaliacoes)}</div>
            <div class="text-muted small"><i class="bi bi-geo-alt"></i> ${escapeHtml(f.bairro || '')}, ${escapeHtml(f.cidade || '')}/${escapeHtml(f.uf || '')}</div>
            ${dist !== null ? `<div class="mt-1">${fmtDistancia(dist)}</div>` : ''}
          </a>
          <div class="mt-2 pt-2" style="border-top:1px solid var(--tm-gray-100)">
            <a href="#cliente-agendar?oficina_id=${f.oficina_id}" class="btn btn-sm btn-tm-accent w-100"><i class="bi bi-calendar-plus"></i> Agendar</a>
          </div>
        </div>
      </div>`;
    }).join('');

    el.innerHTML = `
      <h5 class="fw-bold mb-4"><i class="bi bi-heart-fill text-danger"></i> Oficinas Favoritas</h5>
      <div class="row g-3">${oficinasHtml}</div>`;
  } catch (err) {
    el.innerHTML = `<div class="alert alert-danger">Erro: ${escapeHtml(err.message || err.error || 'Erro')}</div>`;
  }
}

/**
 * Remove uma oficina da lista de favoritos do cliente e exclui seu card do DOM.
 *
 * @param {number} oficinaId - Identificador da oficina a desfavoritar.
 * @param {HTMLButtonElement} btn - Botão acionado para remoção do card ancestral no DOM.
 * @returns {Promise<void>}
 * @throws {Error} Erro caso a requisição `DELETE /cliente/favoritos/:oficinaId` falhe.
 */
async function removerFavorito(oficinaId, btn) {
  try {
    await api(`/cliente/favoritos/${oficinaId}`, { method: 'DELETE' });
    btn.closest('.col-md-6').remove();
    showToast('Removido dos favoritos', 'info');
  } catch (err) { showToast(err.error || 'Erro', 'error'); }
}

// ─── NOTIFICAÇÕES ───────────────────────────────────
/**
 * Renderiza a central de notificações do cliente sobre mudanças de status nos agendamentos
 * e marca automaticamente as mensagens pendentes como lidas.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente caso a chamada `/cliente/notificacoes` falhe.
 */
async function renderClienteNotificacoes(el) {
  el.innerHTML = '<div class="loading">Carregando notificações...</div>';

  try {
    const data = await api('/cliente/notificacoes');

    // Marcar todas como lidas
    if (data.nao_lidas > 0) {
      api('/cliente/notificacoes/ler', { method: 'POST', body: {} }).then(() => checkNotifBadge());
    }

    if (!data.notificacoes.length) {
      el.innerHTML = `
        <h5 class="fw-bold mb-4"><i class="bi bi-bell text-tm-primary"></i> Notificações</h5>
        <div class="empty-state">
          <i class="bi bi-bell-slash"></i>
          <p>Nenhuma notificação</p>
          <small class="text-muted">Você será notificado sobre atualizações nos seus agendamentos.</small>
        </div>`;
      return;
    }

    const iconesTipo = {
      confirmado: { icon: 'bi-check-circle-fill', color: 'var(--tm-primary)' },
      em_andamento: { icon: 'bi-wrench-adjustable-circle-fill', color: 'var(--tm-info)' },
      recusado: { icon: 'bi-x-circle-fill', color: 'var(--tm-danger)' },
      concluido: { icon: 'bi-trophy-fill', color: 'var(--tm-success)' },
      cancelado: { icon: 'bi-slash-circle-fill', color: 'var(--tm-gray-500)' },
      lembrete: { icon: 'bi-alarm-fill', color: 'var(--tm-warning)' }
    };

    const notifHtml = data.notificacoes.map(n => {
      const icone = iconesTipo[n.tipo] || { icon: 'bi-info-circle-fill', color: 'var(--tm-primary)' };
      const tempo = timeAgo(n.criado_em);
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
            ${n.link ? `<a href="${n.link}" class="small">Ver detalhes →</a>` : ''}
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
 * Calcula e formata o tempo decorrido desde uma data/hora em texto amigável ("Agora", "X min", "Xh", "Xd").
 *
 * @param {string} dateStr - Data/hora ISO-8601 de criação do registro.
 * @returns {string} Representação relativa do tempo decorrido ou data formatada em `pt-BR`.
 */
function timeAgo(dateStr) {
  const now = new Date();
  const date = new Date(dateStr);
  // Subtrair duas datas dá a diferença em milissegundos; dividir por 1000 dá os segundos.
  const diff = Math.floor((now - date) / 1000);
  if (diff < 60) return 'Agora';
  if (diff < 3600) return Math.floor(diff / 60) + ' min';
  if (diff < 86400) return Math.floor(diff / 3600) + 'h';
  if (diff < 604800) return Math.floor(diff / 86400) + 'd';
  return date.toLocaleDateString('pt-BR');
}

// ─── COMPROVANTE / RECIBO ───────────────────────────
/**
 * Renderiza o comprovante detalhado de um agendamento/serviço para conferência e impressão pelo cliente.
 *
 * @param {HTMLElement} el - Elemento container principal onde a página será injetada.
 * @param {URLSearchParams} params - Parâmetros de rota contendo `id` do agendamento.
 * @returns {Promise<void>}
 * @throws {Error} Tratado internamente caso a consulta a `/cliente/comprovante/:id` falhe.
 */
async function renderClienteComprovante(el, params) {
  el.innerHTML = '<div class="loading">Gerando comprovante...</div>';

  try {
    const id = params.get('id');
    const data = await api(`/cliente/comprovante/${id}`);
    const c = data.comprovante;

    const dataFmt = new Date(c.data_hora).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const horaFmt = new Date(c.data_hora).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });

    el.innerHTML = `
      <div class="row justify-content-center">
        <div class="col-md-7">
          <div class="d-flex align-items-center gap-2 mb-3">
            <button class="btn btn-outline-secondary btn-sm" onclick="history.back()"><i class="bi bi-arrow-left"></i></button>
            <span class="small text-muted">Comprovante de Serviço</span>
          </div>
          <div class="card p-4" id="comprovante-card">
            <div class="text-center mb-4 pb-3" style="border-bottom:2px dashed var(--tm-gray-200)">
              <i class="bi bi-wrench-adjustable-circle" style="font-size:2.5rem;color:var(--tm-primary)"></i>
              <h4 class="fw-bold mt-2 mb-0">TechMotors</h4>
              <div class="small text-muted">Comprovante de Agendamento</div>
            </div>

            <div class="row g-3 mb-4">
              <div class="col-6">
                <div class="small text-muted">Nº do Agendamento</div>
                <div class="fw-bold">#${String(c.id).padStart(5, '0')}</div>
              </div>
              <div class="col-6 text-end">
                <div class="small text-muted">Status</div>
                <div>${badgeStatus(c.status)}</div>
              </div>
            </div>

            <div class="rounded-3 p-3 mb-3" style="background:var(--tm-gray-50)">
              <h6 class="fw-bold small mb-2 text-uppercase" style="letter-spacing:.5px">Oficina</h6>
              <div class="fw-semibold">${escapeHtml(c.nome_fantasia)}</div>
              <div class="small text-muted">CNPJ: ${escapeHtml(c.cnpj)}</div>
              <div class="small text-muted">${escapeHtml(c.logradouro)} ${escapeHtml(c.numero)}, ${escapeHtml(c.bairro)} — ${escapeHtml(c.cidade)}/${escapeHtml(c.uf)}</div>
              ${c.oficina_telefone ? `<div class="small text-muted"><i class="bi bi-telephone"></i> ${escapeHtml(c.oficina_telefone)}</div>` : ''}
            </div>

            <div class="rounded-3 p-3 mb-3" style="background:var(--tm-gray-50)">
              <h6 class="fw-bold small mb-2 text-uppercase" style="letter-spacing:.5px">Cliente</h6>
              <div class="fw-semibold">${escapeHtml(c.cliente_nome)}</div>
              <div class="small text-muted">${escapeHtml(c.cliente_email)}</div>
            </div>

            <div class="rounded-3 p-3 mb-3" style="background:var(--tm-gray-50)">
              <h6 class="fw-bold small mb-2 text-uppercase" style="letter-spacing:.5px">Serviço</h6>
              <div class="d-flex justify-content-between">
                <div>
                  <div class="fw-semibold">${escapeHtml(c.servico)}</div>
                  <div class="small text-muted">${escapeHtml(c.categoria)} · ~${c.duracao_minutos} min</div>
                </div>
                <div class="fw-bold">${fmtMoney(c.valor_estimado)}</div>
              </div>
            </div>

            <div class="rounded-3 p-3 mb-3" style="background:var(--tm-gray-50)">
              <h6 class="fw-bold small mb-2 text-uppercase" style="letter-spacing:.5px">Veículo</h6>
              <div class="fw-semibold">${escapeHtml(c.marca)} ${escapeHtml(c.modelo)} ${c.ano || ''}</div>
              <div class="placa-badge mt-1">${escapeHtml(c.placa)}</div>
            </div>

            <div class="row g-3 mb-4">
              <div class="col-6">
                <div class="small text-muted">Data</div>
                <div class="fw-semibold">${dataFmt}</div>
              </div>
              <div class="col-6">
                <div class="small text-muted">Horário</div>
                <div class="fw-semibold">${horaFmt}</div>
              </div>
            </div>

            <div class="text-center pt-3" style="border-top:2px dashed var(--tm-gray-200)">
              <div class="small text-muted">Pagamento realizado diretamente na oficina</div>
              <div class="small text-muted mt-1">Gerado em ${new Date().toLocaleString('pt-BR')}</div>
            </div>
          </div>

          <div class="d-flex gap-2 mt-3 justify-content-center">
            <button class="btn btn-tm-primary" onclick="imprimirComprovante()">
              <i class="bi bi-printer"></i> Imprimir
            </button>
            <button class="btn btn-outline-secondary" onclick="history.back()">
              <i class="bi bi-arrow-left"></i> Voltar
            </button>
          </div>
        </div>
      </div>`;
  } catch (err) {
    el.innerHTML = `<div class="alert alert-danger">Erro: ${escapeHtml(err.message || err.error || 'Erro')}</div>`;
  }
}

/**
 * Abre uma janela temporária formatada com Bootstrap para impressão direta do comprovante de agendamento.
 *
 * @returns {void}
 */
function imprimirComprovante() {
  const card = document.getElementById('comprovante-card');
  // Abre uma janela nova, escreve nela só o comprovante (com o CSS do Bootstrap) e chama window.print(),
  // que abre a caixa de impressão do navegador. Depois a janela se fecha sozinha.
  const win = window.open('', '_blank');
  win.document.write(`
    <html><head><title>Comprovante TechMotors</title>
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.2/dist/css/bootstrap.min.css" rel="stylesheet">
    <link href="https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.1/font/bootstrap-icons.css" rel="stylesheet">
    <style>body{padding:2rem;font-family:sans-serif} .placa-badge{display:inline-block;padding:4px 10px;border:2px solid #ccc;border-radius:4px;font-family:monospace;font-weight:700;letter-spacing:1px}</style>
    </head><body>${card.innerHTML}<script>setTimeout(()=>{window.print();window.close()},500)<\/script></body></html>`);
}
