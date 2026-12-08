/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de service: aqui ficam as regras de negócio e o SQL. As funções recebem dados simples (ids e
 * objetos), nunca req ou res; por isso servem tanto para as rotas quanto para os testes automatizados.
 * Quando uma regra é violada, a função lança um AppError e para ali mesmo.
 * Este arquivo cuida da conta do usuário: login, cadastro, perfil, foto e recuperação de senha
 * (usado por routes/auth.ts).
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

import db from '../config/database';
import { AppError, comMensagemDeFalha } from '../errors/AppError';
import { gerarToken, AuthUser } from '../middleware/auth';
import { cpfValido, cnpjValido, normalizarCpf, normalizarCnpj } from '../utils/documentos';
import { MENSAGEM_UF_INVALIDA, normalizarUf, ufValida } from '../utils/enderecos';

// Regras de autenticação e conta: login, cadastro de cliente/oficina, perfil,
// foto de perfil e recuperação de senha.

/**
 * Caminho absoluto do diretório onde as fotos de perfil e imagens enviadas pelos usuários
 * são armazenadas e servidas estaticamente pelo frontend da TechMotors.
 */
export const PASTA_UPLOADS = path.join(__dirname, '../../../frontend/uploads');
// __dirname é a pasta deste arquivo; path.join monta o caminho até frontend/uploads funcionando em Windows
// e Linux. Se a pasta não existir, ela é criada (recursive cria também as pastas intermediárias).
if (!fs.existsSync(PASTA_UPLOADS)) fs.mkdirSync(PASTA_UPLOADS, { recursive: true });

/**
 * Transporte SMTP (Gmail) utilizado para envio de e-mails transacionais de recuperação de senha.
 * Requer credenciais configuradas via variáveis de ambiente (`EMAIL_USER` e `EMAIL_PASS` com Senha de App).
 */
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'seu.email@gmail.com',
    pass: process.env.EMAIL_PASS || 'sua-senha-de-app',
  },
});

/**
 * Armazenamento em memória dos tokens temporários de redefinição de senha,
 * mapeando o token hexadecimal ao ID do usuário e ao timestamp de expiração (30 minutos).
 * DESVIO CONHECIDO (Quadro 66 do TCC): por ficarem só na memória, os tokens se perdem
 * quando o servidor reinicia, o que inviabiliza a recuperação de senha em produção.
 */
const resetTokens = new Map<string, { userId: number; expires: number }>();

/**
 * Payload de entrada para cadastro de novos usuários (clientes proprietários de veículos ou oficinas parceiras).
 */
export interface DadosCadastro {
  nome?: string;
  email?: string;
  senha?: string;
  senha2?: string;
  telefone?: string;
  tipo?: string;
  aceite?: unknown;
  cpf?: unknown;
  cnpj?: unknown;
  nome_fantasia?: string;
  razao_social?: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
}

/**
 * Payload de atualização cadastral do perfil do usuário autenticado,
 * incluindo troca opcional de senha e dados de endereço/geolocalização para oficinas.
 */
export interface DadosPerfil {
  nome?: string;
  telefone?: string;
  senha_atual?: string;
  senha_nova?: string;
  senha_nova2?: string;
  // Só para oficina
  nome_fantasia?: string;
  logradouro?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  cep?: string;
  latitude?: number;
  longitude?: number;
}

/**
 * Payload utilizado na confirmação de redefinição de senha via token enviado por e-mail.
 */
export interface DadosRedefinicao {
  token?: string;
  senha?: string;
  senha2?: string;
}

/**
 * Valida se uma senha atende à política de segurança da TechMotors:
 * mínimo de 8 caracteres, ao menos uma letra maiúscula, um dígito numérico e um caractere especial.
 *
 * @param s - Senha em texto puro a ser avaliada.
 * @returns `true` se a senha cumprir todos os critérios de complexidade; caso contrário, `false`.
 */
