/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Pasta utils/: funções utilitárias "puras". Elas só recebem valores e devolvem um resultado, sem acessar
 * o banco nem a requisição HTTP. Por isso podem ser usadas por vários services e testadas sozinhas
 * (cada uma tem um arquivo .test.ts ao lado).
 * Validação, máscara e formatação de CPF (clientes) e CNPJ (oficinas).
 * Os dois últimos números de um CPF ou CNPJ são "dígitos verificadores": eles são calculados a partir dos
 * anteriores. Refazer a conta e comparar descobre erros de digitação e números inventados.
 */

/**
 * Remove todos os caracteres não numéricos de uma string, preservando apenas os dígitos de 0 a 9.
 *
 * @param valor Texto de entrada (ex.: CPF com pontuação).
 * @returns String contendo exclusivamente os dígitos numéricos.
 */
function somenteDigitos(valor: string): string {
  // Regex: \D significa "qualquer caractere que não é dígito" e o g (global) aplica em todas as ocorrências.
  // Cada um deles é trocado por '' (nada), sobrando só os números.
  return valor.replace(/\D/g, '');
}

/**
 * Calcula e valida um dígito verificador de CPF utilizando o algoritmo oficial de módulo 11
 * com pesos decrescentes.
 *
 * @param base Sequência de dígitos base do documento (9 dígitos para o 1º DV, 10 para o 2º DV).
 * @param digitos String cujo primeiro caractere é o dígito verificador esperado.
 * @param pesos Lista ordenada de multiplicadores aplicados a cada posição da base.
 * @returns `true` se o dígito verificador calculado coincidir com o dígito informado.
 */
function documentoComDigitosVerificadoresValidos(base: string, digitos: string, pesos: number[]): boolean {
  // [...base] separa o texto em caracteres. reduce percorre a lista acumulando um valor (total):
  // cada dígito é multiplicado pelo peso da sua posição e somado. O 0 no fim é o valor inicial da soma.
  // Módulo 11: o resto da divisão da soma por 11 define o dígito verificador.
  const soma = [...base].reduce(
    (total, caractere, indice) => total + Number(caractere) * pesos[indice % pesos.length],
    0
  );
  const resto = soma % 11;
  const verificador = resto < 2 ? 0 : 11 - resto;
  return verificador === Number(digitos[0]);
}

/**
 * Valida se um CPF informado no cadastro ou edição de perfil de cliente é estrutural e matematicamente
 * válido segundo as regras da Receita Federal, rejeitando sequências de dígitos repetidos.
 *
 * @param valor CPF com ou sem máscara de formatação.
 * @returns `true` quando o CPF possui 11 dígitos válidos e passa nos dois dígitos verificadores.
 */
