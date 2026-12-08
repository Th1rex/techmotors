/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Pasta utils/: funções utilitárias "puras". Elas só recebem valores e devolvem um resultado, sem acessar
 * o banco nem a requisição HTTP. Por isso podem ser usadas por vários services e testadas sozinhas
 * (cada uma tem um arquivo .test.ts ao lado).
 * CSV (valores separados por vírgula) é um arquivo de texto que o Excel abre como planilha: cada linha do
 * texto é uma linha da tabela, e um separador divide as colunas. Aqui o separador é o ponto e vírgula,
 * o padrão do Excel em português. É usado na exportação das métricas da oficina e do admin.
 */

// Uma célula pode receber texto, número ou ficar vazia (null/undefined).
export type CsvValue = string | number | null | undefined;

/**
 * Formata e sanitiza um valor individual para inclusão segura em uma célula CSV.
 * Previne ataques de CSV Injection (Formula Injection) prefixando com apóstrofo valores textuais
 * iniciados por `=`, `+`, `-` ou `@`, além de escapar aspas duplas internas segundo a RFC 4180.
 *
 * @param value Valor bruto da célula (texto, número, nulo ou indefinido).
 * @returns Valor da célula envolvido em aspas duplas e devidamente escapado.
 */
function formatarCelulaCsv(value: CsvValue): string {
  if (value === null || value === undefined) return '""';

  // trimStart()[0] pega o primeiro caractere depois dos espaços do início do texto.
  const text = typeof value === 'number' ? String(value) : value;
  const firstNonWhitespace = typeof value === 'string' ? value.trimStart()[0] : '';
  // Mitigação contra execução de fórmulas maliciosas ao abrir o CSV no Excel/LibreOffice
  const safeText = typeof value === 'string' && ['=', '+', '-', '@'].includes(firstNonWhitespace) ? `'${value}` : text;
  return `"${safeText.replace(/"/g, '""')}"`;
}

/**
 * Gera o conteúdo completo de um arquivo CSV separado por ponto e vírgula (`;`) com quebras CRLF,
 * utilizado na exportação de relatórios e métricas financeiras das oficinas e do painel administrativo.
 *
 * @param headers Lista com os títulos das colunas do cabeçalho do relatório.
 * @param rows Matriz bidimensional contendo os valores de cada linha do relatório.
 * @returns String formatada em CSV pronta para download.
 */
export function gerarCsv(headers: string[], rows: CsvValue[][]): string {
  // [headers, ...rows] junta o cabeçalho e as linhas numa lista só (... "espalha" os itens de rows).
  // Cada linha tem as células formatadas e unidas por ; e as linhas são unidas com a quebra de linha do Windows (CRLF).
  return [headers, ...rows].map((row) => row.map(formatarCelulaCsv).join(';')).join('\r\n');
}