function senhaForte(s: string): boolean {
  // Expressões regulares (/.../) testam padrões no texto: [A-Z] alguma letra maiúscula, [0-9] algum número
  // e [^A-Za-z0-9] algum caractere que não é letra nem número (o ^ dentro dos colchetes significa "não").
  return s.length >= 8 && /[A-Z]/.test(s) && /[0-9]/.test(s) && /[^A-Za-z0-9]/.test(s);
}

// ─── LOGIN E CADASTRO ───────────────────────────────

/**
 * Autentica um usuário (cliente, oficina ou administrador) na plataforma TechMotors,
 * verificando credenciais com bcrypt, impedindo acesso de contas bloqueadas e emitindo um token JWT.
 *
 * @param email - Endereço de e-mail cadastrado pelo usuário.
 * @param senha - Senha em texto puro informada no login.
 * @returns Objeto contendo o token JWT assinado e os dados públicos básicos do usuário autenticado.
 * @throws {AppError} 400 se faltar e-mail/senha; 401 se credenciais forem inválidas; 403 se conta bloqueada.
 */
export async function login(email?: string, senha?: string) {
  if (!email || !senha) throw new AppError(400, 'E-mail e senha são obrigatórios');

  const user = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email) as any;

  // bcrypt.compare refaz o hash da senha digitada e compara com o hash salvo; await espera o resultado
  // (o bcrypt é assíncrono). A mesma mensagem para e-mail inexistente e senha errada não revela quem tem cadastro.
  if (!user || !(await bcrypt.compare(senha, user.senha))) {
    throw new AppError(401, 'E-mail ou senha inválidos');
  }

  // DESVIO CONHECIDO (Quadro 66 do TCC): só "bloqueado" impede o login; "inativo" não restringe o acesso.
  if (user.status === 'bloqueado') throw new AppError(403, 'Sua conta está bloqueada.');

  const token = gerarToken({
    id: user.id,
    nome: user.nome,
    email: user.email,
    tipo: user.tipo,
    status: user.status,
  });

  return {
    token,
    user: {
      id: user.id,
      nome: user.nome,
      email: user.email,
      tipo: user.tipo,
      status: user.status,
      foto_url: user.foto_url,
    },
  };
}

/**
 * Registra uma nova conta de cliente (ativa imediatamente, vinculada a um CPF válido)
 * ou de oficina mecânica (criada com status `'pendente_aprovacao'` e CNPJ válido, gerando
 * notificações internas para todos os administradores da TechMotors aprovarem o credenciamento).
 * Acumula todas as falhas de validação de formulário na propriedade `errors` para exibição conjunta no frontend.
 *
 * @param dados - Dados cadastrais do cliente ou da oficina, incluindo credenciais e aceite dos Termos de Uso.
 * @returns Objeto contendo o token JWT inicial da sessão e o resumo da conta recém-criada.
 * @throws {AppError} 400 em erros de validação (inclusive UF fora das 27 siglas) ou e-mail existente; 409/500 se CPF/CNPJ violarem unicidade.
 */
