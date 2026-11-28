/**
 * Autenticação e autorização da API.
 *
 * - gerarToken: assina o JWT (validade de 24 h) no login, no cadastro e ao atualizar o perfil.
 * - autenticar: confere assinatura e validade do token e reconsulta o status da conta no banco a cada
 *   requisição, para que um bloqueio feito pelo administrador valha na hora, sem esperar o token expirar.
 * - exigirTipo: restringe a rota a um perfil (cliente, oficina ou admin), respondendo 403 aos demais.
 */
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

import db from '../config/database';

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET não definido. Configure a variável de ambiente antes de iniciar o servidor.');
}

// Re-export como string garantida para uso interno
const SECRET: string = JWT_SECRET;

/**
 * Dados do usuário autenticado extraídos do payload do token JWT no TechMotors.
 */
export interface AuthUser {
  id: number;
  nome: string;
  email: string;
  tipo: 'cliente' | 'oficina' | 'admin';
  status: string;
}

/**
 * Extensão da requisição Express contendo os dados do usuário autenticado após validação do JWT.
 */
export interface AuthRequest extends Request {
  user?: AuthUser;
}

/**
 * Gera um token JWT assinado com validade de 24 horas para manter a sessão do usuário no TechMotors.
 *
 * @param user Objeto com os dados de identificação, perfil (`cliente`, `oficina` ou `admin`) e status do usuário.
 * @returns Token JWT assinado pronto para envio no cabeçalho `Authorization: Bearer`.
 */
export function gerarToken(user: AuthUser): string {
  return jwt.sign(user as object, SECRET, { expiresIn: '24h' });
}

/**
 * Middleware Express que valida o token JWT no cabeçalho `Authorization` e verifica no banco SQLite
 * se a conta do usuário ainda existe e não foi bloqueada por um administrador.
 *
 * @param req Objeto da requisição Express onde os dados decodificados serão anexados em `req.user`.
 * @param res Objeto da resposta Express utilizado para retornar erro 401 ou 403 quando a autenticação falhar.
 * @param next Callback para avançar ao próximo middleware ou controlador da rota autenticada.
 * @returns Sem retorno direto; interrompe a requisição com JSON de erro ou chama `next()`.
 */
export function autenticar(req: AuthRequest, res: Response, next: NextFunction): void {
  // O front-end envia o token no cabeçalho "Authorization: Bearer <token>" (ver frontend/js/api.js).
  const token = req.headers.authorization?.replace('Bearer ', '');
  if (!token) {
    res.status(401).json({ error: 'Token não fornecido' });
    return;
  }
  try {
    const decoded = jwt.verify(token, SECRET) as unknown as AuthUser;
    // Revalida o status da conta diretamente no banco para bloquear imediatamente usuários suspensos mesmo com token válido
    const user = db.prepare('SELECT status FROM usuarios WHERE id=?').get(decoded.id) as { status: string } | undefined;
    if (!user) {
      res.status(401).json({ error: 'Conta não encontrada.' });
      return;
    }
    // DESVIO CONHECIDO (Quadro 66 do TCC): só "bloqueado" é barrado aqui. Uma conta marcada
    // como "inativo" pelo administrador continua acessando o sistema.
    if (user.status === 'bloqueado') {
      res.status(403).json({ error: 'Sua conta está bloqueada.' });
      return;
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: 'Token inválido ou expirado' });
  }
}

/**
 * Cria um middleware de controle de acesso baseado em perfil (RBAC) que restringe a rota
 * apenas aos tipos de usuário especificados (`cliente`, `oficina` ou `admin`).
 *
 * @param tipos Lista de perfis permitidos para acessar o recurso.
 * @returns Middleware Express que valida `req.user.tipo` e retorna 401/403 caso o acesso não seja autorizado.
 */
export function exigirTipo(...tipos: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Não autenticado' });
      return;
    }
    if (!tipos.includes(req.user.tipo)) {
      res.status(403).json({ error: 'Acesso negado' });
      return;
    }
    next();
  };
}
