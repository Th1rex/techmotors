/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Os dois middlewares por onde passam todos os erros da API:
 * - capturarErros envolve as rotas e encaminha qualquer erro que aconteça nelas;
 * - tratarErros é o último middleware do server.ts e transforma o erro na resposta JSON
 *   { error: "mensagem" } com o status HTTP certo.
 * O Express reconhece um middleware de erro por ele ter 4 parâmetros: (err, req, res, next).
 */

import { Request, Response, NextFunction } from 'express';

import { AppError, ehErroDeUnicidade } from '../errors/AppError';

import type { AuthRequest } from './auth';

// type cria um apelido para um tipo. Manipulador é o formato de uma função de rota: (req, res, next).
type Manipulador = (req: AuthRequest, res: Response, next: NextFunction) => unknown;

/**
 * Envolve um controlador de rota do Express para capturar exceções síncronas ou assíncronas
 * e encaminhá-las automaticamente ao middleware global `tratarErros` via `next(err)`.
 *
 * @param manipulador Função controladora da rota que processa a requisição autenticada ou pública.
 * @returns Middleware assíncrono compatível com o Express que intercepta rejeições e erros lançados.
 */
export function capturarErros(manipulador: Manipulador) {
  // Devolve uma nova função que chama a rota original dentro de try/catch (async/await também captura
  // erros de código assíncrono). next(err), com um argumento, pula as rotas e vai direto ao tratarErros.
  return async (req: AuthRequest, res: Response, next: NextFunction): Promise<void> => {
    try {
      await manipulador(req, res, next);
    } catch (err) {
      next(err);
    }
  };
}

// Mensagem para cada restrição de unicidade do banco. O SQLite informa as colunas na
// mensagem do erro (ex.: "UNIQUE constraint failed: clientes.cpf").
const MENSAGENS_DE_DUPLICIDADE: Array<{ coluna: string; mensagem: string }> = [
  { coluna: 'agendamentos.data_hora', mensagem: 'Esse horário acabou de ser ocupado. Escolha outro.' },
  { coluna: 'avaliacoes.agendamento_id', mensagem: 'Você já avaliou este agendamento.' },
  { coluna: 'clientes.cpf', mensagem: 'CPF já cadastrado.' },
  { coluna: 'oficinas.cnpj', mensagem: 'CNPJ já cadastrado.' },
  { coluna: 'usuarios.email', mensagem: 'E-mail já cadastrado.' },
  { coluna: 'veiculos.placa', mensagem: 'Placa já cadastrada no sistema.' },
];

/**
 * Traduz a mensagem técnica de violação de índice único (`UNIQUE constraint failed`) do SQLite
 * em uma mensagem de negócio clara para o usuário final no TechMotors.
 *
 * @param err Instância de erro lançada pelo driver `node:sqlite`.
 * @returns Mensagem amigável correspondente à coluna duplicada ou mensagem padrão de duplicidade.
 */
function mensagemDeDuplicidade(err: Error): string {
  const conhecida = MENSAGENS_DE_DUPLICIDADE.find(({ coluna }) => err.message.includes(coluna));
  return conhecida ? conhecida.mensagem : 'Este registro já existe.';
}

/**
 * Extrai o código de status HTTP 4xx de erros gerados internamente pelos middlewares nativos do Express
 * (como `body-parser` em caso de JSON malformado ou payload acima do limite de 2 MB).
 *
 * @param err Objeto de erro capturado no pipeline do Express.
 * @returns Código HTTP entre 400 e 499 se presente no erro, ou `null` caso contrário.
 */
function statusDeErroDoExpress(err: unknown): number | null {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === 'number' && status >= 400 && status < 500 ? status : null;
}

/**
 * Middleware centralizado de tratamento de erros do Express para toda a API do TechMotors.
 * Converte instâncias de `AppError`, violações de unicidade do SQLite (HTTP 409) e erros de parsing
 * do Express em respostas JSON padronizadas, ocultando detalhes internos em falhas HTTP 500.
 *
 * @param err Exceção capturada durante o processamento da rota ou middleware anterior.
 * @param _req Objeto da requisição Express (não utilizado diretamente).
 * @param res Objeto da resposta Express usado para enviar o status HTTP e o payload `{ error }`.
 * @param next Callback de erro padrão do Express, acionado caso os cabeçalhos já tenham sido enviados.
 * @returns Sem retorno direto; finaliza a resposta HTTP com o código e mensagem adequados.
 */
export function tratarErros(err: unknown, _req: Request, res: Response, next: NextFunction): void {
  // Se a resposta já começou a ser enviada não dá mais para trocar o status; o Express encerra a conexão.
  if (res.headersSent) {
    next(err);
    return;
  }

  // 1) Erro de regra de negócio lançado pelos services (400, 403, 404, 409, 422...).
  if (err instanceof AppError) {
    if (err.status >= 500) console.error(err.causa ?? err);
    res.status(err.status).json({ error: err.message, ...err.extras });
    return;
  }

  // 2) Violação de UNIQUE no banco (e-mail, CPF, CNPJ, placa, avaliação repetida ou o índice parcial
  //    de horário ativo): vira 409 com mensagem de negócio, nunca 500.
  if (ehErroDeUnicidade(err)) {
    res.status(409).json({ error: mensagemDeDuplicidade(err) });
    return;
  }

  // 3) Erros do próprio Express, como JSON malformado (400) ou corpo acima de 2 MB (413).
  const statusExpress = statusDeErroDoExpress(err);
  if (statusExpress) {
    res.status(statusExpress).json({ error: 'Requisição inválida.' });
    return;
  }

  // 4) Erro inesperado: o detalhe fica no log e nunca é devolvido ao cliente.
  console.error(err);
  res.status(500).json({ error: 'Erro interno do servidor' });
}