export async function cadastrar(dados: DadosCadastro) {
  const {
    nome,
    email,
    senha,
    senha2,
    telefone,
    tipo,
    aceite,
    cpf,
    cnpj,
    nome_fantasia,
    razao_social,
    logradouro,
    numero,
    bairro,
    cidade,
    uf,
    cep,
  } = dados;

  // As validações acumulam os problemas numa lista (string[] = lista de textos) em vez de parar no primeiro:
  // assim a tela mostra todos os erros do formulário de uma vez.
  const erros: string[] = [];
  if (!nome) erros.push('Nome obrigatório.');
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) erros.push('E-mail inválido.');
  if (!senhaForte(senha || ''))
    erros.push('Senha deve ter mín. 8 caracteres, 1 maiúscula, 1 número e 1 caractere especial.');
  if (senha !== senha2) erros.push('Senhas não conferem.');
  if (!aceite && aceite !== 'true' && aceite !== true) erros.push('Você precisa aceitar os Termos de Uso.');

  if (tipo === 'cliente') {
    if (typeof cpf !== 'string' || !cpfValido(cpf)) erros.push('CPF inválido.');
  } else if (tipo === 'oficina') {
    if (typeof cnpj !== 'string' || !cnpjValido(cnpj)) erros.push('CNPJ inválido.');
    if (!nome_fantasia) erros.push('Nome fantasia obrigatório.');
    // A UF vem de uma lista suspensa na tela; chamadas diretas à API também precisam usar uma das 27 siglas.
    if (!ufValida(uf)) erros.push(MENSAGEM_UF_INVALIDA);
  } else {
    erros.push('Tipo de cadastro inválido.');
  }

  if (erros.length > 0) throw new AppError(400, erros.join(' '), { errors: erros });

  const existing = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
  if (existing) throw new AppError(400, 'E-mail já cadastrado.', { errors: ['E-mail já cadastrado.'] });

  // Só depois de tudo validado a senha vira hash. Oficina começa pendente (o administrador aprova); cliente já entra ativo.
  const hash = await bcrypt.hash(senha as string, 10);
  const status = tipo === 'oficina' ? 'pendente_aprovacao' : 'ativo';

  // CPF, CNPJ ou e-mail repetidos esbarram na UNIQUE do banco (409 no tratarErros).
  const uid = comMensagemDeFalha('Erro ao cadastrar.', () => {
    // Transação: o usuário e o registro de cliente ou oficina são gravados juntos; se o segundo INSERT falhar,
    // o primeiro é desfeito.
    const transaction = db.transaction(() => {
      const result = db
        .prepare('INSERT INTO usuarios (nome, email, senha, telefone, tipo, status) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nome, email, hash, telefone || null, tipo, status);
      // lastInsertRowid é o id que o banco acabou de gerar para o novo usuário.
      const novoId = result.lastInsertRowid as number;

      if (tipo === 'cliente') {
        db.prepare('INSERT INTO clientes (usuario_id, cpf) VALUES (?, ?)').run(novoId, normalizarCpf(cpf as string));
      } else {
        db.prepare(
          'INSERT INTO oficinas (usuario_id, cnpj, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep, status_aprovacao) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(
          novoId,
          normalizarCnpj(cnpj as string),
          nome_fantasia,
          razao_social || '',
          logradouro || '',
          numero || '',
          bairro || '',
          cidade || '',
          normalizarUf(uf),
          cep || '',
          'pendente'
        );
      }

      return novoId;
    });

    const novoId = transaction();

    // Notificar admin se for oficina pendente
    if (tipo === 'oficina') {
      const admins = db.prepare("SELECT id FROM usuarios WHERE tipo='admin'").all() as any[];
      for (const adm of admins) {
        db.prepare('INSERT INTO notificacoes (usuario_id, tipo, titulo, mensagem, link) VALUES (?, ?, ?, ?, ?)').run(
          adm.id,
          'nova_oficina',
          '🏪 Nova oficina aguardando aprovação',
          `${nome_fantasia || nome} se cadastrou e aguarda aprovação.`,
          '#admin-pendentes'
        );
      }
    }

    return novoId;
  });

  const usuario = { id: uid as number, nome, email, tipo, status } as AuthUser;
  const token = gerarToken(usuario);
  return { token, user: { id: uid, nome, email, tipo, status } };
}

// ─── PERFIL E FOTO ──────────────────────────────────

/**
 * Recupera os dados básicos da conta do usuário e seus atributos complementares
 * de acordo com o papel na TechMotors (CPF para clientes; dados empresariais, endereço e nota para oficinas).
 *
 * @param usuarioId - ID do usuário autenticado.
 * @returns Objeto contendo `user` (dados gerais da conta) e `extra` (dados específicos do perfil cliente/oficina).
 * @throws {AppError} 404 caso o usuário não exista no banco de dados.
 */
export function buscarPerfil(usuarioId: number) {
  const user = db
    .prepare('SELECT id, nome, email, telefone, tipo, status, foto_url, criado_em FROM usuarios WHERE id=?')
    .get(usuarioId) as any;
  if (!user) throw new AppError(404, 'Usuário não encontrado');

  let extra: any = {};
  if (user.tipo === 'cliente') {
    extra = db.prepare('SELECT cpf FROM clientes WHERE usuario_id=?').get(user.id) || {};
  } else if (user.tipo === 'oficina') {
    extra = db.prepare('SELECT * FROM oficinas WHERE usuario_id=?').get(user.id) || {};
  }

  return { user, extra };
}

