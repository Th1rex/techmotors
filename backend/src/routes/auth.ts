/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Camada de rotas: recebe a requisição HTTP, chama uma função do service e devolve a resposta.
 * Aqui não há regra de negócio nem SQL (isso fica em services/).
 * - Router() cria um conjunto de rotas que o server.ts liga a um prefixo (ex.: /api/cliente).
 * - router.get, post, put e delete seguem os verbos HTTP: GET busca, POST cria, PUT altera, DELETE remove.
 * - Dentro da rota: req.params são partes da URL (/agendamento/:id), req.query vem depois do ? na URL
 *   (?data=2026-12-10), req.body são os dados JSON enviados e req.user é o usuário do token.
 * - res.json(...) responde em JSON (status 200 por padrão); res.status(201) indica "registro criado".
 * - "import * as xService" junta todas as funções exportadas do service num objeto (ex.: clienteService.listarVeiculos).
 */

/**
 * Rotas de /api/auth: login, cadastro, perfil, foto e recuperação de senha.
 *
 * Login, cadastro e recuperação são públicos (com limitação de tentativas no server.ts); perfil e foto
 * exigem token. Como nos demais módulos, a rota só lê a requisição (corpo, parâmetros e arquivo enviado)
 * e chama o auth.service, onde ficam as regras.
 */
import path from 'path';

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';

import { AppError } from '../errors/AppError';
import { autenticar, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as authService from '../services/auth.service';

const router = Router();

/**
 * Configuração de armazenamento em disco do Multer para fotos de perfil de usuários e oficinas.
 * Gera nomes únicos prefixados pelo ID do usuário autenticado e timestamp atual.
 */
const storage = multer.diskStorage({
  // O Multer recebe arquivos enviados por formulário (multipart). cb (callback) devolve a resposta ao Multer
  // no formato cb(erro, valor). O _ no início de um parâmetro indica que ele não é usado.
  destination: (_req, _file, cb) => cb(null, authService.PASTA_UPLOADS),
  filename: (req: any, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `perfil-${req.user?.id || 'unknown'}-${Date.now()}${ext}`);
  },
});

/**
 * Instância do Multer configurada com limite de 5 MB e validação estrita de extensões de imagem
 * permitidas (`.jpg`, `.jpeg`, `.png`, `.webp`) para fotos de perfil.
 */
const upload = multer({
  storage,
  // 5 * 1024 * 1024 bytes = 5 MB.
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Formato inválido. Use JPG, PNG ou WebP.'));
  },
});

/**
 * POST /api/auth/login
 * Autentica um usuário (cliente, oficina ou administrador) por e-mail e senha.
 *
 * @param req Requisição contendo `email` e `senha` no corpo JSON.
 * @param res Resposta HTTP com `{ token, user }` em caso de credenciais válidas.
 * @returns Dados da sessão autenticada e token JWT de 24h.
 * @throws {AppError} 400 se faltar e-mail/senha, 401 se credenciais inválidas ou 403 se conta bloqueada.
 */
router.post(
  '/login',
  capturarErros(async (req: Request, res: Response) => {
    res.json(await authService.login(req.body.email, req.body.senha));
  })
);

/**
 * POST /api/auth/cadastro
 * Registra uma nova conta de proprietário de veículo (`cliente`) ou estabelecimento (`oficina`).
 *
 * @param req Requisição contendo os dados cadastrais, credenciais e documento (CPF ou CNPJ).
 * @param res Resposta HTTP 201 com `{ token, user }`.
 * @returns Sessão inicial e token JWT do usuário recém-cadastrado.
 * @throws {AppError} 400 para falhas de validação de campos/documento ou 409 para e-mail/CPF/CNPJ duplicado.
 */
router.post(
  '/cadastro',
  capturarErros(async (req: Request, res: Response) => {
    res.status(201).json(await authService.cadastrar(req.body));
  })
);

/**
 * GET /api/auth/me
 * Retorna o resumo do usuário autenticado extraído do token JWT atual.
 *
 * @param req Requisição autenticada contendo `req.user`.
 * @param res Resposta HTTP com `{ user }`.
 * @returns Dados básicos do usuário logado.
 */
router.get('/me', autenticar, (req: AuthRequest, res: Response) => {
  // Rota sem capturarErros: só devolve o que o autenticar já colocou em req.user, não há o que falhar.
  res.json({ user: req.user });
});

/**
 * GET /api/auth/perfil
 * Recupera os dados cadastrais completos do usuário autenticado, incluindo informações específicas
 * de cliente (CPF) ou de oficina (CNPJ, endereço e geolocalização).
 *
 * @param req Requisição autenticada contendo o identificador do usuário em `req.user.id`.
 * @param res Resposta HTTP com os dados consolidados do perfil.
 * @returns Objeto com os dados de conta e detalhes do perfil.
 * @throws {AppError} 404 caso o usuário não exista no banco de dados.
 */
router.get(
  '/perfil',
  autenticar,
  capturarErros((req: AuthRequest, res: Response) => {
    // O ! em req.user! avisa ao TypeScript que user existe com certeza aqui (o autenticar, logo antes, garante).
    res.json(authService.buscarPerfil(req.user!.id));
  })
);

