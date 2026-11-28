// Regras do fluxo de atendimento da oficina (quadro de solicitações + ordem de serviço).

export type StatusAgendamento = 'solicitado' | 'confirmado' | 'em_andamento' | 'concluido' | 'cancelado' | 'recusado';
export type AcaoAtendimento = 'confirmar' | 'recusar' | 'iniciar' | 'concluir' | 'cancelar';

export interface TransicaoAtendimento {
  de: StatusAgendamento[];
  para: StatusAgendamento;
}

// Cada ação só é aceita a partir de determinados status.
// Máquina de estados do atendimento: solicitado -> confirmado -> em_andamento -> concluido.
// Recusar vale só para solicitações novas; cancelar (pela oficina) vale para confirmado ou em andamento.
// Fora dessas origens, executarAcaoAtendimento responde 409. O cancelamento feito pelo cliente segue
// outra regra (cancelarPeloCliente: solicitado ou confirmado).
export const TRANSICOES_ATENDIMENTO: Record<AcaoAtendimento, TransicaoAtendimento> = {
  confirmar: { de: ['solicitado'], para: 'confirmado' },
  recusar: { de: ['solicitado'], para: 'recusado' },
  iniciar: { de: ['confirmado'], para: 'em_andamento' },
  concluir: { de: ['em_andamento'], para: 'concluido' },
  cancelar: { de: ['confirmado', 'em_andamento'], para: 'cancelado' },
};

/**
 * Busca a regra de transição de status correspondente a uma ação de atendimento acionada pela oficina
 * no quadro Kanban (`confirmar`, `recusar`, `iniciar`, `concluir` ou `cancelar`).
 *
 * @param acao Nome da ação recebida na requisição de atualização de status do agendamento.
 * @returns Objeto `TransicaoAtendimento` com os status de origem permitidos e o status de destino, ou `null` se a ação for inválida.
 */
export function obterTransicaoAtendimento(acao: unknown): TransicaoAtendimento | null {
  if (typeof acao !== 'string' || !Object.prototype.hasOwnProperty.call(TRANSICOES_ATENDIMENTO, acao)) return null;
  return TRANSICOES_ATENDIMENTO[acao as AcaoAtendimento];
}

export const TIPOS_ITEM_ATENDIMENTO = ['peca_instalada', 'peca_retirada', 'produto', 'mao_de_obra'] as const;
export const UNIDADES_ITEM_ATENDIMENTO = ['un', 'L', 'ml', 'kg', 'g', 'm', 'par', 'jogo', 'kit', 'h'] as const;
export const LIMITE_TEXTO_REGISTRO = 2000;

export type TipoItemAtendimento = (typeof TIPOS_ITEM_ATENDIMENTO)[number];

export interface ItemAtendimento {
  tipo: TipoItemAtendimento;
  codigo: string | null;
  descricao: string;
  quantidade: number;
  unidade: string;
  valor_unitario: number | null;
}

/**
 * Converte um valor decimal monetário ou quantitativo para inteiro em centavos (duas casas decimais),
 * evitando imprecisões de aritmética de ponto flutuante IEEE 754.
 *
 * @param valor Número decimal a ser convertido.
 * @returns Valor multiplicado por 100 e arredondado para o inteiro mais próximo.
 */
function centavos(valor: number): number {
  return Math.round(valor * 100);
}

/**
 * Valida e normaliza os dados de um item lançado na Ordem de Serviço (peça instalada, peça retirada,
 * produto aplicado ou mão de obra) durante o atendimento do veículo na oficina.
 *
 * @param body Payload recebido da requisição contendo `tipo`, `codigo`, `descricao`, `quantidade`, `unidade` e `valor_unitario`.
 * @returns Objeto contendo `{ dados: ItemAtendimento }` validados ou `{ error: string }` com a mensagem de validação.
 */
