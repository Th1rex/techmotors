/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: JavaScript (.js) que roda no NAVEGADOR do usuário (não no servidor).
 * O index.html carrega este arquivo com uma tag <script>. Não há import/export aqui: toda função declarada
 * fica "global", disponível para os outros arquivos .js e para os onclick="..." escritos no HTML.
 * Por isso a ordem dos <script> no index.html importa.
 * Telas de login, cadastro, "Meu Perfil", "Esqueci minha senha" e "Redefinir senha".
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
 * Telas de acesso e conta, comuns aos três perfis: login, cadastro (cliente com CPF ou oficina com CNPJ),
 * "Meu Perfil" (dados, foto e senha; para a oficina, também endereço e localização) e recuperação
 * de senha (pedido do link e definição da nova senha).
 */
// Login & Cadastro Pages

/**
 * Renderiza a tela de autenticação (Login) do TechMotors, gerenciando a submissão das credenciais,
 * bloqueio contra cliques duplicados, persistência do token JWT e redirecionamento automático
 * conforme o perfil do usuário (`cliente`, `oficina` ou `admin`).
 *
 * DESVIO CONHECIDO (Quadro 66 do TCC): o quadro "Contas de teste" exibe as contas e a
 * senha de demonstração; deveria aparecer só em ambiente de desenvolvimento.
 *
 * @param {HTMLElement} el Elemento contêiner principal (`#app-content`) onde o formulário será renderizado.
 * @returns {void}
 */
function renderLogin(el) {
  el.innerHTML = `
    <div class="row justify-content-center">
      <div class="col-md-5">
        <div class="card p-4">
          <h3 class="text-center mb-4"><i class="bi bi-box-arrow-in-right text-tm-primary"></i> Entrar</h3>
          <form id="form-login">
            <div class="mb-3">
              <label class="form-label">E-mail</label>
              <input type="email" id="login-email" class="form-control" required autofocus>
            </div>
            <div class="mb-3">
              <label class="form-label">Senha</label>
              <div class="input-group">
                <input type="password" id="login-senha" class="form-control" required>
                <button type="button" class="btn btn-outline-secondary" onclick="togglePass('login-senha', this)"><i class="bi bi-eye"></i></button>
              </div>
            </div>
            <button class="btn btn-tm-primary w-100 mb-3">Entrar</button>
            <div class="text-center mb-3"><a href="#esqueci-senha" class="small">Esqueci minha senha</a></div>
            <hr>
            <div class="text-center">Não tem conta? <a href="#cadastro">Cadastre-se</a></div>
          </form>
        </div>
        <div class="card p-3 mt-3 small">
          <strong>Contas de teste:</strong><br>
          Admin: admin@techmotors.com<br>
          Cliente: joao@email.com<br>
          Oficina aprovada: jm@oficina.com<br>
          <em>Senha: Senha@123</em>
        </div>
      </div>
    </div>`;

  // Ao enviar o formulário: o botão é desativado (evita clique duplo), o e-mail e a senha vão para
  // POST /api/auth/login e, se der certo, o token é salvo (setAuth) e o usuário vai para o painel do seu perfil.
  // O finally roda sempre, com sucesso ou erro, e reativa o botão.
  document.getElementById('form-login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.querySelector('#form-login button[type="submit"]');
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Entrando...';
    }

    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: {
          email: document.getElementById('login-email').value,
          senha: document.getElementById('login-senha').value
        }
      });
      setAuth(data.token, data.user);
      showToast('Login realizado!', 'success');
      renderNavbar();
      if (data.user.tipo === 'cliente') navegarPara('cliente-home');
      else if (data.user.tipo === 'oficina') navegarPara('oficina-agenda');
      else if (data.user.tipo === 'admin') navegarPara('admin-dashboard');
    } catch (err) {
      showToast(err.error || 'Erro ao fazer login', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Entrar';
      }
    }
  });
}

/**
 * Renderiza o formulário unificado de criação de conta para Pessoa Física (`cliente`, com validação de CPF)
 * ou Pessoa Jurídica (`oficina`, com validação de CNPJ e endereço comercial), aplicando máscaras em tempo real
 * e validando os requisitos de senha e aceite da LGPD antes de enviar à API.
 *
 * @param {HTMLElement} el Elemento contêiner principal onde a tela será injetada.
 * @param {URLSearchParams} params Parâmetros da URL contendo opcionalmente `tipo` (`'cliente'` ou `'oficina'`).
 * @returns {void}
 */