/**
 * POST /api/auth/foto
 * Processa o upload multipart (`foto`) da imagem de perfil do usuário autenticado,
 * substituindo e removendo do disco a foto anterior quando existente.
 *
 * @param req Requisição autenticada contendo o arquivo enviado no campo `foto`.
 * @param res Resposta HTTP com a nova URL pública da foto (`foto_url`).
 * @param next Callback para encaminhar erros de upload ao middleware `tratarErros`.
 * @returns Confirmação da atualização e caminho público da imagem salva.
 * @throws {AppError} 400 se o formato/tamanho for inválido ou se nenhum arquivo for enviado.
 */
router.post(
  '/foto',
  autenticar,
  capturarErros((req: AuthRequest, res: Response, next: NextFunction) => {
    upload.single('foto')(req, res, (err) => {
      try {
        if (err) throw new AppError(400, err.message || 'Erro no upload');
        if (!req.file) throw new AppError(400, 'Nenhuma imagem enviada');
        const fotoUrl = authService.atualizarFoto(req.user!.id, req.file.filename);
        res.json({ foto_url: fotoUrl, message: 'Foto atualizada!' });
      } catch (e) {
        next(e);
      }
    });
  })
);

/**
 * DELETE /api/auth/foto
 * Remove a foto de perfil do usuário autenticado tanto do banco de dados quanto do diretório de uploads.
 *
 * @param req Requisição autenticada contendo `req.user.id`.
 * @param res Resposta HTTP confirmando a remoção da imagem.
 * @returns Mensagem de confirmação.
 */
router.delete(
  '/foto',
  autenticar,
  capturarErros((req: AuthRequest, res: Response) => {
    authService.removerFoto(req.user!.id);
    res.json({ message: 'Foto removida.' });
  })
);

/**
 * PUT /api/auth/perfil
 * Atualiza os dados cadastrais e/ou senha do usuário autenticado e emite um novo token JWT
 * refletindo a alteração de nome (o e-mail não pode ser alterado).
 *
 * @param req Requisição autenticada contendo os campos a atualizar no corpo JSON.
 * @param res Resposta HTTP com `{ message, user, token }`.
 * @returns Usuário atualizado e novo token JWT assinado.
 * @throws {AppError} 400 para validações de senha/CPF/CNPJ, 404 se usuário não encontrado ou 409 para conflito de unicidade.
 */
router.put(
  '/perfil',
  autenticar,
  capturarErros(async (req: AuthRequest, res: Response) => {
    const { user, token } = await authService.atualizarPerfil(req.user!.id, req.user!.tipo, req.body);
    res.json({ message: 'Perfil atualizado com sucesso!', user, token });
  })
);

// ─── RECUPERAÇÃO DE SENHA ───────────────────────────

/**
 * POST /api/auth/esqueci-senha
 * Inicia o fluxo de recuperação de senha gerando um token temporário de 30 minutos e enviando
 * o link por e-mail (via SMTP) quando a conta existir. Retorna sempre mensagem genérica para evitar
 * enumeração de contas cadastradas.
 *
 * @param req Requisição contendo o `email` da conta a recuperar.
 * @param res Resposta HTTP com mensagem neutra de confirmação.
 * @returns Confirmação de solicitação de redefinição.
 * @throws {AppError} 400 caso o campo `email` não seja informado.
 */
router.post(
  '/esqueci-senha',
  capturarErros(async (req: Request, res: Response) => {
    await authService.solicitarRedefinicaoSenha(req.body.email);
    res.json({ message: 'Se o e-mail estiver cadastrado, você receberá um link para redefinir sua senha.' });
  })
);

/**
 * POST /api/auth/redefinir-senha
 * Conclui a recuperação de senha validando o token temporário (não expirado e não utilizado)
 * e aplicando a nova senha criptografada com bcrypt.
 *
 * @param req Requisição contendo `token` e `nova_senha` no corpo JSON.
 * @param res Resposta HTTP confirmando a alteração da senha.
 * @returns Mensagem de sucesso na redefinição.
 * @throws {AppError} 400 se o token for inválido/expirado ou se a nova senha não atender à política de segurança.
 */
router.post(
  '/redefinir-senha',
  capturarErros(async (req: Request, res: Response) => {
    await authService.redefinirSenha(req.body);
    res.json({ message: 'Senha redefinida com sucesso! Faça login com sua nova senha.' });
  })
);

/**
 * GET /api/auth/verificar-token-reset/:token
 * Verifica preventivamente se um token de recuperação de senha existe, ainda não foi utilizado
 * e está dentro do prazo de validade antes de exibir o formulário de nova senha no frontend.
 *
 * @param req Requisição contendo o parâmetro de rota `token`.
 * @param res Resposta HTTP com `{ valido: boolean }`.
 * @returns Indicador booleano de validade do token.
 */
router.get('/verificar-token-reset/:token', (req: Request, res: Response) => {
  res.json({ valido: authService.tokenDeRedefinicaoValido(req.params.token) });
});

// O server.ts importa este router e o liga ao prefixo da URL.
export default router;
