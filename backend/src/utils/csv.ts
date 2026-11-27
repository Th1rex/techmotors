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
  return [headers, ...rows].map((row) => row.map(formatarCelulaCsv).join(';')).join('\r\n');
}
