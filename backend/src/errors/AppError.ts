// Erro de regra de negócio: os services lançam AppError e o middleware tratarErros
// transforma em resposta HTTP com o status e a mensagem informados.
export class AppError extends Error {
  readonly status: number;
  // Campos adicionais devolvidos no JSON junto com "error" (ex.: lista de erros do cadastro).
  readonly extras?: Record<string, unknown>;
  // Erro original quando a falha é inesperada (status 500); só aparece no log do servidor.
  causa?: unknown;

  constructor(status: number, mensagem: string, extras?: Record<string, unknown>) {
    super(mensagem);
    this.name = 'AppError';
    this.status = status;
    this.extras = extras;
  }

  // Falha inesperada em uma operação conhecida: o cliente recebe uma mensagem amigável
  // e o erro real fica registrado no console.
  static interno(mensagem: string, causa: unknown): AppError {
    const erro = new AppError(500, mensagem);
    erro.causa = causa;
    return erro;
  }
}

export function ehErroDeUnicidade(err: unknown): err is Error {
  return err instanceof Error && err.message.includes('UNIQUE constraint failed');
}

export function ehErroDeChaveEstrangeira(err: unknown): err is Error {
  return err instanceof Error && err.message.includes('FOREIGN KEY constraint failed');
}
