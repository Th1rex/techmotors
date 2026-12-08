/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Pasta utils/: funções utilitárias "puras". Elas só recebem valores e devolvem um resultado, sem acessar
 * o banco nem a requisição HTTP. Por isso podem ser usadas por vários services e testadas sozinhas
 * (cada uma tem um arquivo .test.ts ao lado).
 */

// Endereço da oficina: lista oficial das 27 unidades federativas usada para validar o campo UF
// no cadastro e na edição do perfil (o front monta a lista suspensa com as mesmas siglas, em api.js).

/** Siglas das 26 UFs e do Distrito Federal, em ordem alfabética do nome do estado. */
export const UFS_BRASIL = [
  'AC',
  'AL',
  'AP',
  'AM',
  'BA',
  'CE',
  'DF',
  'ES',
  'GO',
  'MA',
  'MT',
  'MS',
  'MG',
  'PA',
  'PB',
  'PR',
  'PE',
  'PI',
  'RJ',
  'RN',
  'RS',
  'RO',
  'RR',
  'SC',
  'SP',
  'SE',
  'TO',
] as const;

/** Mensagem única de erro para UF fora da lista (cadastro, perfil e perfil da oficina). */
export const MENSAGEM_UF_INVALIDA = 'UF inválida. Selecione uma das 27 siglas de estado (ex.: DF, SP).';

/**
 * Padroniza a UF recebida da tela ou da API: remove espaços e converte para maiúsculas.
 *
 * @param uf - Valor bruto do campo UF.
 * @returns Sigla em maiúsculas (vazia quando o valor não é texto).
 */
export function normalizarUf(uf: unknown): string {
  return typeof uf === 'string' ? uf.trim().toUpperCase() : '';
}

/**
 * Verifica se o valor informado é uma das 27 siglas de UF (aceita minúsculas e espaços nas pontas).
 *
 * @param uf - Valor bruto do campo UF.
 * @returns `true` quando a sigla existe na lista oficial.
 */
export function ufValida(uf: unknown): boolean {
  // "as readonly string[]" faz o TypeScript tratar a lista como lista de textos comuns, para o includes
  // aceitar qualquer texto (e não só as 27 siglas exatas que o "as const" definiu).
  return (UFS_BRASIL as readonly string[]).includes(normalizarUf(uf));
}
