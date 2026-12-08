/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * É o primeiro dos arquivos do projeto a ser carregado: as outras telas usam as funções daqui.
 */

/**
 * Funções compartilhadas por todas as telas: chamada à API REST com o token JWT (guardado no
 * localStorage e enviado no cabeçalho Authorization), sessão do usuário, download de CSV e utilidades
 * de interface (formatação de moeda, data e status, lista de UFs, escape de HTML contra XSS e mensagens toast).
 */
// API Helper - TechMotors Frontend
// Todas as rotas do back-end começam com /api. Como o front é servido pelo mesmo servidor, não precisa do domínio.
const API_BASE = '/api';

/**
 * Obtém o token JWT da sessão atual armazenado no `localStorage` do navegador.
 *
 * @returns {string|null} Token JWT da sessão ou `null` quando não autenticado.
 */
function getToken() {
  // localStorage é um armazenamento do navegador que continua salvo mesmo depois de fechar a aba.
  // Só guarda texto: por isso o usuário é salvo com JSON.stringify e lido de volta com JSON.parse.
  return localStorage.getItem('tm_token');
}

/**
 * Recupera os dados básicos do usuário autenticado (`id`, `nome`, `email`, `tipo`, `status`, `foto_url`)
 * persistidos no `localStorage`.
 *
 * @returns {Object|null} Objeto do usuário autenticado ou `null` caso não haja sessão ativa.
 */
function getUser() {
  const u = localStorage.getItem('tm_user');
  return u ? JSON.parse(u) : null;
}

/**
 * Persiste o token JWT e os dados do usuário no `localStorage` após login, cadastro ou atualização de perfil.
 *
 * @param {string} token Token JWT assinado retornado pela API.
 * @param {Object} user Dados de identificação e perfil do usuário autenticado.
 * @returns {void}
 */
function setAuth(token, user) {
  localStorage.setItem('tm_token', token);
  localStorage.setItem('tm_user', JSON.stringify(user));
}

/**
 * Remove o token JWT e os dados do usuário do `localStorage`, encerrando a sessão local.
 *
 * @returns {void}
 */
function clearAuth() {
  localStorage.removeItem('tm_token');
  localStorage.removeItem('tm_user');
}

/**
 * Verifica se existe um token JWT armazenado localmente indicando sessão ativa.
 *
 * @returns {boolean} `true` quando há token salvo, `false` caso contrário.
 */
function isLogado() {
  // !! converte qualquer valor em true/false: texto preenchido vira true; null vira false.
  return !!getToken();
}

/**
 * Executa uma requisição HTTP JSON autenticada para a API REST do TechMotors,
 * injetando automaticamente o cabeçalho `Authorization: Bearer` e redirecionando para a tela de login
 * caso a sessão tenha expirado (HTTP 401).
 *
 * @param {string} endpoint Caminho relativo do recurso na API (ex.: `'/cliente/home'`).
 * @param {Object} [options={}] Opções do `fetch` (`method`, `body`, `headers`).
 * @returns {Promise<Object>} Resposta JSON decodificada devolvida pelo backend.
 * @throws {Error|Object} Lança `Error('Sessão expirada')` em HTTP 401 ou objeto `{ status, error, ... }` nas demais falhas.
 */
async function api(endpoint, options = {}) {
  const token = getToken();
  // Cabeçalhos da requisição: avisa que o corpo vai em JSON e, se houver login, envia o token
  // no formato "Bearer <token>", que o middleware autenticar do back-end confere.
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  // ...options copia as opções recebidas (method, body...) por cima das padrões.
  const config = {
    headers,
    ...options
  };

  if (options.body && typeof options.body === 'object') {
    config.body = JSON.stringify(options.body);
  }

  // fetch é a função do navegador que faz a requisição HTTP. await espera a resposta chegar
  // sem travar a página (por isso a função é async).
  const res = await fetch(`${API_BASE}${endpoint}`, config);

  if (res.status === 401) {
    clearAuth();
    navegarPara('login');
    throw new Error('Sessão expirada');
  }

  const data = await res.json();

  if (!res.ok) {
    throw { status: res.status, ...data };
  }

  return data;
}

