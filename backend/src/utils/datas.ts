// Datas de calendário no fuso de Brasília. O servidor pode rodar em UTC (como no Render):
// sem isso, depois das 21h o "hoje" já seria o dia seguinte e a semana da agenda viraria antes.
export const FUSO_HORARIO = 'America/Sao_Paulo';

const formatoData = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO_HORARIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

// Data de hoje no fuso de Brasília (AAAA-MM-DD).
export function hoje(agora: Date = new Date()): string {
  const partes = formatoData.formatToParts(agora);
  const valor = (tipo: string) => partes.find((parte) => parte.type === tipo)?.value;
  return `${valor('year')}-${valor('month')}-${valor('day')}`;
}

// Mês atual no fuso de Brasília (AAAA-MM).
export function mesAtual(agora: Date = new Date()): string {
  return hoje(agora).substring(0, 7);
}

// Soma dias a uma data AAAA-MM-DD. Conta em UTC ao meio-dia, então não depende do fuso do servidor.
export function somarDias(data: string, dias: number): string {
  const d = new Date(`${data}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().split('T')[0];
}

// Segunda-feira da semana atual (semana de segunda a domingo), no fuso de Brasília.
export function segundaFeiraDaSemana(agora: Date = new Date()): string {
  const dataDeHoje = hoje(agora);
  const diaDaSemana = new Date(`${dataDeHoje}T12:00:00Z`).getUTCDay(); // 0 = domingo
  return somarDias(dataDeHoje, diaDaSemana === 0 ? -6 : 1 - diaDaSemana);
}