function renderCadastro(el, params) {
  let tipo = params.get('tipo') || 'cliente';
  if (!['cliente', 'oficina'].includes(tipo)) tipo = 'cliente';

  el.innerHTML = `
    <div class="row justify-content-center">
      <div class="col-md-7">
        <div class="card p-4">
          <h3 class="mb-3"><i class="bi bi-person-plus text-tm-primary"></i> Criar Conta</h3>
          <ul class="nav nav-pills mb-3">
            <li class="nav-item">
              <button type="button" class="nav-link ${tipo === 'cliente' ? 'active bg-tm-primary' : ''}" onclick="alternarTipoCad('cliente')">
                <i class="bi bi-person"></i> Pessoa Física
              </button>
            </li>
            <li class="nav-item">
              <button type="button" class="nav-link ${tipo === 'oficina' ? 'active bg-tm-primary' : ''}" onclick="alternarTipoCad('oficina')">
                <i class="bi bi-building"></i> Pessoa Jurídica
              </button>
            </li>
          </ul>
          <div id="erros-cadastro"></div>
          <form id="form-cadastro">
            <input type="hidden" id="cad-tipo" value="${tipo}">
            <div class="row g-3">
              <div class="col-md-6">
                <label class="form-label">Nome completo *</label>
                <input id="cad-nome" class="form-control" required>
              </div>
              <div class="col-md-6" id="campo-cpf-wrap" ${tipo === 'oficina' ? 'style="display:none"' : ''}>
                <label class="form-label">CPF *</label>
                <input id="cad-cpf" class="form-control" placeholder="000.000.000-00" inputmode="numeric" maxlength="14" aria-describedby="cad-cpf-feedback">
                <div id="cad-cpf-feedback" class="invalid-feedback">Informe um CPF válido.</div>
              </div>
              <div class="col-md-6" id="campo-cnpj-wrap" ${tipo !== 'oficina' ? 'style="display:none"' : ''}>
                <label class="form-label">CNPJ *</label>
                <input id="cad-cnpj" class="form-control" placeholder="00.000.000/0001-00" inputmode="text" maxlength="18" aria-describedby="cad-cnpj-feedback">
                <div id="cad-cnpj-feedback" class="invalid-feedback">Informe um CNPJ válido.</div>
              </div>
              <div class="col-12" id="campos-pj" ${tipo !== 'oficina' ? 'style="display:none"' : ''}>
                <div class="row g-3">
                  <div class="col-md-6"><label class="form-label">Nome Fantasia *</label><input id="cad-nome-fantasia" class="form-control"></div>
                  <div class="col-md-6"><label class="form-label">Razão Social</label><input id="cad-razao-social" class="form-control"></div>
                  <div class="col-md-8"><label class="form-label">Logradouro</label><input id="cad-logradouro" class="form-control"></div>
                  <div class="col-md-4"><label class="form-label">Número</label><input id="cad-numero" class="form-control"></div>
                  <!-- Desktop: Bairro 4 + Cidade 3 + UF 2 + CEP 3 = 12 colunas, com espaço para a sigla e a seta da UF.
                       Tablet (768-991px): o card é estreito e col-2 voltaria a cortar a UF, então usa duas linhas. -->
                  <div class="col-md-6 col-lg-4"><label class="form-label">Bairro</label><input id="cad-bairro" class="form-control"></div>
                  <div class="col-md-6 col-lg-3"><label class="form-label">Cidade</label><input id="cad-cidade" class="form-control" value="Brasília"></div>
                  <div class="col-md-4 col-lg-2"><label class="form-label" for="cad-uf">UF</label>${htmlSelectUf('cad-uf', tipo === 'oficina')}</div>
                  <div class="col-md-8 col-lg-3"><label class="form-label">CEP</label><input id="cad-cep" class="form-control"></div>
                </div>
              </div>
              <div class="col-md-6"><label class="form-label">E-mail *</label><input type="email" id="cad-email" class="form-control" required></div>
              <div class="col-md-6"><label class="form-label">Telefone</label><input id="cad-telefone" class="form-control" placeholder="(61) 9...."></div>
              <div class="col-md-6">
                <label class="form-label">Senha *</label>
                <div class="input-group">
                  <input type="password" id="cad-senha" class="form-control" required>
                  <button type="button" class="btn btn-outline-secondary" onclick="togglePass('cad-senha',this)"><i class="bi bi-eye"></i></button>
                </div>
              </div>
              <div class="col-md-6">
                <label class="form-label">Confirmar senha *</label>
                <div class="input-group">
                  <input type="password" id="cad-senha2" class="form-control" required>
                  <button type="button" class="btn btn-outline-secondary" onclick="togglePass('cad-senha2',this)"><i class="bi bi-eye"></i></button>
                </div>
              </div>
            </div>
            <div class="form-text mt-2"><i class="bi bi-info-circle"></i> Senha: mín. 8 caracteres, 1 maiúscula, 1 número, 1 caractere especial.</div>
            <div class="form-check mt-3">
              <input type="checkbox" id="cad-aceite" class="form-check-input" required>
              <label for="cad-aceite" class="form-check-label">Aceito os Termos de Uso e Política de Privacidade (LGPD).</label>
            </div>
            <button class="btn btn-tm-primary w-100 mt-4">Criar Conta</button>
          </form>
        </div>
      </div>
    </div>`;

  const campoCpf = document.getElementById('cad-cpf');
  const campoCnpj = document.getElementById('cad-cnpj');
  // UF padrão do cadastro (o id "cad-uf" é o mesmo que o payload lê abaixo)
  selecionarUf(document.getElementById('cad-uf'), 'DF');
  campoCpf.addEventListener('input', () => {
    campoCpf.value = formatarCpfCadastro(campoCpf.value);
    if (campoCpf.classList.contains('is-invalid')) validarDocumentoCadastro(campoCpf, validarCpfCadastro);
  });
  campoCnpj.addEventListener('input', () => {
    campoCnpj.value = formatarCnpjCadastro(campoCnpj.value);
    if (campoCnpj.classList.contains('is-invalid')) validarDocumentoCadastro(campoCnpj, validarCnpjCadastro);
  });
  campoCpf.addEventListener('blur', () => validarDocumentoCadastro(campoCpf, validarCpfCadastro));
  campoCnpj.addEventListener('blur', () => validarDocumentoCadastro(campoCnpj, validarCnpjCadastro));

  document.getElementById('form-cadastro').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = document.querySelector('#form-cadastro button[type="submit"]');

    const errosDiv = document.getElementById('erros-cadastro');
    errosDiv.innerHTML = '';
    const tipo = document.getElementById('cad-tipo').value;
    const body = {
      tipo,
      nome: document.getElementById('cad-nome').value.trim(),
      email: document.getElementById('cad-email').value.trim(),
      telefone: document.getElementById('cad-telefone').value.trim(),
      senha: document.getElementById('cad-senha').value,
      senha2: document.getElementById('cad-senha2').value,
      aceite: document.getElementById('cad-aceite').checked
    };

    // Validação local
    const errosLocal = [];
    if (!body.nome) errosLocal.push('Nome é obrigatório.');
    if (!body.email) errosLocal.push('E-mail é obrigatório.');
    if (!body.senha || body.senha.length < 8) errosLocal.push('Senha deve ter pelo menos 8 caracteres.');
    if (body.senha !== body.senha2) errosLocal.push('Senhas não conferem.');
    if (!body.aceite) errosLocal.push('Aceite os termos de uso.');

    if (tipo === 'cliente') {
      body.cpf = campoCpf.value.trim();
      if (!validarCpfCadastro(body.cpf)) {
        errosLocal.push('Informe um CPF válido.');
        validarDocumentoCadastro(campoCpf, validarCpfCadastro, true);
      }
    } else {
      body.cnpj = campoCnpj.value.trim();
      body.nome_fantasia = document.getElementById('cad-nome-fantasia').value.trim();
      body.razao_social = document.getElementById('cad-razao-social').value.trim();
      body.logradouro = document.getElementById('cad-logradouro').value.trim();
      body.numero = document.getElementById('cad-numero').value.trim();
      body.bairro = document.getElementById('cad-bairro').value.trim();
      body.cidade = document.getElementById('cad-cidade').value.trim();
      body.uf = document.getElementById('cad-uf').value.trim();
      body.cep = document.getElementById('cad-cep').value.trim();
      if (!validarCnpjCadastro(body.cnpj)) {
        errosLocal.push('Informe um CNPJ válido.');
        validarDocumentoCadastro(campoCnpj, validarCnpjCadastro, true);
      }
      if (!body.nome_fantasia) errosLocal.push('Nome fantasia é obrigatório.');
      if (!UFS_BRASIL.includes(body.uf)) errosLocal.push('Selecione a UF da oficina.');
    }

    if (errosLocal.length > 0) {
      errosDiv.innerHTML = errosLocal.map(e => `<div class="alert alert-danger py-2">${escapeHtml(e)}</div>`).join('');
      return;
    }

    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span>Criando conta...';
    }

    try {
      const data = await api('/auth/cadastro', { method: 'POST', body });
      setAuth(data.token, data.user);
      showToast('Cadastro realizado com sucesso!', 'success');
      renderNavbar();
      if (data.user.tipo === 'cliente') navegarPara('cliente-home');
      else navegarPara('oficina-aguardando');
    } catch (err) {
      const errosDiv = document.getElementById('erros-cadastro');
      if (err.errors) {
        errosDiv.innerHTML = err.errors.map(e => `<div class="alert alert-danger py-2">${escapeHtml(e)}</div>`).join('');
      } else {
        errosDiv.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.error || 'Erro ao cadastrar')}</div>`;
      }
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = 'Criar Conta';
      }
    }
  });
}

/**
 * Valida localmente um número de CPF no formulário de cadastro de cliente, verificando tamanho (11 dígitos),
 * rejeitando sequências repetidas e conferindo os dois dígitos verificadores por módulo 11.
 *
 * @param {string} valor CPF informado no campo de cadastro (com ou sem pontuação).
 * @returns {boolean} `true` quando o CPF é matematicamente válido.
 */
function validarCpfCadastro(valor) {
  // Mesma regra de CPF do back-end (utils/documentos.ts), repetida aqui para avisar o usuário enquanto
  // ele digita. A validação que vale de verdade é a do servidor: o navegador pode ser burlado.
  const cpf = valor.replace(/\D/g, '');
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;
  const calcularDigito = (base, pesos) => {
    const resto = [...base].reduce((soma, digito, indice) => soma + Number(digito) * pesos[indice], 0) % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  return calcularDigito(cpf.slice(0, 9), [10, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(cpf[9]) &&
    calcularDigito(cpf.slice(0, 10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]) === Number(cpf[10]);
}

/**
 * Converte um caractere alfanumérico de CNPJ para seu peso inteiro (`ASCII - 48`) conforme
 * especificação técnica da Receita Federal.
 *
 * @param {string} caractere Caractere único (`0-9` ou `A-Z`).
 * @returns {number} Valor numérico correspondente para cálculo do dígito verificador.
 */
function valorCaractereCnpjCadastro(caractere) {
  return caractere.charCodeAt(0) - 48;
}

/**
 * Calcula um dígito verificador de CNPJ aplicando pesos cíclicos de 2 a 9 da direita para a esquerda em módulo 11.
 *
 * @param {string} base Base de 12 ou 13 caracteres do CNPJ.
 * @returns {number} Dígito verificador resultante (0 a 9).
 */
function calcularDigitoCnpjCadastro(base) {
  let peso = 2;
  let soma = 0;
  for (let indice = base.length - 1; indice >= 0; indice--) {
    soma += valorCaractereCnpjCadastro(base[indice]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/**
 * Valida localmente o CNPJ informado no cadastro de oficina mecânica, suportando CNPJ numérico
 * e alfanumérico de 14 posições com verificação dos dois dígitos finais.
 *
 * @param {string} valor CNPJ informado com ou sem máscara.
 * @returns {boolean} `true` se o CNPJ possuir formato e dígitos verificadores válidos.
 */
function validarCnpjCadastro(valor) {
  const cnpj = valor.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;
  return calcularDigitoCnpjCadastro(cnpj.slice(0, 12)) === Number(cnpj[12]) &&
    calcularDigitoCnpjCadastro(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

/**
 * Aplica a máscara `000.000.000-00` ao valor digitado no campo de CPF durante o cadastro.
 *
 * @param {string} valor Texto atual do input de CPF.
 * @returns {string} CPF formatado com pontos e hífen.
 */
function formatarCpfCadastro(valor) {
  const cpf = valor.replace(/\D/g, '').slice(0, 11);
  return cpf.replace(/^(\d{3})(\d)/, '$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

/**
 * Aplica a máscara `00.000.000/0000-00` ao valor digitado no campo de CNPJ durante o cadastro.
 *
 * @param {string} valor Texto atual do input de CNPJ.
 * @returns {string} CNPJ formatado em maiúsculas com pontos, barra e hífen.
 */
function formatarCnpjCadastro(valor) {
  const cnpj = valor.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 14);
  return cnpj.replace(/^(.{2})(.)/, '$1.$2').replace(/^(.{2})\.(.{3})(.)/, '$1.$2.$3')
    .replace(/^(.{2})\.(.{3})\.(.{3})(.)/, '$1.$2.$3/$4').replace(/(.{4})(.{1,2})$/, '$1-$2');
}

/**
 * Atualiza as classes visuais de validação do Bootstrap (`is-valid` / `is-invalid`) em um input
 * de documento (CPF ou CNPJ) conforme o resultado da função validadora.
 *
 * @param {HTMLInputElement} input Elemento de input do documento.
 * @param {function(string): boolean} validar Função validadora (`validarCpfCadastro` ou `validarCnpjCadastro`).
 * @param {boolean} [mostrarVazio=false] Se `true`, marca como inválido mesmo quando o campo estiver em branco.
 * @returns {boolean} Resultado booleano da validação do documento.
 */
function validarDocumentoCadastro(input, validar, mostrarVazio = false) {
  const valido = validar(input.value);
  const temValor = input.value.replace(/[^a-zA-Z0-9]/g, '').length > 0;
  const invalido = !valido && (temValor || mostrarVazio);
  // classList.toggle(classe, condição) liga ou desliga a classe: is-invalid deixa o campo vermelho e is-valid verde (Bootstrap).
  input.classList.toggle('is-invalid', invalido);
  input.classList.toggle('is-valid', valido);
  return valido;
}

/**
 * Alterna o formulário de cadastro entre os modos Pessoa Física (`cliente`, exibindo CPF)
 * e Pessoa Jurídica (`oficina`, exibindo CNPJ, nome fantasia, razão social e endereço).
 *
 * @param {'cliente'|'oficina'} tipo Tipo de conta selecionado nas abas do formulário.
 * @returns {void}
 */
function alternarTipoCad(tipo) {
  // style.display = 'none' esconde um bloco; '' volta a mostrar. Assim o mesmo formulário serve para cliente e oficina.
  document.getElementById('cad-tipo').value = tipo;
  document.getElementById('campo-cpf-wrap').style.display = tipo === 'cliente' ? '' : 'none';
  document.getElementById('campo-cnpj-wrap').style.display = tipo === 'oficina' ? '' : 'none';
  document.getElementById('campos-pj').style.display = tipo === 'oficina' ? '' : 'none';
  // A UF só é obrigatória para oficina; oculta, não pode travar o envio do cadastro de pessoa física
  document.getElementById('cad-uf').required = tipo === 'oficina';
  document.querySelectorAll('.nav-pills .nav-link').forEach((btn, i) => {
    btn.className = 'nav-link' + ((i === 0 && tipo === 'cliente') || (i === 1 && tipo === 'oficina') ? ' active bg-tm-primary' : '');
  });
}

/**
 * Alterna a visibilidade de um campo de senha entre texto oculto (`password`) e texto legível (`text`),
 * atualizando o ícone de olho correspondente no botão acionado.
 *
 * @param {string} id Atributo `id` do elemento `<input>` de senha.
 * @param {HTMLElement} btn Botão que contém o ícone `bi-eye` / `bi-eye-slash`.
 * @returns {void}
 */
function togglePass(id, btn) {
  const inp = document.getElementById(id);
  const ico = btn.querySelector('i');
  // Trocar o type do campo entre password (pontinhos) e text (texto visível) mostra ou esconde a senha.
  if (inp.type === 'password') { inp.type = 'text'; ico.className = 'bi bi-eye-slash'; }
  else { inp.type = 'password'; ico.className = 'bi bi-eye'; }
}

// ─── PERFIL ─────────────────────────────────────────
/**
 * Renderiza a página "Meu Perfil" do usuário autenticado, permitindo gerenciar foto de avatar
 * (upload até 5 MB e remoção), atualizar dados pessoais, capturar coordenadas GPS e endereço comercial
 * (quando oficina) e alterar a senha de acesso.
 *
 * @param {HTMLElement} el Elemento contêiner principal onde o perfil será renderizado.
 * @returns {Promise<void>}
 */
async function renderPerfil(el) {
  el.innerHTML = '<div class="loading">Carregando perfil...</div>';

  try {
    const data = await api('/auth/perfil');
    const user = data.user;
    const extra = data.extra;
    const isOficina = user.tipo === 'oficina';
    const isCliente = user.tipo === 'cliente';

    const membroDesde = new Date(user.criado_em).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });

    // Campos extras para oficina
    const camposOficina = isOficina ? `
      <hr class="my-4">
      <h6 class="fw-bold mb-3"><i class="bi bi-building text-tm-primary"></i> Dados da Oficina</h6>
      <div class="row g-3">
        <div class="col-md-6">
          <label class="form-label">Nome Fantasia *</label>
          <input id="perfil-nome-fantasia" class="form-control" value="${escapeHtml(extra.nome_fantasia || '')}">
        </div>
        <div class="col-md-6">
          <label class="form-label">CNPJ</label>
          <input class="form-control" value="${escapeHtml(extra.cnpj || '')}" disabled>
        </div>
        <div class="col-md-6">
          <label class="form-label">Logradouro</label>
          <input id="perfil-logradouro" class="form-control" value="${escapeHtml(extra.logradouro || '')}">
        </div>
        <div class="col-md-2">
          <label class="form-label">Número</label>
          <input id="perfil-numero" class="form-control" value="${escapeHtml(extra.numero || '')}">
        </div>
        <div class="col-md-4">
          <label class="form-label">Bairro</label>
          <input id="perfil-bairro" class="form-control" value="${escapeHtml(extra.bairro || '')}">
        </div>
        <div class="col-md-4">
          <label class="form-label">Cidade</label>
          <input id="perfil-cidade" class="form-control" value="${escapeHtml(extra.cidade || '')}">
        </div>
        <div class="col-md-2">
          <label class="form-label" for="perfil-uf">UF</label>
          ${htmlSelectUf('perfil-uf')}
        </div>
        <div class="col-md-3">
          <label class="form-label">CEP</label>
          <input id="perfil-cep" class="form-control" value="${escapeHtml(extra.cep || '')}">
        </div>
        <div class="col-md-3">
          <label class="form-label">Latitude</label>
          <input id="perfil-lat" type="number" step="any" class="form-control" value="${extra.latitude || ''}" placeholder="-15.80">
        </div>
        <div class="col-md-3">
          <label class="form-label">Longitude</label>
          <input id="perfil-lng" type="number" step="any" class="form-control" value="${extra.longitude || ''}" placeholder="-47.90">
        </div>
        <div class="col-md-3 d-flex align-items-end">
          <button type="button" class="btn btn-outline-primary btn-sm w-100" id="btn-geolocalizar">
            <i class="bi bi-geo-alt"></i> Usar minha localização
          </button>
        </div>
      </div>` : '';

    // CPF (somente exibição para cliente)
    const campoCpf = isCliente ? `
      <div class="col-md-6">
        <label class="form-label">CPF</label>
        <input class="form-control" value="${escapeHtml(extra.cpf || '')}" disabled>
      </div>` : '';

    el.innerHTML = `
      <div class="row justify-content-center">
        <div class="col-lg-8">
          <div class="d-flex align-items-center gap-3 mb-4">
            <div class="position-relative">
              <div class="rounded-circle overflow-hidden d-flex align-items-center justify-content-center" id="perfil-avatar-container" style="width:80px;height:80px;background:var(--tm-primary-50);cursor:pointer" title="Clique para alterar foto">
                ${user.foto_url
                  ? `<img src="${user.foto_url}" style="width:100%;height:100%;object-fit:cover" id="perfil-avatar-img">`
                  : `<i class="bi bi-person-fill" style="font-size:2.5rem;color:var(--tm-primary)" id="perfil-avatar-icon"></i>`}
              </div>
              <label for="perfil-foto-input" class="position-absolute bottom-0 end-0 bg-tm-primary text-white rounded-circle d-flex align-items-center justify-content-center" style="width:28px;height:28px;cursor:pointer;border:2px solid #fff">
                <i class="bi bi-camera-fill" style="font-size:.75rem"></i>
              </label>
              <input type="file" id="perfil-foto-input" accept="image/jpeg,image/png,image/webp" class="d-none">
            </div>
            <div>
              <h4 class="fw-bold mb-0">Meu Perfil</h4>
              <span class="text-muted small">Membro desde ${membroDesde} · ${fmtStatus(user.status)}</span>
              ${user.foto_url ? `<br><button class="btn btn-sm btn-outline-danger mt-1" id="btn-remover-foto"><i class="bi bi-trash3"></i> Remover foto</button>` : ''}
            </div>
          </div>

          <div class="card p-4">
            <form id="form-perfil">
              <h6 class="fw-bold mb-3"><i class="bi bi-person text-tm-primary"></i> Informações Pessoais</h6>
              <div class="row g-3">
                <div class="col-md-6">
                  <label class="form-label">Nome *</label>
                  <input id="perfil-nome" class="form-control" value="${escapeHtml(user.nome)}" required>
                </div>
                <div class="col-md-6">
                  <label class="form-label">E-mail</label>
                  <input class="form-control" value="${escapeHtml(user.email)}" disabled>
                  <div class="form-text">E-mail não pode ser alterado.</div>
                </div>
                <div class="col-md-6">
                  <label class="form-label">Telefone</label>
                  <input id="perfil-telefone" class="form-control" value="${escapeHtml(user.telefone || '')}" placeholder="(61) 99999-0000">
                </div>
                ${campoCpf}
              </div>

              ${camposOficina}

              <hr class="my-4">
              <h6 class="fw-bold mb-3"><i class="bi bi-shield-lock text-tm-primary"></i> Alterar Senha <span class="text-muted fw-normal small">(opcional)</span></h6>
              <div class="row g-3">
                <div class="col-md-4">
                  <label class="form-label">Senha atual</label>
                  <div class="input-group">
                    <input type="password" id="perfil-senha-atual" class="form-control">
                    <button type="button" class="btn btn-outline-secondary" onclick="togglePass('perfil-senha-atual',this)"><i class="bi bi-eye"></i></button>
                  </div>
                </div>
                <div class="col-md-4">
                  <label class="form-label">Nova senha</label>
                  <div class="input-group">
                    <input type="password" id="perfil-senha-nova" class="form-control">
                    <button type="button" class="btn btn-outline-secondary" onclick="togglePass('perfil-senha-nova',this)"><i class="bi bi-eye"></i></button>
                  </div>
                </div>
                <div class="col-md-4">
                  <label class="form-label">Confirmar nova senha</label>
                  <div class="input-group">
                    <input type="password" id="perfil-senha-nova2" class="form-control">
                    <button type="button" class="btn btn-outline-secondary" onclick="togglePass('perfil-senha-nova2',this)"><i class="bi bi-eye"></i></button>
                  </div>
                </div>
              </div>
              <div class="form-text"><i class="bi bi-info-circle"></i> Preencha os campos de senha apenas se quiser alterá-la.</div>

              <div id="perfil-erros" class="mt-3"></div>

              <div class="d-flex justify-content-end mt-4 gap-2">
                <button type="button" class="btn btn-outline-secondary" onclick="history.back()">Cancelar</button>
                <button type="submit" class="btn btn-tm-primary" id="btn-salvar-perfil">
                  <i class="bi bi-check-lg"></i> Salvar Alterações
                </button>
              </div>
            </form>
          </div>
        </div>
      </div>`;

    // UF salva da oficina (ou DF, como antes, quando ainda não informada)
    if (isOficina) selecionarUf(document.getElementById('perfil-uf'), extra.uf || 'DF');

    // Upload de foto
    document.getElementById('perfil-foto-input')?.addEventListener('change', async function() {
      const file = this.files[0];
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) { showToast('Imagem muito grande (máx 5MB)', 'warning'); return; }

      const formData = new FormData();
      formData.append('foto', file);

      try {
        const token = getToken();
        const res = await fetch('/api/auth/foto', {
          method: 'POST',
          headers: { 'Authorization': `Bearer ${token}` },
          body: formData
        });
        const data = await res.json();
        if (!res.ok) throw data;

        showToast('Foto atualizada!', 'success');
        // Atualizar avatar na página
        const container = document.getElementById('perfil-avatar-container');
        container.innerHTML = `<img src="${data.foto_url}" style="width:100%;height:100%;object-fit:cover">`;
        renderNavbar();
      } catch (err) {
        showToast(err.error || 'Erro ao enviar foto', 'error');
      }
    });

    document.getElementById('perfil-avatar-container')?.addEventListener('click', () => {
      document.getElementById('perfil-foto-input')?.click();
    });

    document.getElementById('btn-remover-foto')?.addEventListener('click', async () => {
      if (!confirm('Remover foto de perfil?')) return;
      try {
        await api('/auth/foto', { method: 'DELETE' });
        showToast('Foto removida', 'info');
        await renderPerfil(el);
      } catch (err) { showToast(err.error || 'Erro', 'error'); }
    });

    // Geolocalização para oficina
    document.getElementById('btn-geolocalizar')?.addEventListener('click', () => {
      if (!navigator.geolocation) { showToast('Geolocalização não suportada.', 'warning'); return; }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          document.getElementById('perfil-lat').value = pos.coords.latitude.toFixed(6);
          document.getElementById('perfil-lng').value = pos.coords.longitude.toFixed(6);
          showToast('Localização capturada!', 'success');
        },
        () => showToast('Não foi possível obter localização.', 'error'),
        { timeout: 10000 }
      );
    });

    // Submit
    document.getElementById('form-perfil').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errosDiv = document.getElementById('perfil-erros');
      errosDiv.innerHTML = '';

      const body = {
        nome: document.getElementById('perfil-nome').value.trim(),
        telefone: document.getElementById('perfil-telefone').value.trim(),
        senha_atual: document.getElementById('perfil-senha-atual').value,
        senha_nova: document.getElementById('perfil-senha-nova').value,
        senha_nova2: document.getElementById('perfil-senha-nova2').value
      };

      // Validação local de senha
      if (body.senha_nova && body.senha_nova !== body.senha_nova2) {
        errosDiv.innerHTML = '<div class="alert alert-danger py-2">Novas senhas não conferem.</div>';
        return;
      }

      // Dados da oficina
      if (isOficina) {
        body.nome_fantasia = document.getElementById('perfil-nome-fantasia').value.trim();
        body.logradouro = document.getElementById('perfil-logradouro').value.trim();
        body.numero = document.getElementById('perfil-numero').value.trim();
        body.bairro = document.getElementById('perfil-bairro').value.trim();
        body.cidade = document.getElementById('perfil-cidade').value.trim();
        body.uf = document.getElementById('perfil-uf').value.trim();
        body.cep = document.getElementById('perfil-cep').value.trim();
        body.latitude = parseFloat(document.getElementById('perfil-lat').value) || null;
        body.longitude = parseFloat(document.getElementById('perfil-lng').value) || null;
      }

      const btn = document.getElementById('btn-salvar-perfil');
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Salvando...';

      try {
        const resp = await api('/auth/perfil', { method: 'PUT', body });
        // Atualiza token e user no localStorage
        if (resp.token && resp.user) {
          setAuth(resp.token, resp.user);
          renderNavbar();
        }
        showToast(resp.message || 'Perfil atualizado!', 'success');
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-check-lg"></i> Salvar Alterações';
        // Limpar campos de senha
        document.getElementById('perfil-senha-atual').value = '';
        document.getElementById('perfil-senha-nova').value = '';
        document.getElementById('perfil-senha-nova2').value = '';
      } catch (err) {
        btn.disabled = false;
        btn.innerHTML = '<i class="bi bi-check-lg"></i> Salvar Alterações';
        errosDiv.innerHTML = `<div class="alert alert-danger py-2">${escapeHtml(err.error || 'Erro ao salvar')}</div>`;
      }
    });

  } catch (err) {
    el.innerHTML = `<div class="alert alert-danger">Erro ao carregar perfil: ${escapeHtml(err.message || err.error || 'Erro')}</div>`;
  }
}


// ─── ESQUECI SENHA ──────────────────────────────────
/**
 * Renderiza a tela de solicitação de recuperação de senha por e-mail, enviando o endereço
 * informado para `/api/auth/esqueci-senha` e exibindo mensagem de confirmação.
 *
 * @param {HTMLElement} el Elemento contêiner principal onde o formulário será renderizado.
 * @returns {void}
 */
function renderEsqueciSenha(el) {
  el.innerHTML = `
    <div class="row justify-content-center">
      <div class="col-md-5">
        <div class="card p-4">
          <div class="text-center mb-4">
            <div class="rounded-circle d-inline-flex align-items-center justify-content-center" style="width:64px;height:64px;background:var(--tm-primary-50)">
              <i class="bi bi-envelope-at" style="font-size:1.5rem;color:var(--tm-primary)"></i>
            </div>
            <h4 class="fw-bold mt-3">Esqueceu sua senha?</h4>
            <p class="text-muted small">Informe seu e-mail e enviaremos um link para redefinir sua senha.</p>
          </div>
          <div id="esqueci-msg"></div>
          <form id="form-esqueci">
            <div class="mb-3">
              <label class="form-label">E-mail cadastrado</label>
              <input type="email" id="esqueci-email" class="form-control" required autofocus placeholder="seu.email@exemplo.com">
            </div>
            <button type="submit" class="btn btn-tm-primary w-100" id="btn-esqueci">
              <i class="bi bi-send"></i> Enviar link de recuperação
            </button>
          </form>
          <div class="text-center mt-3">
            <a href="#login" class="small"><i class="bi bi-arrow-left"></i> Voltar ao login</a>
          </div>
        </div>
      </div>
    </div>`;

  document.getElementById('form-esqueci').addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('esqueci-email').value.trim();
    const btn = document.getElementById('btn-esqueci');
    const msgDiv = document.getElementById('esqueci-msg');

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Enviando...';

    try {
      const data = await api('/auth/esqueci-senha', { method: 'POST', body: { email } });
      msgDiv.innerHTML = `
        <div class="alert alert-success">
          <i class="bi bi-check-circle"></i> ${escapeHtml(data.message)}
        </div>`;
      btn.innerHTML = '<i class="bi bi-check"></i> Enviado';
    } catch (err) {
      msgDiv.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.error || 'Erro ao enviar')}</div>`;
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-send"></i> Enviar link de recuperação';
    }
  });
}