/**
 * Remove do disco local (`PASTA_UPLOADS`) o arquivo físico da foto de perfil anterior do usuário,
 * evitando acúmulo de arquivos órfãos quando a foto é substituída ou excluída.
 *
 * @param usuarioId - ID do usuário cuja foto atual deve ser removida do sistema de arquivos.
 * @returns Não retorna valor (`void`).
 */
function apagarFotoAtual(usuarioId: number) {
  const old = db.prepare('SELECT foto_url FROM usuarios WHERE id=?').get(usuarioId) as any;
  if (old && old.foto_url) {
    const oldPath = path.join(PASTA_UPLOADS, path.basename(old.foto_url));
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }
}

/**
 * Vincula ao perfil do usuário o novo arquivo de imagem salvo pelo middleware de upload,
 * excluindo previamente o arquivo da foto antiga no disco.
 *
 * @param usuarioId - ID do usuário autenticado que está atualizando a foto.
 * @param arquivo - Nome do arquivo gerado no diretório de uploads.
 * @returns Caminho público relativo (`/uploads/<arquivo>`) para exibição da nova foto no frontend.
 * @throws {Error} Caso ocorra falha ao remover o arquivo anterior ou atualizar o registro no SQLite.
 */
export function atualizarFoto(usuarioId: number, arquivo: string): string {
  const fotoUrl = `/uploads/${arquivo}`;

  // Remove foto antiga se existir
  apagarFotoAtual(usuarioId);

  db.prepare("UPDATE usuarios SET foto_url=?, atualizado_em=datetime('now','localtime') WHERE id=?").run(
    fotoUrl,
    usuarioId
  );
  return fotoUrl;
}

/**
 * Exclui o arquivo físico da foto de perfil do usuário e limpa a coluna `foto_url` no banco de dados.
 *
 * @param usuarioId - ID do usuário autenticado que solicitou a remoção da foto.
 * @returns Não retorna valor (`void`).
 * @throws {Error} Caso ocorra falha de I/O ao excluir o arquivo ou falha na atualização SQL.
 */
export function removerFoto(usuarioId: number): void {
  apagarFotoAtual(usuarioId);
  db.prepare("UPDATE usuarios SET foto_url=NULL, atualizado_em=datetime('now','localtime') WHERE id=?").run(usuarioId);
}

/**
 * Atualiza os dados cadastrais do usuário (nome, telefone e, opcionalmente, senha mediante validação da senha atual).
 * Para contas do tipo `'oficina'`, também atualiza nome fantasia, endereço físico e coordenadas geográficas
 * usadas na busca e mapa de oficinas da TechMotors. Emite um novo token JWT refletindo o nome atualizado.
 *
 * @param usuarioId - ID do usuário autenticado.
 * @param tipo - Papel do usuário na plataforma (`'cliente'`, `'oficina'` ou `'admin'`).
 * @param dados - Novos dados cadastrais, credenciais para troca de senha e endereço da oficina.
 * @returns Objeto contendo os dados atualizados do usuário (`user`) e um novo token JWT (`token`).
 * @throws {AppError} 400 se o nome for inválido, a UF da oficina não existir, a senha atual não conferir ou a nova senha for fraca.
 */
