import { Request, Response, NextFunction } from 'express';

import { AppError, ehErroDeUnicidade } from '../errors/AppError';

import { AuthRequest } from './auth';

type Manipulador = (req: AuthRequest, res: Response, next: NextFunction) => unknown;

// Envolve um manipulador de rota para que qualquer erro (síncrono ou assíncrono)
// seja repassado ao tratarErros, sem precisar de try/catch em cada rota.
export function capturarErros(manipulador: Manipulador) {
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      await manipulador(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

// Erros que o próprio Express gera antes de chegar nas rotas (JSON malformado,
// corpo acima do limite) já trazem um status 4xx.
function statusDeErroDoExpress(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

// Middleware de erro do Express (precisa dos 4 parâmetros). Registrado depois das rotas.
export function tratarErros(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  if (res.headersSent) {
    next(err);
    return;
  }

  if (err instanceof AppError) {
    if (err.status >= 500) console.error(err.causa ?? err);
    res.status(err.status).json({ error: err.message, ...err.extras });
    return;
  }

  if (ehErroDeUnicidade(err)) {
    res.status(409).json({ error: 'Este registro já existe.' });
    return;
  }

  const statusExpress = statusDeErroDoExpress(err);
  if (statusExpress) {
    res.status(statusExpress).json({ error: 'Requisição inválida.' });
    return;
  }

  // Erro inesperado: o detalhe fica no log e nunca é devolvido ao cliente.
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
}
