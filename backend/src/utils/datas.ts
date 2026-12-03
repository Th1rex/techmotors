// Datas de calendário no fuso de Brasília. O servidor pode rodar em UTC (como no Render):
// sem isso, depois das 21h o "hoje" já seria o dia seguinte e a semana da agenda viraria antes.
export const FUSO_HORARIO = 'America/Sao_Paulo';

const formatoData = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_HORARIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Obtém a data corrente no fuso horário de Brasília (`America/Sao_Paulo`) no formato ISO `AAAA-MM-DD`,
 * garantindo consistência nos agendamentos independentemente do fuso do servidor de hospedagem.
 *
 * @param agora Instância de `Date` de referência (padrão: data/hora atual do sistema).
 * @returns Data formatada como `AAAA-MM-DD` no fuso de Brasília.
 */
export function hoje(agora: Date = new Date()): string {
  const partes = formatoData.formatToParts(agora);
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

/**
 * Obtém o ano e mês vigentes no fuso horário de Brasília no formato `AAAA-MM`,
 * utilizado para consolidar métricas mensais de agendamentos e faturamento.
 *
 * @param agora Instância de `Date` de referência (padrão: data/hora atual do sistema).
 * @returns String representando o mês atual no formato `AAAA-MM`.
 */
export function mesAtual(agora: Date = new Date()): string {
  return hoje(agora).substring(0, 7);
}

/**
 * Adiciona ou subtrai uma quantidade de dias a uma data `AAAA-MM-DD` de forma imune a variações
 * de fuso horário do servidor, ancorando o cálculo ao meio-dia UTC (`12:00:00Z`).
 *
 * @param data Data base no formato `AAAA-MM-DD`.
 * @param dias Quantidade de dias a somar (positivo) ou subtrair (negativo).
 * @returns Nova data calculada no formato `AAAA-MM-DD`.
 */
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().split('T')[0];
}

/**
 * Converte uma data `AAAA-MM-DD` (com ou sem hora) para o padrão brasileiro `dd/mm/aaaa`,
 * acrescentando ` às HH:mm` quando a hora é informada. Centraliza o formato usado nos textos
 * das notificações (ex.: "08/12/2026 às 10:00", nunca "2026-12-08").
 *
 * @param data Data no formato `AAAA-MM-DD` (aceita também `AAAA-MM-DD HH:MM[:SS]` e `AAAA-MM-DDTHH:MM`).
 * @param hora Hora opcional `HH:MM` (ou `HH:MM:SS`); sem ela, usa a hora contida em `data`, se houver.
 * @returns Data formatada em `dd/mm/aaaa` (com ` às HH:mm` quando houver hora) ou o texto original se não for uma data.
 */
export function formatarDataBR(data: string, hora?: string): string {
  const partes = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}:\d{2}))?/.exec(data || '');
  if (!partes) return data;
  const [, ano, mes, dia, horaDaData] = partes;
  const horaFinal = (hora || horaDaData || '').substring(0, 5);
  return `${dia}/${mes}/${ano}${horaFinal ? ` às ${horaFinal}` : ''}`;
}

/**
 * Calcula a data da segunda-feira correspondente à semana atual (considerando semana de segunda a domingo)
 * no fuso horário de Brasília, utilizada como marco inicial padrão da agenda semanal da oficina.
 *
 * @param agora Instância de `Date` de referência (padrão: data/hora atual do sistema).
 * @returns Data da segunda-feira da semana vigente no formato `AAAA-MM-DD`.
 */
export function segundaFeiraDaSemana(agora: Date = new Date()): string {
  const dataDeHoje = hoje(agora);
  const diaDaSemana = new Date(`${dataDeHoje}T12:00:00Z`).getUTCDay(); // 0 = domingo
  // Quando hoje é domingo (0), recua 6 dias para alcançar a segunda-feira anterior
  return somarDias(dataDeHoje, diaDaSemana === 0 ? -6 : 1 - diaDaSemana);
}
