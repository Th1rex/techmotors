/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Pasta utils/: funções utilitárias "puras". Elas só recebem valores e devolvem um resultado, sem acessar
 * o banco nem a requisição HTTP. Por isso podem ser usadas por vários services e testadas sozinhas
 * (cada uma tem um arquivo .test.ts ao lado).
 * Aqui ficam as regras do atendimento da oficina: quais mudanças de status são permitidas, a validação
 * dos itens e textos da Ordem de Serviço (OS) e o cálculo dos valores.
 */

// Regras do fluxo de atendimento da oficina (quadro de solicitações + ordem de serviço).

// type com valores entre aspas separados por | é uma "união": o status só pode ser um desses textos.
// Se o código tentar usar outro valor (ex.: 'finalizado'), o TypeScript acusa o erro antes de rodar.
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
// Record<A, B> é um objeto que tem uma chave para cada valor de A, e cada chave guarda um valor do tipo B.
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
  // hasOwnProperty confere se a ação é mesmo uma chave do objeto (e não algo herdado, como "toString").
  // Assim um texto qualquer vindo da requisição nunca é tratado como ação válida.
  if (typeof acao !== 'string' || !Object.prototype.hasOwnProperty.call(TRANSICOES_ATENDIMENTO, acao)) return null;
  return TRANSICOES_ATENDIMENTO[acao as AcaoAtendimento];
}

// "as const" congela a lista: o TypeScript passa a conhecer cada valor exato, e não só "uma lista de textos".
export const TIPOS_ITEM_ATENDIMENTO = ['peca_instalada', 'peca_retirada', 'produto', 'mao_de_obra'] as const;
export const UNIDADES_ITEM_ATENDIMENTO = ['un', 'L', 'ml', 'kg', 'g', 'm', 'par', 'jogo', 'kit', 'h'] as const;
export const LIMITE_TEXTO_REGISTRO = 2000;

// (typeof LISTA)[number] gera o tipo "qualquer valor da lista": aqui, um dos quatro tipos de item.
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
  // Contas com decimais no computador podem dar resultados como 0.1 + 0.2 = 0.30000000000000004.
  // Trabalhar em centavos (números inteiros) e só dividir por 100 no final evita esse problema com dinheiro.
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
  // Desestruturação: tira cada campo do body e cria uma variável com o mesmo nome.
  // "body || {}" evita erro caso o body venha vazio. Cada if abaixo devolve a primeira mensagem de erro encontrada.
  const { tipo, codigo, descricao, quantidade, unidade, valor_unitario } = body || {};
  if (!TIPOS_ITEM_ATENDIMENTO.includes(tipo)) return { error: 'Tipo de item inválido.' };
  if (typeof descricao !== 'string' || !descricao.trim()) return { error: 'Descreva a peça, o produto ou o serviço.' };
  if (descricao.trim().length > 120) return { error: 'A descrição deve ter no máximo 120 caracteres.' };
  if (codigo != null && typeof codigo !== 'string') return { error: 'Código inválido.' };
  if (typeof codigo === 'string' && codigo.trim().length > 40)
    return { error: 'O código deve ter no máximo 40 caracteres.' };

  // Number() converte o texto recebido em número e o arredonda para 2 casas. Number.isFinite recusa NaN
  // (texto que não é número) e infinito.
  const qtd = centavos(Number(quantidade)) / 100;
  if (quantidade === '' || quantidade == null || !Number.isFinite(qtd) || qtd <= 0 || qtd > 9999) {
    return { error: 'Informe uma quantidade entre 0,01 e 9999.' };
  }

  // Operador ternário (condição ? valor_se_sim : valor_se_não): sem unidade informada, usa "un" (unidade).
  const un = unidade == null || unidade === '' ? 'un' : unidade;
  if (!UNIDADES_ITEM_ATENDIMENTO.includes(un)) return { error: 'Unidade inválida.' };

  // Peça retirada é apenas informativa: não entra nos valores da OS.
  let valor: number | null = null;
  if (tipo !== 'peca_retirada' && valor_unitario !== '' && valor_unitario != null) {
    valor = centavos(Number(valor_unitario)) / 100;
    if (!Number.isFinite(valor) || valor < 0 || valor > 1000000) return { error: 'Informe um valor unitário válido.' };
  }

  return {
    // Tudo válido: devolve os dados já limpos (trim tira espaços das pontas; código vazio vira null).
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
  // "'error' in objeto" confere se o resultado tem o campo error. Se tiver, devolve o erro e para por aqui.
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
  // Percorre os itens somando em centavos: mão de obra num total, peças e produtos em outro.
  // continue pula para o próximo item (peça retirada ou item sem preço não soma nada).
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