export function validarItemAtendimento(body: any): { error: string } | { dados: ItemAtendimento } {
  const { tipo, codigo, descricao, quantidade, unidade, valor_unitario } = body || {};
  if (!TIPOS_ITEM_ATENDIMENTO.includes(tipo)) return { error: 'Tipo de item inválido.' };
  if (typeof descricao !== 'string' || !descricao.trim()) return { error: 'Descreva a peça, o produto ou o serviço.' };
  if (descricao.trim().length > 120) return { error: 'A descrição deve ter no máximo 120 caracteres.' };
  if (codigo != null && typeof codigo !== 'string') return { error: 'Código inválido.' };
  if (typeof codigo === 'string' && codigo.trim().length > 40)
    return { error: 'O código deve ter no máximo 40 caracteres.' };

  const qtd = centavos(Number(quantidade)) / 100;
  if (quantidade === '' || quantidade == null || !Number.isFinite(qtd) || qtd <= 0 || qtd > 9999) {
    return { error: 'Informe uma quantidade entre 0,01 e 9999.' };
  }

  const un = unidade == null || unidade === '' ? 'un' : unidade;
  if (!UNIDADES_ITEM_ATENDIMENTO.includes(un)) return { error: 'Unidade inválida.' };

  // Peça retirada é apenas informativa: não entra nos valores da OS.
  let valor: number | null = null;
  if (tipo !== 'peca_retirada' && valor_unitario !== '' && valor_unitario != null) {
    valor = centavos(Number(valor_unitario)) / 100;
    if (!Number.isFinite(valor) || valor < 0 || valor > 1000000) return { error: 'Informe um valor unitário válido.' };
  }

  return {
    dados: {
      tipo,
      codigo: typeof codigo === 'string' && codigo.trim() ? codigo.trim() : null,
      descricao: descricao.trim(),
      quantidade: qtd,
      unidade: un,
      valor_unitario: valor,
    },
  };
}

/**
 * Valida um campo textual livre do registro técnico da Ordem de Serviço, garantindo que seja string
 * e respeite o limite máximo de caracteres (`LIMITE_TEXTO_REGISTRO`).
 *
 * @param valor Conteúdo bruto enviado para o campo de texto.
 * @param rotulo Nome amigável do campo para compor a mensagem de erro em caso de falha.
 * @returns Objeto `{ texto: string | null }` normalizado ou `{ error: string }` se inválido.
 */
function validarTextoRegistro(valor: unknown, rotulo: string): { error: string } | { texto: string | null } {
  if (valor != null && typeof valor !== 'string') return { error: `Texto inválido no campo ${rotulo}.` };
  const texto = (valor || '').trim();
  if (texto.length > LIMITE_TEXTO_REGISTRO) {
    return { error: `O campo ${rotulo} deve ter no máximo ${LIMITE_TEXTO_REGISTRO} caracteres.` };
  }
  return { texto: texto || null };
}

/**
 * Valida os campos descritivos do diagnóstico técnico da Ordem de Serviço (`defeito_reclamado`
 * e `descricao_servicos`) preenchidos pela oficina durante o atendimento.
 *
 * @param body Corpo da requisição contendo os textos do registro técnico.
 * @returns Objeto `{ dados }` com os campos higienizados ou `{ error }` caso algum campo exceda o limite ou tipo esperado.
 */
export function validarRegistroAtendimento(
  body: any
): { error: string } | { dados: { defeito_reclamado: string | null; descricao_servicos: string | null } } {
  const defeito = validarTextoRegistro(body?.defeito_reclamado, 'defeito reclamado');
  if ('error' in defeito) return defeito;
  const descricao = validarTextoRegistro(body?.descricao_servicos, 'descrição dos serviços');
  if ('error' in descricao) return descricao;
  return { dados: { defeito_reclamado: defeito.texto, descricao_servicos: descricao.texto } };
}

interface ItemComValor {
  tipo: string;
  quantidade: number;
  valor_unitario: number | null;
}

/**
 * Calcula o subtotal financeiro de um item da Ordem de Serviço (`quantidade * valor_unitario`),
 * retornando `null` para peças retiradas do veículo ou itens sem preço unitário definido.
 *
 * @param item Item do atendimento contendo tipo, quantidade e valor unitário.
 * @returns Valor total do item arredondado em duas casas decimais, ou `null` quando não precificável.
 */
export function valorTotalItem(item: ItemComValor): number | null {
  if (item.tipo === 'peca_retirada' || item.valor_unitario == null) return null;
  return centavos(item.quantidade * item.valor_unitario) / 100;
}

/**
 * Consolida os totais financeiros da Ordem de Serviço separando o subtotal de peças/produtos,
 * o subtotal de mão de obra e o valor geral, somando em centavos para evitar erro de ponto flutuante.
 *
 * @param itens Lista de itens lançados no atendimento do agendamento.
 * @returns Objeto com os totais `pecas_produtos`, `mao_de_obra` e `geral` em reais.
 */
export function calcularTotaisAtendimento(itens: ItemComValor[]) {
  let pecasProdutos = 0;
  let maoDeObra = 0;
  for (const item of itens) {
    const total = valorTotalItem(item);
    if (total == null) continue;
    if (item.tipo === 'mao_de_obra') maoDeObra += centavos(total);
    else pecasProdutos += centavos(total);
  }
  return {
    pecas_produtos: pecasProdutos / 100,
    mao_de_obra: maoDeObra / 100,
    geral: (pecasProdutos + maoDeObra) / 100,
  };
}