/**
 * Envia arquivos via `multipart/form-data` para a API (como fotos de vistoria e atendimento da Ordem de Serviço),
 * deixando o navegador definir automaticamente o cabeçalho `Content-Type` com o boundary adequado.
 *
 * @param {string} endpoint Caminho relativo da rota de upload (ex.: `'/oficina/agendamento/1/fotos'`).
 * @param {FormData} formData Instância de `FormData` contendo o arquivo a ser enviado.
 * @returns {Promise<Object>} Payload JSON retornado pelo servidor após o processamento do upload.
 * @throws {Error|Object} Lança erro de sessão expirada (401) ou objeto `{ status, error }` se o upload for recusado.
 */
async function apiUpload(endpoint, formData) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${endpoint}`, { method: 'POST', headers, body: formData });
  if (res.status === 401) {
    clearAuth();
    navegarPara('login');
    throw new Error('Sessão expirada');
  }
  const data = await res.json();
  if (!res.ok) {
    throw { status: res.status, ...data };
  }
  return data;
}

/**
 * Realiza o download autenticado de relatórios CSV de métricas (da oficina ou do painel administrativo)
 * e dispara a gravação do arquivo no navegador via URL temporária de `Blob`.
 *
 * @param {string} endpoint Rota de exportação da API (ex.: `'/oficina/metricas/exportar'`).
 * @param {string} filename Nome sugerido para salvar o arquivo CSV no dispositivo do usuário.
 * @returns {Promise<void>}
 * @throws {Error|Object} Lança erro caso a sessão tenha expirado (401) ou a exportação retorne status de falha.
 */
async function baixarCsv(endpoint, filename) {
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${endpoint}`, { headers });
  if (response.status === 401) {
    clearAuth();
    navegarPara('login');
    throw new Error('Sessão expirada');
  }
  if (!response.ok) {
    const data = await response.json();
    throw { status: response.status, ...data };
  }

  // Blob é o conteúdo do arquivo recebido. URL.createObjectURL cria um endereço temporário para ele;
  // um link <a download> invisível é criado, clicado e removido, o que faz o navegador baixar o arquivo.
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

// Helpers de formatação

/**
 * Formata uma string de data/hora ISO para o padrão brasileiro `dd/mm/aaaa hh:mm`.
 *
 * @param {string|Date|null|undefined} d Data/hora a ser formatada.
 * @returns {string} Data e hora formatadas em `pt-BR` ou string vazia se o valor for nulo.
 */