export async function atualizarPerfil(usuarioId: number, tipo: string, dados: DadosPerfil) {
  // Desestruturação: tira os campos do objeto dados para variáveis com o mesmo nome.
  const { nome, telefone, senha_atual, senha_nova, senha_nova2 } = dados;

  // Validações básicas
  if (!nome || nome.trim().length < 2) throw new AppError(400, 'Nome deve ter pelo menos 2 caracteres.');
  // Valida a UF antes de gravar qualquer dado (só a oficina tem endereço; o bloco é gravado quando há nome fantasia).
  if (tipo === 'oficina' && dados.nome_fantasia && !ufValida(dados.uf)) throw new AppError(400, MENSAGEM_UF_INVALIDA);

  // Se quer alterar senha, valida a atual
  if (senha_nova) {
    if (!senha_atual) throw new AppError(400, 'Informe a senha atual para alterá-la.');
    const userDb = db.prepare('SELECT senha FROM usuarios WHERE id=?').get(usuarioId) as any;
    const senhaOk = await bcrypt.compare(senha_atual, userDb.senha);
    if (!senhaOk) throw new AppError(400, 'Senha atual incorreta.');
    if (!senhaForte(senha_nova)) {
      throw new AppError(400, 'Nova senha deve ter mín. 8 caracteres, 1 maiúscula, 1 número e 1 caractere especial.');
    }
    if (senha_nova !== senha_nova2) throw new AppError(400, 'Novas senhas não conferem.');

    const hash = await bcrypt.hash(senha_nova, 10);
    db.prepare(
      "UPDATE usuarios SET nome=?, telefone=?, senha=?, atualizado_em=datetime('now','localtime') WHERE id=?"
    ).run(nome.trim(), telefone || null, hash, usuarioId);
  } else {
    db.prepare("UPDATE usuarios SET nome=?, telefone=?, atualizado_em=datetime('now','localtime') WHERE id=?").run(
      nome.trim(),
      telefone || null,
      usuarioId
    );
  }

  // Atualiza dados específicos do tipo
  if (tipo === 'oficina') {
    const { nome_fantasia, logradouro, numero, bairro, cidade, uf, cep, latitude, longitude } = dados;
    if (nome_fantasia) {
      db.prepare(
        'UPDATE oficinas SET nome_fantasia=?, logradouro=?, numero=?, bairro=?, cidade=?, uf=?, cep=?, latitude=?, longitude=? WHERE usuario_id=?'
      ).run(
        nome_fantasia,
        logradouro || '',
        numero || '',
        bairro || '',
        cidade || '',
        normalizarUf(uf),
        cep || '',
        latitude || null,
        longitude || null,
        usuarioId
      );
    }
  }

  // Retorna dados atualizados
  const updated = db
    .prepare('SELECT id, nome, email, telefone, tipo, status, foto_url FROM usuarios WHERE id=?')
    .get(usuarioId) as any;
  const token = gerarToken({
    id: updated.id,
    nome: updated.nome,
    email: updated.email,
    tipo: updated.tipo,
    status: updated.status,
  });
  return { user: { ...updated }, token };
}

// ─── RECUPERAÇÃO DE SENHA ───────────────────────────

/**
 * Inicia o fluxo de recuperação de senha gerando um token criptográfico aleatório com validade de 30 minutos
 * e enviando o link de redefinição via SMTP (Nodemailer) para o e-mail do usuário.
 * Por segurança contra enumeração de contas, conclui silenciosamente sem erro quando o e-mail não está cadastrado;
 * em caso de falha no servidor SMTP, registra o link no console do servidor para viabilizar testes locais.
 *
 * @param email - Endereço de e-mail informado na tela de recuperação de senha.
 * @returns Promise resolvida (`void`) após o processamento ou tentativa de envio do e-mail.
 * @throws {AppError} 400 caso o parâmetro `email` não seja fornecido.
 */
