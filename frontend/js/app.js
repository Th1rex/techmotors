/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * É o último arquivo carregado, porque usa funções de todos os outros. Ele é o "roteador" da SPA
 * (Single Page Application, aplicação de página única): a página nunca é recarregada; só o conteúdo
 * de #app-content é trocado conforme o trecho da URL depois do # (o "hash").
 */

/**
 * Roteador da SPA (aplicação de página única) e menus por perfil.
 *
 * O servidor sempre entrega o mesmo index.html; a tela muda pelo hash da URL (#login, #cliente-busca,
 * #oficina-agenda...). handleRoute lê o hash a cada "hashchange", redireciona o usuário logado para o
 * painel do seu perfil (oficina ainda não aprovada vai para a tela de aguardo) e chama a função render*
 * da tela. renderNavbar monta o menu conforme o perfil (cliente, oficina ou administrador).
 */
// TechMotors SPA Router
// Variáveis globais com let podem mudar de valor: a página atual e a situação de aprovação da oficina logada.
let currentPage = '';
let oficinaStatusAprovacao = null;

/**
 * Atualiza o hash da URL para navegar entre as telas da Single Page Application (SPA),
 * serializando parâmetros opcionais como query string após o identificador da página.
 *
 * @param {string} page Identificador da rota interna (ex.: `'cliente-home'`, `'oficina-agenda'`).
 * @param {Object} [params={}] Parâmetros chave-valor anexados ao hash (ex.: `{ id: 5 }`).
 * @returns {void}
 */
function navegarPara(page, params = {}) {
  // URLSearchParams transforma { id: 5 } em "id=5". Trocar window.location.hash muda a URL sem recarregar
  // a página e dispara o evento "hashchange", que chama o handleRoute.
  const hash = page + (Object.keys(params).length ? '?' + new URLSearchParams(params).toString() : '');
  window.location.hash = hash;
}

/**
 * Extrai o nome da página ativa e os parâmetros de consulta (`URLSearchParams`) a partir do `window.location.hash`.
 *
 * @returns {{ page: string, params: URLSearchParams }} Objeto contendo a rota atual e seus parâmetros.
 */
function getHashParams() {
  const hash = window.location.hash.slice(1);
  // slice(1) tirou o # do início; split separa "cliente-oficina?id=5" em "cliente-oficina" e "id=5".
  const [page, queryStr] = hash.split('?');
  const params = new URLSearchParams(queryStr || '');
  return { page: page || '', params };
}

/**
 * Renderiza dinamicamente os links da barra de navegação superior (Navbar) de acordo com o perfil
 * do usuário autenticado (`cliente`, `oficina` aprovada/pendente ou `admin`), destaca a rota ativa
 * e dispara a verificação assíncrona do contador de notificações não lidas.
 *
 * @returns {void}
 */
