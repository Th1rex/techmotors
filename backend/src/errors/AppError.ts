/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Define uma classe, que é um molde para criar objetos. "AppError extends Error" quer dizer que o AppError
 * é um erro comum do JavaScript com informações a mais: o status HTTP e campos extras.
 * Uso típico no service: throw new AppError(404, 'Agendamento não encontrado').
 * O throw interrompe a função na hora e o erro "sobe" até o tratarErros, que monta a resposta HTTP.
 * Códigos usados no projeto: 400 dado inválido, 401 não logado, 403 sem permissão, 404 não existe,
 * 409 conflito ou duplicado, 422 regra da agenda violada, 500 falha inesperada.
 */

/**
 * Representa um erro padronizado de regra de negócio ou de validação no TechMotors.
 * Lançado pela camada de serviços e interceptado pelo middleware `tratarErros`
 * para devolver a resposta HTTP correspondente ao cliente.
 */
export class AppError extends Error {
  // readonly: o valor é definido no construtor e não pode mudar depois.
  readonly status: number;
  // Campos adicionais devolvidos no JSON junto com "error" (ex.: lista de erros do cadastro).
  readonly extras?: Record<string, unknown>;
  // Erro original quando a falha é inesperada (status 500); só aparece no log do servidor.
  causa?: unknown;

  /**
   * Cria uma instância de erro de aplicação mapeada para um código de status HTTP.
   *
   * @param status Código HTTP que será retornado na resposta (ex.: 400, 403, 404, 409).
   * @param mensagem Mensagem descritiva da violação de regra de negócio voltada ao usuário.
   * @param extras Metadados adicionais opcionais a serem mesclados no corpo JSON da resposta.
   */
  constructor(status: number, mensagem: string, extras?: Record<string, unknown>) {
    // O constructor roda a cada "new AppError(...)". super(mensagem) chama o construtor da classe-mãe (Error),
    // que guarda a mensagem; depois o AppError guarda o próprio status e os extras.
    super(mensagem);
    this.name = 'AppError';
    this.status = status;
    this.extras = extras;
  }

  /**
   * Instancia um erro HTTP 500 preservando a causa técnica original apenas para log interno,
   * expondo ao usuário final somente uma mensagem amigável e segura.
   *
   * @param mensagem Mensagem amigável de falha exibida ao usuário na resposta HTTP.
   * @param causa Exceção original capturada durante a execução da operação (ex.: falha do SQLite).
   * @returns Instância de `AppError` configurada com status 500 e a causa anexada.
   */
  static interno(mensagem: string, causa: unknown): AppError {
    // static: a função pertence à classe, e não a um objeto criado por ela; chama-se AppError.interno(...).
    const erro = new AppError(500, mensagem);
    erro.causa = causa;
    return erro;
  }
}

/**
 * Verifica se a exceção capturada corresponde a uma violação de restrição `UNIQUE` do SQLite
 * (ex.: CPF, CNPJ, e-mail, placa ou horário de agendamento duplicado).
 *
 * @param err Exceção capturada em bloco `catch`.
 * @returns `true` quando o erro for uma instância de `Error` de unicidade do SQLite.
 */
export function ehErroDeUnicidade(err: unknown): err is Error {
  // O tipo de retorno "err is Error" avisa ao TypeScript: se a resposta for true, err pode ser usado como Error.
  return err instanceof Error && err.message.includes('UNIQUE constraint failed');
}

/**
 * Verifica se a exceção capturada corresponde a uma violação de chave estrangeira (`FOREIGN KEY`)
 * no SQLite (ex.: tentativa de vincular registro a uma entidade inexistente ou excluir item referenciado).
 *
 * @param err Exceção capturada em bloco `catch`.
 * @returns `true` quando o erro for uma instância de `Error` de integridade referencial do SQLite.
 */
export function ehErroDeChaveEstrangeira(err: unknown): err is Error {
  return err instanceof Error && err.message.includes('FOREIGN KEY constraint failed');
}

/**
 * Executa uma operação crítica de banco de dados garantindo que falhas inesperadas sejam convertidas
 * em `AppError` 500 com mensagem amigável, enquanto erros de negócio (`AppError`) e de unicidade (409)
 * são propagados intactos para tratamento específico.
 *
 * @param mensagem Mensagem amigável exibida ao cliente caso ocorra uma falha interna não prevista.
 * @param operacao Função síncrona que executa a consulta ou transação no banco de dados.
 * @returns Resultado retornado pela função `operacao` em caso de sucesso.
 * @throws {AppError} Propaga `AppError` original de negócio ou encapsula falhas inesperadas como status 500.
 * @throws {Error} Propaga erro nativo de `UNIQUE constraint failed` para mapeamento HTTP 409 no `tratarErros`.
 */
export function comMensagemDeFalha<T>(mensagem: string, operacao: () => T): T {
  try {
    // <T> é um tipo genérico: a função devolve o mesmo tipo de valor que a operação devolveria.
    // try/catch: tenta executar a operação; se ela lançar erro, o catch recebe esse erro.
    return operacao();
  } catch (err) {
    if (err instanceof AppError || ehErroDeUnicidade(err)) throw err;
    throw AppError.interno(mensagem, err);
  }
}