export async function solicitarRedefinicaoSenha(email?: string): Promise<void> {
  if (!email) throw new AppError(400, 'E-mail é obrigatório.');

  const user = db.prepare('SELECT id, nome, email FROM usuarios WHERE email=?').get(email) as any;

  // Sempre retorna sucesso (segurança — não revela se o e-mail existe)
  if (!user) return;

  // Gerar token
  // 32 bytes aleatórios e criptograficamente seguros, escritos em hexadecimal (64 caracteres): impossível de adivinhar.
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + 30 * 60 * 1000; // 30 minutos
  resetTokens.set(token, { userId: user.id, expires });

  // Montar link de reset
  // DESVIO CONHECIDO (Quadro 66 do TCC): o link aponta fixo para localhost; em produção
  // deveria ser montado com a URL pública do sistema.
  const resetLink = `http://localhost:3000/#redefinir-senha?token=${token}`;

  // Enviar e-mail
  try {
    await transporter.sendMail({
      from: `"TechMotors" <${process.env.EMAIL_USER || 'techmotors@email.com'}>`,
      to: user.email,
      subject: '🔐 Redefinir senha — TechMotors',
      // O corpo do e-mail é HTML montado com template string: ${...} insere o nome do usuário e o link.
      html: `
          <div style="font-family:sans-serif;max-width:500px;margin:0 auto;padding:2rem">
            <h2 style="color:#1E40AF">TechMotors</h2>
            <p>Olá, <strong>${user.nome}</strong>!</p>
            <p>Recebemos uma solicitação para redefinir sua senha. Clique no botão abaixo:</p>
            <div style="text-align:center;margin:2rem 0">
              <a href="${resetLink}" style="background:#1E40AF;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;font-weight:bold">
                Redefinir Senha
              </a>
            </div>
            <p style="color:#666;font-size:0.85rem">Este link expira em 30 minutos. Se você não solicitou isso, ignore este e-mail.</p>
            <hr style="border:none;border-top:1px solid #eee;margin:2rem 0">
            <p style="color:#999;font-size:0.75rem">TechMotors — Plataforma de Agendamentos Automotivos</p>
          </div>`,
    });
    console.log(`📧 E-mail de reset enviado para ${user.email}`);
  } catch (mailErr: any) {
    console.error('❌ Erro ao enviar e-mail:', mailErr.message);
    // Mesmo com erro no e-mail, mostra o token no console para testes
    console.log(`🔑 Token de reset (use manualmente): ${token}`);
    console.log(`🔗 Link: ${resetLink}`);
  }
}

/**
 * Conclui a redefinição de senha validando o token temporário, verificando a complexidade da nova senha,
 * gravando o novo hash bcrypt no banco e invalidando o token imediatamente para impedir reutilização.
 *
 * @param dados - Objeto contendo o token de recuperação, a nova senha e sua confirmação.
 * @returns Promise resolvida (`void`) após atualizar a senha e descartar o token.
 * @throws {AppError} 400 se o token for inválido/expirado, campos estiverem incompletos ou a senha for fraca.
 */
export async function redefinirSenha(dados: DadosRedefinicao): Promise<void> {
  const { token, senha, senha2 } = dados;

  if (!token) throw new AppError(400, 'Token inválido.');
  if (!senha || !senha2) throw new AppError(400, 'Preencha todos os campos.');
  if (senha !== senha2) throw new AppError(400, 'Senhas não conferem.');
  if (!senhaForte(senha)) {
    throw new AppError(400, 'Senha deve ter mín. 8 caracteres, 1 maiúscula, 1 número e 1 caractere especial.');
  }

  const data = resetTokens.get(token);
  if (!data) throw new AppError(400, 'Token inválido ou expirado.');
  // Date.now() é o instante atual em milissegundos. Passado o prazo, o token é apagado e recusado.
  if (Date.now() > data.expires) {
    resetTokens.delete(token);
    throw new AppError(400, 'Token expirado. Solicite um novo.');
  }

  // Atualizar senha
  const hash = await bcrypt.hash(senha, 10);
  db.prepare("UPDATE usuarios SET senha=?, atualizado_em=datetime('now','localtime') WHERE id=?").run(
    hash,
    data.userId
  );

  // Invalidar token
  resetTokens.delete(token);
}

/**
 * Verifica se um token de recuperação de senha existe em memória e ainda está dentro da janela de 30 minutos.
 *
 * @param token - Token hexadecimal recebido na URL de redefinição de senha.
 * @returns `true` se o token existir e não estiver expirado; caso contrário, `false`.
 */
export function tokenDeRedefinicaoValido(token: string): boolean {
  const data = resetTokens.get(token);
  // !! converte qualquer valor em true ou false (objeto encontrado vira true; undefined vira false).
  return !!data && Date.now() <= data.expires;
}