function renderNavbar() {
  const user = getUser();
  const nav = document.getElementById('navbar-content');

  let links = '';
  let authArea = '';

  if (user) {
    if (user.tipo === 'cliente') {
      links = `
        <li class="nav-item"><a class="nav-link" href="#cliente-home"><i class="bi bi-house"></i> Início</a></li>
        <li class="nav-item"><a class="nav-link" href="#cliente-busca"><i class="bi bi-search"></i> Buscar</a></li>
        <li class="nav-item"><a class="nav-link" href="#cliente-agendamentos"><i class="bi bi-calendar-check"></i> Agendamentos</a></li>
        <li class="nav-item"><a class="nav-link" href="#cliente-historico"><i class="bi bi-clock-history"></i> Histórico</a></li>
        <li class="nav-item"><a class="nav-link" href="#cliente-favoritos"><i class="bi bi-heart"></i> Favoritos</a></li>
        <li class="nav-item"><a class="nav-link" href="#cliente-veiculos"><i class="bi bi-car-front"></i> Veículos</a></li>
        <li class="nav-item"><a class="nav-link position-relative" href="#cliente-notificacoes"><i class="bi bi-bell"></i> <span id="notif-badge" class="d-none badge bg-danger position-absolute" style="top:2px;right:2px;font-size:.6rem;padding:2px 5px">0</span></a></li>`;
    } else if (user.tipo === 'oficina') {
      links = oficinaStatusAprovacao === 'aprovada' ? `
        <li class="nav-item"><a class="nav-link" href="#oficina-agenda"><i class="bi bi-calendar-week"></i> Agenda</a></li>
        <li class="nav-item"><a class="nav-link" href="#oficina-solicitacoes"><i class="bi bi-kanban"></i> Solicitações</a></li>
        <li class="nav-item"><a class="nav-link" href="#oficina-disponibilidade"><i class="bi bi-clock"></i> Disponibilidade</a></li>
        <li class="nav-item"><a class="nav-link" href="#oficina-bloqueios"><i class="bi bi-ban"></i> Bloqueios</a></li>
        <li class="nav-item"><a class="nav-link" href="#oficina-servicos"><i class="bi bi-tools"></i> Serviços</a></li>
        <li class="nav-item"><a class="nav-link" href="#oficina-metricas"><i class="bi bi-graph-up"></i> Métricas</a></li>
        <li class="nav-item"><a class="nav-link position-relative" href="#oficina-notificacoes"><i class="bi bi-bell"></i> <span id="notif-badge-ofi" class="d-none badge bg-danger position-absolute" style="top:2px;right:2px;font-size:.6rem;padding:2px 5px">0</span></a></li>` : `
        <li class="nav-item"><a class="nav-link" href="#oficina-aguardando"><i class="bi bi-hourglass-split"></i> Aprovação</a></li>`;
    } else if (user.tipo === 'admin') {
      links = `
        <li class="nav-item"><a class="nav-link" href="#admin-dashboard"><i class="bi bi-speedometer2"></i> Dashboard</a></li>
        <li class="nav-item"><a class="nav-link" href="#admin-pendentes"><i class="bi bi-hourglass-split"></i> Aprovações</a></li>
        <li class="nav-item"><a class="nav-link" href="#admin-usuarios"><i class="bi bi-people"></i> Usuários</a></li>
        <li class="nav-item"><a class="nav-link" href="#admin-ranking"><i class="bi bi-trophy"></i> Ranking</a></li>
        <li class="nav-item"><a class="nav-link" href="#admin-avaliacoes"><i class="bi bi-chat-square-quote"></i> Avaliações</a></li>
        <li class="nav-item"><a class="nav-link position-relative" href="#admin-notificacoes"><i class="bi bi-bell"></i> <span id="notif-badge-admin" class="d-none badge bg-danger position-absolute" style="top:2px;right:2px;font-size:.6rem;padding:2px 5px">0</span></a></li>`;
    }
    authArea = `
      <li class="nav-item dropdown">
        <a class="nav-link dropdown-toggle" data-bs-toggle="dropdown">
          ${user.foto_url
            ? `<img src="${user.foto_url}" class="rounded-circle me-1" style="width:28px;height:28px;object-fit:cover">`
            : `<i class="bi bi-person-circle"></i>`} ${escapeHtml(user.nome)}
        </a>
        <ul class="dropdown-menu dropdown-menu-end">
          ${user.tipo !== 'oficina' || oficinaStatusAprovacao === 'aprovada' ? '<li><a class="dropdown-item" href="#perfil"><i class="bi bi-person-gear"></i> Meu Perfil</a></li>' : ''}
          ${user.tipo !== 'oficina' || oficinaStatusAprovacao === 'aprovada' ? '<li><hr class="dropdown-divider"></li>' : ''}
          <li><hr class="dropdown-divider"></li>
          <li><a class="dropdown-item" href="#" onclick="logout()"><i class="bi bi-box-arrow-right"></i> Sair</a></li>
        </ul>
      </li>`;
  } else {
    authArea = `
      <li class="nav-item"><a class="nav-link" href="#login">Entrar</a></li>
      <li class="nav-item"><a class="nav-link btn btn-tm-accent text-white px-3 ms-2" href="#cadastro">Cadastrar</a></li>
`;
  }

  // Monta o menu com os links do perfil (à esquerda) e a área de login ou do usuário (à direita).
  nav.innerHTML = `
    <ul class="navbar-nav me-auto">${links}</ul>
    <ul class="navbar-nav ms-auto">${authArea}</ul>`;

  // Highlight active nav link
  const currentHash = window.location.hash.split('?')[0];
  nav.querySelectorAll('.nav-link[href]').forEach(link => {
    const href = link.getAttribute('href');
    if (href && href === currentHash) {
      link.classList.add('active');
    } else {
      link.classList.remove('active');
    }
  });

  // Check notification badge
  if (user && user.tipo === 'cliente') {
    checkNotifBadge();
  }
  if (user && user.tipo === 'oficina') {
    if (oficinaStatusAprovacao === 'aprovada') checkNotifBadgeOficina();
  }
  if (user && user.tipo === 'admin') {
    checkNotifBadgeAdmin();
  }
}

/**
 * Encerra a sessão do usuário atual, limpa os dados do `localStorage`, atualiza a barra de navegação
 * e redireciona para a página inicial pública (Landing Page).
 *
 * @returns {void}
 */
function logout() {
  clearAuth();
  renderNavbar();
  navegarPara('');
}