export function cpfValido(valor: string): boolean {
  const cpf = somenteDigitos(valor);
  // Rejeita tamanhos diferentes de 11 ou sequências conhecidas de dígitos iguais (ex.: 111.111.111-11)
  if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

  const primeiroDigito = documentoComDigitosVerificadoresValidos(
    cpf.slice(0, 9),
    cpf.slice(9, 10),
    [10, 9, 8, 7, 6, 5, 4, 3, 2]
  );
  // Primeiro dígito verificador errado: nem precisa calcular o segundo.
  if (!primeiroDigito) return false;

  return documentoComDigitosVerificadoresValidos(cpf.slice(0, 10), cpf.slice(10), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
}

/**
 * Converte um caractere alfanumérico de CNPJ para seu valor numérico de cálculo segundo a norma
 * da Receita Federal para CNPJ alfanumérico (`ASCII - 48`).
 *
 * @param caractere Caractere único (dígito `0-9` ou letra maiúscula `A-Z`).
 * @returns Valor inteiro correspondente ao caractere para ponderação no módulo 11.
 */
function valorCaractereCnpj(caractere: string): number {
  // charCodeAt devolve o código ASCII do caractere: '0' é 48 e 'A' é 65. Menos 48, os dígitos valem 0 a 9
  // e as letras valem 17 em diante, como define a regra do CNPJ alfanumérico.
  return caractere.charCodeAt(0) - 48;
}

/**
 * Calcula um dígito verificador de CNPJ (numérico tradicional ou alfanumérico) percorrendo a base
 * da direita para a esquerda com pesos cíclicos de 2 a 9 em módulo 11.
 *
 * @param base Primeiros 12 caracteres (para o 1º DV) ou 13 caracteres (para o 2º DV) do CNPJ.
 * @returns Dígito verificador calculado (entre 0 e 9).
 */
function calcularDigitoCnpj(base: string): number {
  let peso = 2;
  let soma = 0;
  for (let indice = base.length - 1; indice >= 0; indice--) {
    soma += valorCaractereCnpj(base[indice]) * peso;
    // Os pesos vão de 2 a 9 e recomeçam em 2.
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  return resto < 2 ? 0 : 11 - resto;
}

/**
 * Valida se o CNPJ informado para cadastro ou atualização de oficina mecânica é válido,
 * suportando tanto o formato numérico tradicional quanto o padrão alfanumérico de 14 posições.
 *
 * @param valor CNPJ com ou sem máscara de pontuação.
 * @returns `true` quando o CNPJ respeita o formato e possui os dois dígitos verificadores corretos.
 */
export function cnpjValido(valor: string): boolean {
  const cnpj = valor.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  // As 12 primeiras posições aceitam letras/dígitos e as 2 últimas (DVs) devem ser numéricas
  if (!/^[A-Z0-9]{12}\d{2}$/.test(cnpj) || /^(\d)\1{13}$/.test(cnpj)) return false;

  const primeiroDigito = calcularDigitoCnpj(cnpj.slice(0, 12));
  if (primeiroDigito !== Number(cnpj[12])) return false;
  return calcularDigitoCnpj(cnpj.slice(0, 13)) === Number(cnpj[13]);
}

/**
 * Aplica progressivamente a máscara visual `000.000.000-00` a um CPF parcial ou completo.
 *
 * @param valor String contendo dígitos de CPF.
 * @returns CPF formatado com pontos e hífen, limitado a 11 dígitos.
 */
export function formatarCpf(valor: string): string {
  // Máscara aplicada aos poucos, enquanto o usuário digita. No replace, cada (...) captura um trecho e $1, $2...
  // recolocam esses trechos no texto novo, agora com pontos e hífen entre eles.
  const cpf = somenteDigitos(valor).slice(0, 11);
  return cpf
    .replace(/^(\d{3})(\d)/, '$1.$2')
    .replace(/^(\d{3})\.(\d{3})(\d)/, '$1.$2.$3')
    .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
}

/**
 * Aplica progressivamente a máscara visual `00.000.000/0000-00` a um CNPJ parcial ou completo.
 *
 * @param valor String contendo caracteres alfanuméricos de CNPJ.
 * @returns CNPJ em letras maiúsculas formatado com pontos, barra e hífen.
 */
export function formatarCnpj(valor: string): string {
  const cnpj = valor
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 14);
  return cnpj
    .replace(/^(.{2})(.)/, '$1.$2')
    .replace(/^(.{2})\.(.{3})(.)/, '$1.$2.$3')
    .replace(/^(.{2})\.(.{3})\.(.{3})(.)/, '$1.$2.$3/$4')
    .replace(/(.{4})(.{1,2})$/, '$1-$2');
}

/**
 * Padroniza um CPF de 11 dígitos no formato `000.000.000-00` antes de persistir ou consultar no banco SQLite.
 *
 * @param valor CPF bruto informado pelo usuário.
 * @returns CPF normalizado com pontuação padrão.
 */
export function normalizarCpf(valor: string): string {
  const cpf = somenteDigitos(valor);
  return cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

/**
 * Oculta os dígitos iniciais e finais do CPF (`***.000.000-**`) para exibição em telas e comprovantes,
 * atendendo ao princípio de minimização de dados pessoais da LGPD.
 *
 * @param valor CPF completo com ou sem pontuação.
 * @returns CPF parcialmente mascarado ou string vazia caso não possua 11 dígitos.
 */
export function mascararCpf(valor: string): string {
  const cpf = somenteDigitos(valor);
  if (cpf.length !== 11) return '';
  // slice(início, fim) recorta o texto: mostra só os dígitos do meio e esconde os outros com *.
  return `***.${cpf.slice(3, 6)}.${cpf.slice(6, 9)}-**`;
}

/**
 * Padroniza um CNPJ de 14 caracteres no formato `00.000.000/0000-00` em maiúsculas para armazenamento no banco.
 *
 * @param valor CNPJ bruto informado pela oficina.
 * @returns CNPJ normalizado com pontuação padrão.
 */
export function normalizarCnpj(valor: string): string {
  const cnpj = valor.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return cnpj.replace(/(.{2})(.{3})(.{3})(.{4})(.{2})/, '$1.$2.$3/$4-$5');
}
