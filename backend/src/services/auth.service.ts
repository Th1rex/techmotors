import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

import bcrypt from 'bcryptjs';
import nodemailer from 'nodemailer';

import db from '../config/database';
import { AppError, comMensagemDeFalha } from '../errors/AppError';
import { gerarToken, AuthUser } from '../middleware/auth';
import { cpfValido, cnpjValido, normalizarCpf, normalizarCnpj } from '../utils/documentos';

// Regras de autenticação e conta: login, cadastro de cliente/oficina, perfil,
// foto de perfil e recuperação de senha.

// Fotos de perfil ficam em frontend/uploads (servidas como estáticos).
export const PASTA_UPLOADS = path.join(__dirname, '../../../frontend/uploads');
if (!fs.existsSync(PASTA_UPLOADS)) fs.mkdirSync(PASTA_UPLOADS, { recursive: true });

// Configuração do transporter de e-mail
// Para Gmail: ative "Senhas de app" em https://myaccount.google.com/apppasswords
const transporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'seu.email@gmail.com',
    pass: process.env.EMAIL_PASS || 'sua-senha-de-app',
  },
});

// Armazena tokens de reset temporariamente (em produção usaria tabela no DB)
const resetTokens = new Map<string, { userId: number; expires: number }>();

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

export interface DadosRedefinicao {
  token?: string;
  senha?: string;
  senha2?: string;
}

// Senha forte: mínimo de 8 caracteres, 1 maiúscula, 1 número e 1 caractere especial.
function senhaForte(s: string): boolean {
  return s.length >= 8 && /[A-Z]/.test(s) && /[0-9]/.test(s) && /[^A-Za-z0-9]/.test(s);
}

// ─── LOGIN E CADASTRO ───────────────────────────────

export async function login(email?: string, senha?: string) {
  if (!email || !senha) throw new AppError(400, 'E-mail e senha são obrigatórios');

  const user = db.prepare('SELECT * FROM usuarios WHERE email = ?').get(email) as any;

  if (!user || !(await bcrypt.compare(senha, user.senha))) {
    throw new AppError(401, 'E-mail ou senha inválidos');
  }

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

// Cria a conta de cliente (com CPF) ou de oficina (com CNPJ, aguardando aprovação do admin).
// Os erros de validação voltam juntos na lista "errors", que o front exibe.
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
  } else {
    erros.push('Tipo de cadastro inválido.');
  }

  if (erros.length > 0) throw new AppError(400, erros.join(' '), { errors: erros });

  const existing = db.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
  if (existing) throw new AppError(400, 'E-mail já cadastrado.', { errors: ['E-mail já cadastrado.'] });

  const hash = await bcrypt.hash(senha as string, 10);
  const status = tipo === 'oficina' ? 'pendente_aprovacao' : 'ativo';

  // CPF, CNPJ ou e-mail repetidos esbarram na UNIQUE do banco (409 no tratarErros).
  const uid = comMensagemDeFalha('Erro ao cadastrar.', () => {
    const transaction = db.transaction(() => {
      const result = db
        .prepare('INSERT INTO usuarios (nome, email, senha, telefone, tipo, status) VALUES (?, ?, ?, ?, ?, ?)')
        .run(nome, email, hash, telefone || null, tipo, status);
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
          uf || 'DF',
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

function apagarFotoAtual(usuarioId: number) {
  const old = db.prepare('SELECT foto_url FROM usuarios WHERE id=?').get(usuarioId) as any;
  if (old && old.foto_url) {
    const oldPath = path.join(PASTA_UPLOADS, path.basename(old.foto_url));
    if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
  }
}

// Registra a foto já gravada pelo upload e apaga a anterior. Retorna a URL pública.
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

export function removerFoto(usuarioId: number): void {
  apagarFotoAtual(usuarioId);
  db.prepare("UPDATE usuarios SET foto_url=NULL, atualizado_em=datetime('now','localtime') WHERE id=?").run(usuarioId);
}

// Atualiza nome, telefone, senha (exige a atual) e, para oficina, nome fantasia e endereço.
// Devolve os dados atualizados e um token novo com o nome atualizado.
export async function atualizarPerfil(usuarioId: number, tipo: string, dados: DadosPerfil) {
  const { nome, telefone, senha_atual, senha_nova, senha_nova2 } = dados;

  // Validações básicas
  if (!nome || nome.trim().length < 2) throw new AppError(400, 'Nome deve ter pelo menos 2 caracteres.');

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
        uf || 'DF',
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

// Gera um token válido por 30 minutos e envia o link por e-mail. Não revela se o e-mail existe.
export async function solicitarRedefinicaoSenha(email?: string): Promise<void> {
  if (!email) throw new AppError(400, 'E-mail é obrigatório.');

  const user = db.prepare('SELECT id, nome, email FROM usuarios WHERE email=?').get(email) as any;

  // Sempre retorna sucesso (segurança — não revela se o e-mail existe)
  if (!user) return;

  // Gerar token
  const token = crypto.randomBytes(32).toString('hex');
  const expires = Date.now() + 30 * 60 * 1000; // 30 minutos
  resetTokens.set(token, { userId: user.id, expires });

  // Montar link de reset
  const resetLink = `http://localhost:3000/#redefinir-senha?token=${token}`;

  // Enviar e-mail
  try {
    await transporter.sendMail({
      from: `"TechMotors" <${process.env.EMAIL_USER || 'techmotors@email.com'}>`,
      to: user.email,
      subject: '🔐 Redefinir senha — TechMotors',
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

export function tokenDeRedefinicaoValido(token: string): boolean {
  const data = resetTokens.get(token);
  return !!data && Date.now() <= data.expires;
}