// ─── REDEFINIR SENHA ────────────────────────────────
/**
 * Renderiza a tela de definição de nova senha a partir do link de recuperação enviado por e-mail.
 * Valida previamente a vigência do token junto à API (`/auth/verificar-token-reset/:token`)
 * antes de apresentar o formulário e redireciona para o login após a conclusão.
 *
 * @param {HTMLElement} el Elemento contêiner principal da página.
 * @param {URLSearchParams} params Parâmetros da rota contendo o `token` temporário de recuperação.
 * @returns {Promise<void>}
 */
async function renderRedefinirSenha(el, params) {
  const token = params.get('token');

  if (!token) {
    el.innerHTML = '<div class="alert alert-danger">Link inválido. Solicite um novo link de recuperação.</div>';
    return;
  }

  // Verificar se token é válido
  try {
    const check = await api(`/auth/verificar-token-reset/${token}`);
    if (!check.valido) {
      el.innerHTML = `
        <div class="row justify-content-center"><div class="col-md-5"><div class="card p-4 text-center">
          <i class="bi bi-x-circle" style="font-size:3rem;color:var(--tm-danger)"></i>
          <h5 class="fw-bold mt-3">Link expirado</h5>
          <p class="text-muted">Este link de recuperação é inválido ou expirou.</p>
          <a href="#esqueci-senha" class="btn btn-tm-primary">Solicitar novo link</a>
        </div></div></div>`;
      return;
    }
  } catch(e) {}

  el.innerHTML = `
    <div class="row justify-content-center">
      <div class="col-md-5">
        <div class="card p-4">
          <div class="text-center mb-4">
            <div class="rounded-circle d-inline-flex align-items-center justify-content-center" style="width:64px;height:64px;background:var(--tm-success-50)">
              <i class="bi bi-shield-lock" style="font-size:1.5rem;color:var(--tm-success)"></i>
            </div>
            <h4 class="fw-bold mt-3">Nova senha</h4>
            <p class="text-muted small">Crie uma nova senha para sua conta.</p>
          </div>
          <div id="redefinir-msg"></div>
          <form id="form-redefinir">
            <div class="mb-3">
              <label class="form-label">Nova senha</label>
              <div class="input-group">
                <input type="password" id="redefinir-senha" class="form-control" required>
                <button type="button" class="btn btn-outline-secondary" onclick="togglePass('redefinir-senha',this)"><i class="bi bi-eye"></i></button>
              </div>
            </div>
            <div class="mb-3">
              <label class="form-label">Confirmar nova senha</label>
              <div class="input-group">
                <input type="password" id="redefinir-senha2" class="form-control" required>
                <button type="button" class="btn btn-outline-secondary" onclick="togglePass('redefinir-senha2',this)"><i class="bi bi-eye"></i></button>
              </div>
            </div>
            <div class="form-text mb-3"><i class="bi bi-info-circle"></i> Mín. 8 caracteres, 1 maiúscula, 1 número, 1 especial.</div>
            <button type="submit" class="btn btn-tm-primary w-100" id="btn-redefinir">
              <i class="bi bi-check-lg"></i> Redefinir senha
            </button>
          </form>
        </div>
      </div>
    </div>`;

  document.getElementById('form-redefinir').addEventListener('submit', async (e) => {
    e.preventDefault();
    const senha = document.getElementById('redefinir-senha').value;
    const senha2 = document.getElementById('redefinir-senha2').value;
    const btn = document.getElementById('btn-redefinir');
    const msgDiv = document.getElementById('redefinir-msg');

    if (senha !== senha2) {
      msgDiv.innerHTML = '<div class="alert alert-danger">Senhas não conferem.</div>';
      return;
    }

    btn.disabled = true;
    btn.innerHTML = '<span class="spinner-border spinner-border-sm"></span> Salvando...';

    try {
      const data = await api('/auth/redefinir-senha', { method: 'POST', body: { token, senha, senha2 } });
      msgDiv.innerHTML = `
        <div class="alert alert-success">
          <i class="bi bi-check-circle"></i> ${escapeHtml(data.message)}
        </div>`;
      btn.innerHTML = '<i class="bi bi-check"></i> Senha redefinida';
      setTimeout(() => navegarPara('login'), 2000);
    } catch (err) {
      msgDiv.innerHTML = `<div class="alert alert-danger">${escapeHtml(err.error || 'Erro')}</div>`;
      btn.disabled = false;
      btn.innerHTML = '<i class="bi bi-check-lg"></i> Redefinir senha';
    }
  });
}