/**
 * Controlador principal de roteamento da SPA acionado no carregamento inicial e em mudanças de hash (`hashchange`).
 * Verifica o status de aprovação cadastral quando o usuário logado é uma oficina, redireciona usuários
 * autenticados que acessam a raiz para seu respectivo painel e invoca o renderizador da tela correspondente.
 *
 * @returns {Promise<void>}
 */
async function handleRoute() {
  const { page, params } = getHashParams();
  const fullHash = window.location.hash;
  // Evita re-renderização duplicada quando o hash completo não sofreu alteração
  if (fullHash === handleRoute._lastHash) return;
  handleRoute._lastHash = fullHash;
  currentPage = page;

  const content = document.getElementById('app-content');
  const user = getUser();

  if (user && user.tipo === 'oficina') {
    oficinaStatusAprovacao = null;
    try {
      const data = await api('/oficina/status');
      oficinaStatusAprovacao = data.oficina?.status_aprovacao || 'pendente';
    } catch (err) {
      if (err.status === 401) return;
      content.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.error || 'Não foi possível verificar a aprovação da oficina.')}</div>`;
      renderNavbar();
      return;
    }
    // Bloqueia acesso às telas operacionais enquanto a oficina não estiver aprovada pelo administrador
    if (oficinaStatusAprovacao !== 'aprovada' && page !== 'oficina-aguardando') {
      renderNavbar();
      navegarPara('oficina-aguardando');
      return;
    }
  }

  // Redirect if logged in and going to home
  if (!page && user) {
    if (user.tipo === 'cliente') { navegarPara('cliente-home'); return; }
    if (user.tipo === 'oficina') { navegarPara(oficinaStatusAprovacao === 'aprovada' ? 'oficina-agenda' : 'oficina-aguardando'); return; }
    if (user.tipo === 'admin') { navegarPara('admin-dashboard'); return; }
  }

  renderNavbar();

  try {
    // switch compara o nome da página com cada case e chama a função render... da tela (definidas nos
    // arquivos pages-*.js). break encerra o switch; default é usado quando nenhum case combina.
    switch (page) {
      case '': case 'home': renderLanding(content); break;
      case 'login': renderLogin(content); break;
      case 'cadastro': renderCadastro(content, params); break;
      case 'perfil': await renderPerfil(content); break;
      case 'esqueci-senha': renderEsqueciSenha(content); break;
      case 'redefinir-senha': renderRedefinirSenha(content, params); break;
      // Cliente
      case 'cliente-home': await renderClienteHome(content); break;
      case 'cliente-busca': await renderClienteBusca(content, params); break;
      case 'cliente-oficina': await renderClienteOficina(content, params); break;
      case 'cliente-agendar': await renderClienteAgendar(content, params); break;
      case 'cliente-agendamentos': await renderClienteAgendamentos(content); break;
      case 'cliente-historico': await renderClienteHistorico(content); break;
      case 'cliente-favoritos': await renderClienteFavoritos(content); break;
      case 'cliente-notificacoes': await renderClienteNotificacoes(content); break;
      case 'cliente-comprovante': await renderClienteComprovante(content, params); break;
      case 'cliente-veiculos': await renderClienteVeiculos(content); break;
      case 'cliente-avaliar': await renderClienteAvaliar(content, params); break;
      // Oficina
      case 'oficina-agenda': await renderOficinaAgenda(content, params); break;
      case 'oficina-solicitacoes': await renderOficinaSolicitacoes(content, params); break;
      case 'oficina-os': await renderOficinaOS(content, params); break;
      case 'oficina-disponibilidade': await renderOficinaDisponibilidade(content); break;
      case 'oficina-bloqueios': await renderOficinaBloqueios(content); break;
      case 'oficina-servicos': await renderOficinaServicos(content); break;
      case 'oficina-perfil': await renderOficinaPerfil(content); break;
      case 'oficina-metricas': await renderOficinaMetricas(content); break;
      case 'oficina-notificacoes': await renderOficinaNotificacoes(content); break;
      case 'oficina-aguardando': await renderOficinaAguardando(content); break;
      // Admin
      case 'admin-dashboard': await renderAdminDashboard(content); break;
      case 'admin-pendentes': await renderAdminPendentes(content); break;
      case 'admin-oficina': await renderAdminOficina(content, params); break;
      case 'admin-usuarios': await renderAdminUsuarios(content, params); break;
      case 'admin-usuario': await renderAdminUsuarioDetalhe(content, params); break;
      case 'admin-ranking': await renderAdminRanking(content); break;
      case 'admin-avaliacoes': await renderAdminAvaliacoes(content); break;
      case 'admin-notificacoes': await renderAdminNotificacoes(content); break;
      default: content.innerHTML = '<div class="alert alert-warning">Página não encontrada.</div>';
    }
  } catch (err) {
    if (err.status === 401) return;
    content.innerHTML = `<div class="alert alert-danger">Erro: ${escapeHtml(err.message || err.error || 'Erro desconhecido')}</div>`;
  }
}

/**
 * Renderiza a página inicial de apresentação pública (Landing Page) do TechMotors
 * com chamadas de cadastro rápido para proprietários de veículos (`Sou Cliente`) e estabelecimentos (`Sou Oficina`).
 *
 * @param {HTMLElement} el Elemento contêiner principal (`#app-content`) onde a página será injetada.
 * @returns {void}
 */
function renderLanding(el) {
  el.innerHTML = `
    <div class="hero text-center">
      <div class="container">
        <h1 class="display-4 fw-bold anim-up" style="--d:.05s"><i class="bi bi-wrench-adjustable-circle"></i> <span class="hero-title">TechMotors</span></h1>
        <p class="lead anim-up" style="--d:.18s">Agende serviços automotivos em oficinas de confiança — sem complicação</p>
        <div class="mt-4 anim-up" style="--d:.3s">
          <a href="#cadastro?tipo=cliente" class="btn btn-tm-accent btn-lg me-2"><i class="bi bi-person-plus"></i> Sou Cliente</a>
          <a href="#cadastro?tipo=oficina" class="btn btn-light btn-lg"><i class="bi bi-shop"></i> Sou Oficina</a>
        </div>
      </div>
    </div>
    <div class="row mt-5 g-4">
      <div class="col-md-4 anim-up" style="--d:.42s"><div class="card card-feature p-4 h-100 text-center">
        <i class="bi bi-search categoria-icon"></i><h5 class="mt-3">Encontre oficinas</h5>
        <p class="text-muted">Busque por serviço, localização e veja avaliações reais.</p>
      </div></div>
      <div class="col-md-4 anim-up" style="--d:.52s"><div class="card card-feature p-4 h-100 text-center">
        <i class="bi bi-calendar-check categoria-icon"></i><h5 class="mt-3">Agende em segundos</h5>
        <p class="text-muted">Escolha data e horário e receba confirmação imediata.</p>
      </div></div>
      <div class="col-md-4 anim-up" style="--d:.62s"><div class="card card-feature p-4 h-100 text-center">
        <i class="bi bi-shield-check categoria-icon"></i><h5 class="mt-3">Pagamento presencial</h5>
        <p class="text-muted">Sem intermediação financeira — você paga direto na oficina.</p>
      </div></div>
    </div>`;
}

/**
 * Consulta a quantidade de notificações não lidas do cliente autenticado e atualiza o contador
 * visual (`#notif-badge`) no ícone de sino da barra de navegação.
 *
 * @returns {Promise<void>}
 */
async function checkNotifBadge() {
  try {
    const data = await api('/cliente/notificacoes');
    const badge = document.getElementById('notif-badge');
    if (badge) {
      if (data.nao_lidas > 0) {
        badge.textContent = data.nao_lidas > 9 ? '9+' : data.nao_lidas;
        badge.classList.remove('d-none');
      } else {
        badge.classList.add('d-none');
      }
    }
  } catch(e) {}
}

/**
 * Consulta a quantidade de notificações não lidas da oficina aprovada e atualiza o contador
 * visual (`#notif-badge-ofi`) no ícone de sino da barra de navegação.
 *
 * @returns {Promise<void>}
 */
async function checkNotifBadgeOficina() {
  try {
    const data = await api('/oficina/notificacoes');
    const badge = document.getElementById('notif-badge-ofi');
    if (badge) {
      if (data.nao_lidas > 0) {
        badge.textContent = data.nao_lidas > 9 ? '9+' : data.nao_lidas;
        badge.classList.remove('d-none');
      } else {
        badge.classList.add('d-none');
      }
    }
  } catch(e) {}
}

/**
 * Consulta a quantidade de notificações não lidas do administrador e atualiza o contador
 * visual (`#notif-badge-admin`) no ícone de sino da barra de navegação.
 *
 * @returns {Promise<void>}
 */
async function checkNotifBadgeAdmin() {
  try {
    const data = await api('/admin/notificacoes');
    const badge = document.getElementById('notif-badge-admin');
    if (badge) {
      if (data.nao_lidas > 0) {
        badge.textContent = data.nao_lidas > 9 ? '9+' : data.nao_lidas;
        badge.classList.remove('d-none');
      } else {
        badge.classList.add('d-none');
      }
    }
  } catch(e) {}
}

// Init
// Início da aplicação: handleRoute roda toda vez que o hash da URL muda (clique em link, botão voltar).
// DOMContentLoaded dispara quando o HTML terminou de carregar: aí o menu e a primeira tela são desenhados.
window.addEventListener('hashchange', handleRoute);
window.addEventListener('DOMContentLoaded', () => {
  renderNavbar();
  handleRoute();
});
