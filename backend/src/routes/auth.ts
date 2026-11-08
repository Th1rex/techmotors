import path from 'path';

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';

import { AppError } from '../errors/AppError';
import { autenticar, AuthRequest } from '../middleware/auth';
import { capturarErros } from '../middleware/tratarErros';
import * as authService from '../services/auth.service';

const router = Router();

// Configuração do multer para upload de fotos
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, authService.PASTA_UPLOADS),
  filename: (req: any, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, `perfil-${req.user?.id || 'unknown'}-${Date.now()}${ext}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: (_req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp'];
    const ext = path.extname(file.originalname).toLowerCase();
    if (allowed.includes(ext)) cb(null, true);
    else cb(new Error('Formato inválido. Use JPG, PNG ou WebP.'));
  },
});

// POST /api/auth/login
router.post(
  '/login',
  capturarErros(async (req: Request, res: Response) => {
    res.json(await authService.login(req.body.email, req.body.senha));
  })
);

// POST /api/auth/cadastro
router.post(
  '/cadastro',
  capturarErros(async (req: Request, res: Response) => {
    res.status(201).json(await authService.cadastrar(req.body));
  })
);

// GET /api/auth/me
router.get('/me', autenticar, (req: AuthRequest, res: Response) => {
  res.json({ user: req.user });
});

// GET /api/auth/perfil — dados completos do perfil
router.get(
  '/perfil',
  autenticar,
  capturarErros((req: AuthRequest, res: Response) => {
    res.json(authService.buscarPerfil(req.user!.id));
  })
);

// POST /api/auth/foto — upload de foto de perfil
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

// DELETE /api/auth/foto — remover foto de perfil
router.delete(
  '/foto',
  autenticar,
  capturarErros((req: AuthRequest, res: Response) => {
    authService.removerFoto(req.user!.id);
    res.json({ message: 'Foto removida.' });
  })
);

// PUT /api/auth/perfil — atualizar perfil
router.put(
  '/perfil',
  autenticar,
  capturarErros(async (req: AuthRequest, res: Response) => {
    const { user, token } = await authService.atualizarPerfil(req.user!.id, req.user!.tipo, req.body);
    res.json({ message: 'Perfil atualizado com sucesso!', user, token });
  })
);

// ─── RECUPERAÇÃO DE SENHA ───────────────────────────

// POST /api/auth/esqueci-senha
router.post(
  '/esqueci-senha',
  capturarErros(async (req: Request, res: Response) => {
    await authService.solicitarRedefinicaoSenha(req.body.email);
    res.json({ message: 'Se o e-mail estiver cadastrado, você receberá um link para redefinir sua senha.' });
  })
);

// POST /api/auth/redefinir-senha
router.post(
  '/redefinir-senha',
  capturarErros(async (req: Request, res: Response) => {
    await authService.redefinirSenha(req.body);
    res.json({ message: 'Senha redefinida com sucesso! Faça login com sua nova senha.' });
  })
);

// GET /api/auth/verificar-token-reset/:token
router.get('/verificar-token-reset/:token', (req: Request, res: Response) => {
  res.json({ valido: authService.tokenDeRedefinicaoValido(req.params.token) });
});

export default router;