function fmtData(d) {
  if (!d) return '';
  // toLocaleDateString e toLocaleTimeString escrevem a data e a hora no padrão do Brasil (pt-BR).
  const dt = new Date(d);
  return dt.toLocaleDateString('pt-BR') + ' ' + dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

/**
 * Formata uma data `AAAA-MM-DD` (com ou sem hora) no padrão brasileiro `dd/mm/aaaa`, acrescentando
 * ` às HH:mm` quando houver hora (ex.: `08/12/2026 às 10:00`). Lê o texto direto, sem `new Date`,
 * para a data não mudar de dia por causa do fuso. É o formato único de data das telas e avisos.
 *
 * @param {string} data Data `AAAA-MM-DD` (aceita também `AAAA-MM-DD HH:MM[:SS]` e `AAAA-MM-DDTHH:MM`).
 * @param {string} [hora] Hora `HH:MM`; sem ela, usa a hora contida em `data`, se houver.
 * @returns {string} Data no formato `dd/mm/aaaa` (com ` às HH:mm` quando houver hora) ou o texto original.
 */
function fmtDataBR(data, hora) {
  const partes = /^([0-9]{4})-([0-9]{2})-([0-9]{2})(?:[ T]([0-9]{2}:[0-9]{2}))?/.exec(String(data || ''));
  if (!partes) return data ? String(data) : '';
  const [, ano, mes, dia, horaDaData] = partes;
  const horaFinal = String(hora || horaDaData || '').substring(0, 5);
  return `${dia}/${mes}/${ano}${horaFinal ? ` às ${horaFinal}` : ''}`;
}

/**
 * Troca, dentro de um texto já pronto, as datas `AAAA-MM-DD` por `dd/mm/aaaa` (via `fmtDataBR`).
 * Usada só na exibição das notificações gravadas antes do formato brasileiro: o texto salvo
 * no banco não é alterado (ex.: "para 2026-12-08 às 10:00" aparece como "para 08/12/2026 às 10:00").
 *
 * @param {string|null|undefined} texto Texto da notificação.
 * @returns {string} Texto com as datas no formato `dd/mm/aaaa`.
 */
function fmtDatasNoTexto(texto) {
  // A regex encontra cada data AAAA-MM-DD no meio do texto e a função troca cada uma pelo formato dd/mm/aaaa.
  return String(texto || '').replace(/(?<![0-9])[0-9]{4}-[0-9]{2}-[0-9]{2}(?![0-9])/g, (data) => fmtDataBR(data));
}

/**
 * Siglas das 26 UFs e do Distrito Federal para as listas suspensas de UF (cadastro de oficina e perfil).
 * O back-end valida contra a mesma lista (backend/src/utils/enderecos.ts).
 */
const UFS_BRASIL = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA',
  'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];

/**
 * Gera o HTML da lista suspensa de UF: a primeira opção vazia ("UF") e as 27 siglas de `UFS_BRASIL`.
 * O valor inicial é aplicado depois com `selecionarUf` (equivale a `select.value = 'DF'`).
 *
 * @param {string} id Atributo `id` do `<select>` (o mesmo que o formulário lê ao montar o payload).
 * @param {boolean} [obrigatorio=true] Se `true`, marca o campo como `required`.
 * @returns {string} HTML do `<select class="form-select">`.
 */
function htmlSelectUf(id, obrigatorio = true) {
  // map transforma cada sigla em uma <option> e join('') junta todas num texto só.
  const opcoes = UFS_BRASIL.map(uf => `<option value="${uf}">${uf}</option>`).join('');
  return `<select id="${id}" class="form-select" ${obrigatorio ? 'required' : ''}><option value="">UF</option>${opcoes}</select>`;
}

/**
 * Seleciona na lista suspensa a UF informada (valor padrão ou salvo no perfil). Siglas fora da lista
 * deixam a opção vazia "UF" selecionada, obrigando o usuário a escolher.
 *
 * @param {HTMLSelectElement|null} select Lista suspensa gerada por `htmlSelectUf`.
 * @param {string|null|undefined} uf Sigla a selecionar (aceita minúsculas e espaços).
 * @returns {void}
 */
function selecionarUf(select, uf) {
  if (!select) return;
  const sigla = String(uf || '').trim().toUpperCase();
  select.value = UFS_BRASIL.includes(sigla) ? sigla : '';
}

/**
 * Formata um valor numérico monetário em Reais (`R$ 0,00`), exibindo `'A combinar'` quando o valor
 * for zero, nulo ou indefinido.
 *
 * @param {number|string|null|undefined} v Valor monetário do serviço ou total.
 * @returns {string} Valor formatado em moeda brasileira ou `'A combinar'`.
 */
function fmtMoney(v) {
  if (v === null || v === undefined || v === 0) return 'A combinar';
  return 'R$ ' + parseFloat(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
}

/**
 * Traduz o identificador interno de status (de agendamento, aprovação de oficina ou conta de usuário)
 * para um rótulo legível em português.
 *
 * @param {string} s Código interno de status (ex.: `'em_andamento'`, `'pendente_aprovacao'`).
 * @returns {string} Rótulo amigável correspondente ao status.
 */
function fmtStatus(s) {
  const m = {
    'solicitado': 'Solicitado', 'confirmado': 'Confirmado', 'em_andamento': 'Em andamento', 'concluido': 'Concluído',
    'cancelado': 'Cancelado', 'recusado': 'Recusado',
    'pendente': 'Pendente', 'aprovada': 'Aprovada', 'rejeitada': 'Rejeitada',
    'ativo': 'Ativo', 'inativo': 'Inativo', 'bloqueado': 'Bloqueado', 'pendente_aprovacao': 'Aguardando Aprovação'
  };
  // Procura a tradução no objeto; se o status não estiver na lista, mostra o próprio código.
  return m[s] || s;
}

/**
 * Gera o elemento HTML `<span class="badge ...">` estilizado com a cor semântica do Bootstrap
 * correspondente ao status informado.
 *
 * @param {string} s Código interno do status.
 * @returns {string} HTML da badge de status.
 */
function badgeStatus(s) {
  const c = {
    'solicitado': 'warning', 'confirmado': 'primary', 'em_andamento': 'tm-info', 'concluido': 'success',
    'cancelado': 'secondary', 'recusado': 'danger',
    'pendente': 'warning', 'aprovada': 'success', 'rejeitada': 'danger',
    'pendente_aprovacao': 'warning', 'ativo': 'success', 'bloqueado': 'danger', 'inativo': 'secondary'
  }[s] || 'secondary';
  return `<span class="badge bg-${c}">${fmtStatus(s)}</span>`;
}

/**
 * Renderiza a representação visual de avaliação de 0 a 5 estrelas (`★`/`☆`), acompanhada
 * opcionalmente da nota média formatada e do total de avaliações recebidas pela oficina.
 *
 * @param {number|string} nota Nota média da oficina (de 0 a 5).
 * @param {number} [total] Quantidade total de avaliações consideradas no cálculo.
 * @returns {string} HTML contendo as estrelas e o resumo numérico.
 */
function estrelas(nota, total) {
  let html = '';
  // Cinco posições: estrela cheia enquanto a posição for menor que a nota arredondada, vazia nas demais.
  for (let i = 0; i < 5; i++) html += i < Math.round(nota) ? '★' : '☆';
  if (total !== undefined) html += ` <span class="text-muted ms-1">${parseFloat(nota).toFixed(1)} (${total})</span>`;
  return `<span class="estrelas">${html}</span>`;
}

/**
 * Escapa caracteres especiais HTML (`<`, `>`, `&`) em textos dinâmicos antes de injetá-los via `innerHTML`,
 * prevenindo vulnerabilidades de Cross-Site Scripting (XSS) no frontend.
 *
 * @param {string|null|undefined} s Texto bruto potencialmente não confiável.
 * @returns {string} Texto com entidades HTML escapadas de forma segura.
 */
function escapeHtml(s) {
  if (!s) return '';
  const div = document.createElement('div');
  // Truque para escapar o HTML: o texto entra pelo textContent (que nunca interpreta tags)
  // e sai pelo innerHTML já com < > & convertidos. Assim um nome como <script> aparece como texto e não executa.
  div.textContent = s;
  return div.innerHTML;
}

/**
 * Escapa texto destinado a atributos HTML (como `value="..."` ou parâmetros inline), convertendo
 * também aspas duplas (`&quot;`) e simples (`&#39;`) além das entidades básicas tratadas por `escapeHtml`.
 *
 * @param {string|null|undefined} s Texto a ser inserido dentro de um atributo HTML.
 * @returns {string} String segura para uso em atributos HTML.
 */
function escapeAttr(s) {
  return escapeHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * Exibe uma notificação flutuante temporária (Toast) no canto da tela com remoção automática após 5 segundos.
 *
 * @param {string} msg Mensagem a ser apresentada ao usuário.
 * @param {'info'|'success'|'error'|'warning'} [type='info'] Categoria visual da notificação.
 * @returns {void}
 */
function showToast(msg, type = 'info') {
  const container = document.getElementById('toast-container');
  const cls = { info: 'bg-info', success: 'bg-success', error: 'bg-danger', warning: 'bg-warning' }[type] || 'bg-info';
  const toast = document.createElement('div');
  toast.className = `toast show align-items-center text-white ${cls} border-0 mb-2`;
  toast.setAttribute('role', 'alert');
  toast.innerHTML = `
    <div class="d-flex">
      <div class="toast-body">${escapeHtml(msg)}</div>
      <button type="button" class="btn-close btn-close-white me-2 m-auto" onclick="this.closest('.toast').remove()"></button>
    </div>`;
  container.appendChild(toast);
  // setTimeout agenda uma função para daqui a 5000 ms (5 segundos): a mensagem some sozinha.
  setTimeout(() => toast.remove(), 5000);
}
