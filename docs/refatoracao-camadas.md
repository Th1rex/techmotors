# Refatoração do Back-end em Camadas

Este documento registra a reorganização do back-end do TechMotors em camadas simples
(rota → service → banco), as correções de bugs feitas no caminho, os testes criados e as
pendências encontradas. Branch: `refactor/camadas-services` (novembro de 2026).

**Em números**

| Indicador | Antes | Depois |
|-----------|-------|--------|
| Chamadas ao banco (`.prepare(`) dentro de `routes/` | 175 | 0 |
| Linhas em `routes/` (4 arquivos) | 2.756 | 810 |
| Arquivos de regra de negócio (`services/`) | 0 | 5 (2.248 linhas) |
| Testes automatizados | 27 | 86 |
| Contrato da API (URLs, métodos, status de sucesso, campos do JSON) | — | inalterado |
| Front-end | — | não alterado |

---

## 1. Arquitetura: antes × depois

### Antes

Cada rota fazia tudo: lia a requisição, validava, aplicava a regra de negócio, executava o
SQL e montava a resposta. Os erros eram tratados rota a rota, cada uma com o próprio
`try/catch`.

```
Requisição HTTP
      │
      ▼
┌─────────────────────────────────────────────┐
│ Rota (routes/*.ts)                          │
│  valida + regra de negócio + SQL + resposta │
│  try/catch próprio → res.status(500)        │
│  .json({ error: err.message })              │
└─────────────────────────────────────────────┘
      │
      ▼
   SQLite
```

```
backend/src/
├── config/database.ts
├── middleware/auth.ts
├── routes/            ← 2.756 linhas, 175 consultas SQL
│   ├── admin.ts
│   ├── auth.ts
│   ├── cliente.ts
│   └── oficina.ts
├── utils/             ← atendimento.ts, csv.ts, documentos.ts
└── server.ts
```

Problemas que isso causava:

- **Regras espalhadas e repetidas.** A consulta "oficina aprovada e ativa" estava copiada
  em 4 rotas. O recálculo da nota média estava em 3. Não havia um lugar único para
  consultar ou testar uma regra.
- **Erros vazando detalhes do banco.** Toda falha inesperada devolvia `err.message` ao
  cliente, e com isso o texto do SQLite (nome de tabela e coluna, restrição violada).
- **Tratamento de duplicidade que nunca funcionava.** As rotas comparavam
  `err.code === 'SQLITE_CONSTRAINT_UNIQUE'`, código que o `node:sqlite` não usa. Horário
  ocupado, avaliação repetida e CPF duplicado caíam no 500 com o SQL na resposta.
- **Regras difíceis de testar.** Testar uma regra exigia subir o servidor e fazer
  requisições HTTP.

### Depois

```
Requisição HTTP
      │
      ▼
┌──────────────────────────────┐
│ Rota (routes/*.ts)           │  só HTTP: lê req, chama o service, responde
└──────────────────────────────┘
      │ chama uma função com parâmetros tipados
      ▼
┌──────────────────────────────┐
│ Service (services/*.ts)      │  regras de negócio + SQL
│  erro de regra →             │
│  throw new AppError(status,  │
│                     msg)     │
└──────────────────────────────┘
      │
      ▼
   SQLite

Qualquer erro lançado ──► middleware tratarErros ──► { "error": "mensagem" }
```

```
backend/src/
├── config/database.ts          # conexão, tabelas, seed e migrações
├── errors/
│   └── AppError.ts             # erro de regra de negócio (status + mensagem)
├── middleware/
│   ├── auth.ts                 # autenticação JWT e permissão por tipo (sem mudanças)
│   └── tratarErros.ts          # tratamento central de erros + capturarErros()
├── services/
│   ├── agendamento.service.ts  # horários, agendar, cancelar, fluxo de atendimento, registro, OS
│   ├── cliente.service.ts      # vitrine, busca, veículos, avaliações, favoritos, notificações
│   ├── oficina.service.ts      # aprovação, perfil, serviços, disponibilidade, bloqueios, métricas
│   ├── admin.service.ts        # aprovação de oficinas, usuários, ranking, moderação, painel
│   └── auth.service.ts         # login, cadastro, perfil, foto, recuperação de senha
├── routes/                     # os mesmos 4 arquivos, agora só com HTTP
│   ├── admin.ts
│   ├── auth.ts
│   ├── cliente.ts
│   └── oficina.ts
├── utils/
│   ├── atendimento.ts          # transições do fluxo, validação de itens, totais da OS
│   ├── csv.ts                  # geração de CSV
│   ├── datas.ts                # hoje, mês atual e semana no fuso de Brasília (novo)
│   └── documentos.ts           # CPF e CNPJ
└── server.ts                   # registra as rotas e, por último, o tratarErros
```

Não foram criados controllers, repositories nem validators separados. É de propósito: a
versão em duas camadas basta para o tamanho do sistema e mantém o código fácil de
acompanhar.

---

## 2. Responsabilidade de cada camada

| Camada | Arquivos | Faz | Não faz |
|--------|----------|-----|---------|
| **Rotas** | `routes/*.ts` | Aplica middlewares (`autenticar`, `exigirTipo`, multer), lê `req.params`, `req.query`, `req.body`, `req.user` e `req.file`, chama **uma** função do service e responde com `res.status(...).json(...)`. | Não acessa o banco nem decide regra de negócio. |
| **Services** | `services/*.ts` | Recebem parâmetros tipados, aplicam as regras de negócio, executam o SQL e devolvem os dados. Em erro de regra, lançam `AppError(status, 'mensagem')`. | Não conhecem `req` nem `res`. |
| **AppError** | `errors/AppError.ts` | Carrega o status HTTP e a mensagem em português de um erro de regra. Opcionalmente leva campos extras para o JSON (lista `errors` do cadastro, situação da aprovação da oficina). `AppError.interno()` mantém uma mensagem amigável para falhas inesperadas de operações conhecidas. | — |
| **tratarErros** | `middleware/tratarErros.ts` | Middleware de erro do Express (4 parâmetros), registrado depois das rotas. Converte cada tipo de erro na resposta HTTP certa (tabela abaixo). `capturarErros()` envolve as rotas e repassa qualquer exceção, síncrona ou assíncrona. | Nunca devolve ao cliente a mensagem do banco. |
| **Utilitários** | `utils/*.ts` | Regras puras, sem banco: transições do atendimento, validação de itens, totais da OS, CPF/CNPJ, CSV e datas no fuso de Brasília. | — |
| **Banco** | `config/database.ts` | Conexão, criação das tabelas, seed e migrações versionadas (tabela `migracoes`). | — |

**Tratamento de erros (`tratarErros`)**

| Erro recebido | Resposta |
|---------------|----------|
| `AppError` | `status` do erro + `{ "error": mensagem, ...extras }` |
| Restrição de unicidade do SQLite (`UNIQUE constraint failed`) | `409` + mensagem específica da restrição (horário, avaliação, CPF, CNPJ, e-mail, placa) ou "Este registro já existe." |
| Erro 4xx do próprio Express (JSON malformado, corpo acima de 2 MB) | Mesmo status + `{ "error": "Requisição inválida." }` |
| Qualquer outro erro | `500` + `{ "error": "Erro interno do servidor" }`; o erro real vai para o `console.error` |

**Exemplo: `POST /api/cliente/agendar`**

1. `routes/cliente.ts`: `autenticar` e `exigirTipo('cliente')` liberam a requisição. A rota
   chama `agendamentoService.agendar(req.user.id, req.body)`.
2. `agendamento.service.ts → agendar()`: valida os dados, confere a oficina, o veículo e os
   serviços, calcula duração e valor, verifica o horário com `gerarHorariosDisponiveis()`,
   grava o agendamento e notifica a oficina. Devolve o id.
3. A rota responde `201 { id, message: 'Agendamento solicitado!' }`.
4. Se algo falha (ex.: horário fora da agenda), o service lança
   `AppError(422, 'Horário indisponível...')`, o `capturarErros` repassa e o `tratarErros`
   responde `422 { error: 'Horário indisponível...' }`.

---

## 3. Regra de negócio → arquivo/função

Tabela para atualizar a Tabela 27 do TCC. Caminhos relativos a `backend/src/`.

### Agendamento

| Regra de negócio | Arquivo | Função |
|------------------|---------|--------|
| O cliente só vê e agenda em oficina aprovada e com conta ativa | `services/agendamento.service.ts` | `garantirOficinaVisivel` |
| Horários livres: grade da disponibilidade de hora em hora, sem horários passados, bloqueados ou ocupados por agendamento ativo | `services/agendamento.service.ts` | `gerarHorariosDisponiveis` / `listarHorariosLivres` |
| Agendamento exige oficina, ao menos um serviço, data, hora e veículo | `services/agendamento.service.ts` | `agendar` |
| O veículo precisa pertencer ao cliente que agenda | `services/agendamento.service.ts` | `agendar` |
| Os serviços precisam estar ativos e ser oferecidos pela oficina | `services/agendamento.service.ts` | `agendar` |
| Duração e valor estimado são a soma dos serviços escolhidos | `services/agendamento.service.ts` | `agendar` |
| O horário precisa estar entre os livres para a duração total (ocupado → 409; fora da agenda, bloqueado ou passado → 422) | `services/agendamento.service.ts` | `agendar` + `gerarHorariosDisponiveis` |
| Dois agendamentos ativos não podem ocupar o mesmo horário; cancelado ou recusado libera o horário | `config/database.ts` | índice `idx_agendamentos_horario_ativo` (`migrateHorarioUnicoSoParaAtivos`) |
| O agendamento nasce "solicitado" e a oficina é notificada | `services/agendamento.service.ts` | `agendar` |
| O cliente só cancela agendamento solicitado ou confirmado; a oficina é notificada | `services/agendamento.service.ts` | `cancelarPeloCliente` |
| Transições permitidas do fluxo (confirmar, recusar, iniciar, concluir, cancelar) | `utils/atendimento.ts` | `TRANSICOES_ATENDIMENTO`, `obterTransicaoAtendimento` |
| Aplicação da transição e notificação do cliente a cada ação | `services/agendamento.service.ts` | `executarAcaoAtendimento` |
| Ao iniciar: número da OS sequencial por oficina, serviço agendado como relato inicial e como mão de obra | `services/agendamento.service.ts` | `executarAcaoAtendimento` (ramo `iniciar`) |
| Registro do atendimento (textos, fotos, itens) só com o atendimento em andamento | `services/agendamento.service.ts` | `buscarAtendimentoEditavel` |
| Limite de 20 fotos e 60 itens por atendimento | `services/agendamento.service.ts` | `validarNovaFoto`, `adicionarItem` |
| Validação de itens (tipo, descrição, quantidade, unidade, valor) e dos textos (até 2.000 caracteres) | `utils/atendimento.ts` | `validarItemAtendimento`, `validarRegistroAtendimento` |
| Totais da OS: peças/produtos, mão de obra e geral; peça retirada não entra no valor | `utils/atendimento.ts` | `calcularTotaisAtendimento`, `valorTotalItem` |
| A OS só é liberada após a conclusão, com o CPF do cliente mascarado | `services/agendamento.service.ts` | `buscarOrdemDeServico` (+ `utils/documentos.ts → mascararCpf`) |
| Quadro: agendamentos ativos por coluna de status e os 20 últimos concluídos | `services/agendamento.service.ts` | `montarQuadro` |
| Agenda semanal (segunda a domingo, semana atual no fuso de Brasília), sem cancelados e recusados | `services/agendamento.service.ts` | `listarAgendaDaSemana` (+ `utils/datas.ts → segundaFeiraDaSemana`) |
| O cliente só vê o comprovante dos próprios agendamentos | `services/agendamento.service.ts` | `buscarComprovante` |
| Histórico mostra só atendimentos concluídos | `services/agendamento.service.ts` | `listarHistoricoDoCliente`, `listarHistoricoDaOficina` |

### Cliente

| Regra de negócio | Arquivo | Função |
|------------------|---------|--------|
| Busca sem diferenciar acentos por nome da oficina ou do serviço, categoria e cidade; ordena por distância quando há localização, senão por nota | `services/cliente.service.ts` | `buscarOficinas` |
| Página inicial: até 6 oficinas, as mais próximas ou as mais bem avaliadas | `services/cliente.service.ts` | `carregarHome` |
| Veículo: placa no padrão antigo ou Mercosul, ano de 1980 a 2030, tipo carro ou moto | `services/cliente.service.ts` | `validarDadosVeiculo` |
| Placa única no sistema, ignorando hífen e espaços | `services/cliente.service.ts` | `placaJaCadastrada` (+ UNIQUE `veiculos.placa`) |
| Veículo com agendamento não cancelado não pode ser excluído | `services/cliente.service.ts` | `removerVeiculo` |
| Avaliação de 1 a 5 estrelas, só de atendimento concluído do próprio cliente, uma por agendamento | `services/cliente.service.ts` | `avaliarAtendimento` (+ UNIQUE `avaliacoes.agendamento_id`) |
| Nota média e total consideram só as avaliações visíveis | `services/cliente.service.ts` | `recalcularNotaOficina` |
| Só é possível favoritar oficina visível, sem duplicar | `services/cliente.service.ts` | `favoritarOficina` |

### Oficina

| Regra de negócio | Arquivo | Função |
|------------------|---------|--------|
| A área da oficina só é liberada após a aprovação do administrador | `services/oficina.service.ts` | `exigirOficinaAprovada` |
| Serviço próprio: nome até 100, categoria até 80, modalidade de preço, preço (exceto orçamento), duração de 1 a 1.440 min | `services/oficina.service.ts` | `validarServicoOficina` |
| Cada oficina tem o próprio registro do serviço no catálogo | `services/oficina.service.ts` | `criarServico`, `atualizarServico` |
| A grade semanal é substituída inteira; dias inativos não são gravados | `services/oficina.service.ts` | `salvarDisponibilidade` |
| Bloqueio exige início e fim com data e hora válidas e fim depois do início | `services/oficina.service.ts` | `criarBloqueio` (+ `lerDataHora`) |
| Métricas: totais por status, receita dos concluídos, mês atual e agendamentos de hoje no fuso de Brasília | `services/oficina.service.ts` | `calcularMetricas`, `gerarCsvMetricas` (+ `utils/datas.ts → hoje`, `mesAtual`) |
| CSV com proteção contra fórmulas de planilha | `utils/csv.ts` | `gerarCsv` |

### Administrador

| Regra de negócio | Arquivo | Função |
|------------------|---------|--------|
| Aprovar registra quem aprovou e quando e ativa a conta; só vale para oficina existente | `services/admin.service.ts` | `aprovarOficina` |
| Rejeitar grava o motivo; só vale para oficina existente | `services/admin.service.ts` | `rejeitarOficina` |
| Status de conta: ativo, inativo ou bloqueado; o admin não altera a própria conta nem a de outro admin | `services/admin.service.ts` | `alterarStatusUsuario` |
| A listagem de usuários nunca mostra administradores | `services/admin.service.ts` | `listarUsuarios` |
| Ocultar ou restaurar uma avaliação recalcula a nota da oficina | `services/admin.service.ts` | `ocultarAvaliacao`, `restaurarAvaliacao` |
| Painel: totais, taxa de conclusão, agendamentos por mês, melhores oficinas | `services/admin.service.ts` | `carregarDashboard`, `gerarCsvMetricas` |
| Ranking de oficinas por nota e por volume | `services/admin.service.ts` | `carregarRanking` |

### Autenticação e conta

| Regra de negócio | Arquivo | Função |
|------------------|---------|--------|
| Conta bloqueada não faz login e perde o acesso na próxima requisição | `services/auth.service.ts` / `middleware/auth.ts` | `login` / `autenticar` |
| Cada perfil acessa só as próprias rotas | `middleware/auth.ts` | `exigirTipo` |
| Senha forte: mínimo de 8 caracteres, 1 maiúscula, 1 número e 1 caractere especial | `services/auth.service.ts` | `senhaForte` |
| Cliente se cadastra com CPF válido; oficina com CNPJ válido (inclusive alfanumérico) e nome fantasia | `services/auth.service.ts` | `cadastrar` (+ `utils/documentos.ts`) |
| Oficina nasce "pendente de aprovação" e os administradores são notificados | `services/auth.service.ts` | `cadastrar` |
| E-mail, CPF e CNPJ únicos | `services/auth.service.ts` / `middleware/tratarErros.ts` | `cadastrar` / `MENSAGENS_DE_DUPLICIDADE` |
| Para trocar a senha é preciso informar a atual | `services/auth.service.ts` | `atualizarPerfil` |
| Recuperação de senha: token de 30 minutos, sem revelar se o e-mail existe | `services/auth.service.ts` | `solicitarRedefinicaoSenha`, `redefinirSenha` |

### Erros

| Regra | Arquivo | Função |
|-------|---------|--------|
| Registro duplicado responde 409 com mensagem clara | `middleware/tratarErros.ts` | `tratarErros`, `MENSAGENS_DE_DUPLICIDADE` |
| Erro inesperado nunca expõe detalhes do banco ao usuário | `middleware/tratarErros.ts` | `tratarErros` |

---

## 4. Bugs corrigidos

Tabela para as Tabelas 29 e 31 do TCC. Cada correção tem um commit próprio.

| # | Problema (antes) | Correção (depois) | Onde | Commit |
|---|------------------|-------------------|------|--------|
| 1 | `POST /cliente/agendar` aceitava horário fora do expediente, em data bloqueada, no passado ou em cima de outro agendamento | O horário precisa estar na lista de `gerarHorariosDisponiveis` para a duração total dos serviços: ocupado → 409; demais casos → 422 | `agendamento.service.ts → agendar` | `3354f5b` |
| 2 | `POST /cliente/agendar` aceitava veículo de outro cliente | Confere `veiculos.cliente_id` com o cliente logado → 404 "Veículo não encontrado." | `agendamento.service.ts → agendar` | `a06c2aa` |
| 3 | Horário ocupado, avaliação repetida e CPF/CNPJ duplicados respondiam 500 com o SQL na mensagem (`err.code` nunca casava com o `node:sqlite`) | O `tratarErros` identifica a restrição pela mensagem do SQLite e responde 409 com texto claro | `middleware/tratarErros.ts` | `0925d97`, `1fcc0ff` |
| 4 | O horário de um agendamento cancelado ou recusado aparecia livre, mas nunca mais podia ser reservado (UNIQUE valia para todos os status) | Migração `horario_unico_so_ativos`: troca a UNIQUE da tabela por índice único parcial `WHERE status NOT IN ('cancelado','recusado')`, preservando os dados | `config/database.ts` | `6df18ed` |
| 5 | "Hoje", mês atual e semana da agenda calculados em UTC: depois das 21h o painel mostrava o dia seguinte | `utils/datas.ts` com o fuso America/Sao_Paulo, usado na agenda e nas métricas | `utils/datas.ts`, `agendamento.service.ts`, `oficina.service.ts` | `740fd4a` |
| 6 | Bloqueio sem validação: sem datas dava 500; formatos inválidos ou fim antes do início eram aceitos | Exige data e hora válidas (`AAAA-MM-DDTHH:MM`) e fim depois do início → 422 | `oficina.service.ts → criarBloqueio` | `26a6763` |
| 7 | O admin podia bloquear a própria conta ou a de outro admin; usuário inexistente respondia sucesso | 403 para a própria conta e para contas admin; 404 para usuário inexistente | `admin.service.ts → alterarStatusUsuario` | `9e5b03c` |
| 8 | Aprovar ou rejeitar oficina inexistente respondia sucesso; aprovar o id de um cliente reativava a conta dele, mesmo bloqueada | 404 "Oficina não encontrada" antes de mexer na conta | `admin.service.ts → aprovarOficina`, `rejeitarOficina` | `3f90570` |
| 9 | Qualquer erro inesperado devolvia a mensagem interna (SQL, tabelas, colunas) ao usuário | 500 com "Erro interno do servidor" e o detalhe só no log; operações conhecidas mantêm a mensagem amigável (ex.: "Não foi possível remover o veículo.") | `middleware/tratarErros.ts`, `errors/AppError.ts` | `0925d97` e etapas seguintes |
| 10 | JSON malformado ou corpo grande respondia uma página HTML do Express | Responde em JSON com o mesmo status (400/413) | `middleware/tratarErros.ts` | `0925d97` |
| 11 | A mensagem "Erro de conta. Faça logout e entre novamente." (veículo sem cadastro de cliente) nunca aparecia, pelo mesmo motivo do item 3 | O service reconhece a falha de chave estrangeira e responde 400 com a mensagem | `cliente.service.ts → cadastrarVeiculo` | `bb5b1f8` |

---

## 5. Testes

Ferramentas: **Vitest** (testes) e **Supertest** (requisições HTTP ao app sem abrir porta).
Cada arquivo de teste cria um banco SQLite temporário com o seed padrão ou um esquema
antigo, e nunca usa o banco local. Comando: `npm test`, dentro de `backend/`.

**Resultado: 86 testes em 10 arquivos, todos passando** (27 antes da refatoração, 59 novos).
A suíte também passa com o processo em UTC (`TZ=UTC`), como no servidor do Render.

### Visão geral por arquivo

| Arquivo | Tipo | Testes | Situação |
|---------|------|--------|----------|
| `src/utils/csv.test.ts` | Unitário (utilitário) | 2 | já existia |
| `src/utils/documentos.test.ts` | Unitário (utilitário) | 7 | já existia |
| `src/utils/atendimento.test.ts` | Unitário (utilitário) | 9 | já existia |
| `tests/fluxo-atendimento.test.ts` | Integração (API + migração) | 9 | já existia |
| `src/utils/datas.test.ts` | Unitário (utilitário) | 6 | **novo** |
| `tests/agendamento.service.test.ts` | Service com banco temporário | 11 | **novo** |
| `tests/oficina.service.test.ts` | Service com banco temporário | 10 | **novo** |
| `tests/admin.service.test.ts` | Service com banco temporário | 8 | **novo** |
| `tests/migracao-horario-ativo.test.ts` | Migração do banco | 3 | **novo** |
| `tests/erros-unicidade.test.ts` | `tratarErros` isolado + integração (API) | 21 | **novo** |

### Casos de teste criados

| ID | Arquivo | Caso de teste | Resultado esperado |
|----|---------|---------------|--------------------|
| T01 | agendamento.service | Agendar em horário livre | Agendamento "solicitado" gravado, oficina notificada, horário sai da lista de livres |
| T02 | agendamento.service | Agendar com dados incompletos / oficina inexistente | `AppError` 400 / 404 |
| T03 | agendamento.service | Agendar com veículo de outro cliente | `AppError` 404 "Veículo não encontrado."; nada gravado |
| T04 | agendamento.service | Agendar fora da disponibilidade (07:00, 18:00, 10:30) e serviço de 90 min às 17:00 | `AppError` 422 |
| T05 | agendamento.service | Agendar em data bloqueada e em data passada | `AppError` 422 |
| T06 | agendamento.service | Agendar em horário já ocupado e com sobreposição parcial | `AppError` 409 |
| T07 | agendamento.service | Cliente cancela agendamento solicitado, confirmado, em andamento e concluído | Os dois primeiros são cancelados; os outros dois → `AppError` 400 |
| T08 | agendamento.service | Cliente tenta cancelar agendamento de outro cliente | `AppError` 400 |
| T09 | agendamento.service | Cancelar e reagendar o mesmo horário | Segundo agendamento gravado; o cancelado continua no histórico |
| T10 | agendamento.service | Reagendar horário de agendamento recusado | Agendamento gravado |
| T11 | agendamento.service | Inserir dois agendamentos ativos no mesmo horário direto no banco | Banco recusa (índice único parcial) |
| T12 | migracao-horario-ativo | Banco no esquema de produção passa pela migração | UNIQUE da tabela removida; índice parcial e índice da OS presentes |
| T13 | migracao-horario-ativo | Dados após a migração | Todos os campos, avaliações, itens e sequência de ids preservados; chaves estrangeiras válidas |
| T14 | migracao-horario-ativo | Inserções após a migração | Horário cancelado liberado; dois ativos no mesmo horário barrados |
| T15 | oficina.service | Bloqueio com início e fim válidos (com "T" ou espaço, com ou sem segundos) | Bloqueios gravados |
| T16 | oficina.service | Bloqueio sem datas, vazio, só data, formato brasileiro, mês/dia/hora inexistentes, não texto (8 casos) | `AppError` 422; nada gravado |
| T17 | oficina.service | Bloqueio com fim antes do início ou igual a ele | `AppError` 422 "O fim do bloqueio deve ser depois do início." |
| T18 | admin.service | Aprovar oficina pendente | Oficina aprovada, admin registrado, conta ativada |
| T19 | admin.service | Aprovar / rejeitar oficina inexistente | `AppError` 404 |
| T20 | admin.service | Aprovar o id de um cliente bloqueado | 404; o cliente continua bloqueado |
| T21 | admin.service | Rejeitar oficina com motivo | Status "rejeitada" e motivo gravado |
| T22 | admin.service | Ocultar e restaurar avaliação | Nota média e total recalculados nos dois sentidos |
| T23 | admin.service | Status inválido / usuário inexistente | `AppError` 400 / 404 |
| T24 | admin.service | Bloquear e reativar cliente | Status alterado |
| T25 | admin.service | Admin altera o status da própria conta ou de outro admin | `AppError` 403; nenhum status alterado |
| T26 | datas | "Hoje" às 22h30 de Brasília (já dia seguinte em UTC) | Data de Brasília |
| T27 | datas | Mês atual na virada de mês e de ano | Só muda à meia-noite de Brasília |
| T28 | datas | Segunda-feira da semana: domingo à noite, segunda, quarta, semana que começa no mês anterior | Segunda-feira correta |
| T29 | datas | Somar dias atravessando mês, ano e 29 de fevereiro | Datas corretas |
| T30 | erros-unicidade | UNIQUE em horário, avaliação, CPF, CNPJ, e-mail, placa e restrição não mapeada (7 casos) | 409 com a mensagem da restrição; resposta sem "UNIQUE"/"constraint" |
| T31 | erros-unicidade | `AppError` com campos extras | Status, mensagem e extras no JSON |
| T32 | erros-unicidade | Falha inesperada em operação conhecida | 500 com a mensagem amigável; erro real registrado no log |
| T33 | erros-unicidade | Erro inesperado com texto de SQL | 500 "Erro interno do servidor", sem o texto do banco |
| T34 | erros-unicidade | JSON malformado | 400 `{ "error": "Requisição inválida." }` |
| T35 | erros-unicidade (API) | Avaliação repetida | 409 "Você já avaliou este agendamento.", sem SQL |
| T36 | erros-unicidade (API) | Placa já cadastrada | 400 "Placa já cadastrada no sistema." (verificação prévia mantida) |
| T37 | erros-unicidade (API) | Excluir veículo com agendamento ativo | 409 com a mensagem amigável |
| T38 | erros-unicidade (API) | Agendar fora da agenda da oficina | 422 "Horário indisponível..." |
| T39 | erros-unicidade (API) | Oficina pendente acessa a área da oficina | 403 com `status_aprovacao` e `motivo_rejeicao` |
| T40 | erros-unicidade (API) | Exportar métricas da oficina em CSV | `text/csv`, nome do arquivo e BOM no início |
| T41 | erros-unicidade (API) | Login com senha certa e errada | 200 com token e dados / 401 |
| T42 | erros-unicidade (API) | Cadastro inválido | 400 com a lista `errors` |
| T43 | erros-unicidade (API) | Cadastro com CPF já usado | Primeiro 201; segundo 409 "CPF já cadastrado.", sem SQL |
| T44 | erros-unicidade (API) | Cadastro com e-mail já usado | 400 com `errors: ['E-mail já cadastrado.']` |

Os 9 testes de `fluxo-atendimento.test.ts`, que já existiam, continuaram passando sem
alteração. Eles cobrem de ponta a ponta o lado da oficina que foi movido para o
`agendamento.service`: quadro, ações, registro, fotos, itens e OS.

---

## 6. Mudanças visíveis para quem usa a API

O contrato de sucesso não mudou: mesmas URLs, métodos, códigos e campos. O front-end não
foi alterado. Mudaram as respostas de erro:

- **Novos códigos:**
  - 422: horário fora da agenda, data de bloqueio inválida;
  - 409: horário ocupado, registro duplicado;
  - 403: alteração de conta admin;
  - 404: aprovar ou rejeitar oficina inexistente, alterar status de usuário inexistente.
- **CPF ou CNPJ duplicado no cadastro** responde `409 { error }` em vez de cair no 500. O
  front já exibe `error` quando não há a lista `errors`.
- **Erros inesperados** mostram "Erro interno do servidor" em vez do texto do banco.
  Operações com mensagem própria continuam com ela ("Erro ao cadastrar veículo.", "Erro ao
  atualizar veículo.", "Não foi possível remover o veículo.", "Erro ao cadastrar."), agora
  sem o detalhe técnico no final.
- **JSON malformado** responde `400` em JSON em vez de uma página HTML.
- **Banco:** a migração `horario_unico_so_ativos` roda sozinha na primeira inicialização.
  Ela foi testada numa cópia do banco de desenvolvimento: contagens, status, números de OS e
  sequência ficaram idênticos.

---

## 7. Pendências (encontradas e não corrigidas)

| # | Pendência | Impacto | Sugestão |
|---|-----------|---------|----------|
| 1 | **Só o primeiro serviço do agendamento é gravado.** Com vários serviços, `servico_id` recebe só o primeiro; duração e valor somam todos. | Histórico, OS e comprovante mostram um serviço só. | Tabela `agendamento_servicos` (N:N). Exige mudar o banco e as telas. |
| 2 | **Tokens de redefinição de senha em memória.** | Somem quando o servidor reinicia; não funcionam com mais de uma instância. | Guardar em tabela com expiração. |
| 3 | **Link de redefinição fixo em `http://localhost:3000`.** | Em produção o link do e-mail não funciona. | Variável de ambiente com a URL pública (ex.: `APP_URL`). |
| 4 | **O front pede horários com `duracao=60` fixo** (`pages-cliente.js`). | Com serviços acima de 60 min, o front pode mostrar um horário que a API recusa com 422. | Front enviar a soma das durações dos serviços escolhidos. |
| 5 | **A grade de horários usa o fuso do servidor** (`gerarHorariosDisponiveis` monta "08:00" e compara com "agora" no horário local do processo). | No Render (UTC), os horários de hoje somem 3 horas antes; dias futuros não são afetados. | Montar a grade com `utils/datas.ts` no fuso de Brasília. |
| 6 | **Datas gravadas pelo banco** (`datetime('now','localtime')`) e `aprovado_em` (`toISOString`) ficam em UTC no Render. | Horários de criação, início e conclusão aparecem 3 horas adiantados em produção. | Gravar no fuso de Brasília ou converter na exibição. |
| 7 | **`PUT /oficina/perfil` e `PUT /oficina/disponibilidade` sem validação.** | Campo obrigatório ausente ou `dias` que não é lista → 500 genérico. | Validar e responder 400/422. |
| 8 | **`GET /oficina/agenda?inicio=` aceita qualquer texto.** | Data inválida → 500 genérico. | Validar o formato `AAAA-MM-DD`. |
| 9 | **Avaliação aceita estrelas fracionárias ou em texto** ("3.5", "4"). | Nota gravada fora do padrão inteiro. | Exigir inteiro de 1 a 5. |
| 10 | **A busca interpola latitude e longitude no SQL.** Os valores vêm de `parseFloat`, então não há injeção, mas `Infinity` quebra a consulta. | 500 genérico com coordenadas absurdas. | Passar como parâmetros (`?`). |
| 11 | **Listar e marcar notificações como lidas está repetido** nos services de cliente, oficina e admin (mantido de propósito para mover sem reescrever). | Manutenção em três lugares. | Um `notificacao.service.ts` compartilhado. |
| 12 | **Foto de perfil:** se a gravação no banco falhar, o arquivo novo fica na pasta (já era assim). | Arquivo órfão em `uploads/`. | Apagar o arquivo em caso de erro, como já é feito nas fotos do atendimento. |

---

## 8. Commits do branch

| Commit | Mensagem |
|--------|----------|
| `0925d97` | refactor(camadas): cria AppError e middleware tratarErros |
| `a2e333c` | refactor(camadas): move agendamento para agendamento.service |
| `3354f5b` | fix(agendamento): validar horário com a disponibilidade e os bloqueios |
| `a06c2aa` | fix(agendamento): recusar veículo de outro cliente ao agendar |
| `1fcc0ff` | fix(erros): responder 409 com mensagem clara em registros duplicados |
| `6df18ed` | fix(agendamento): liberar horário de agendamento cancelado/recusado |
| `bb5b1f8` | refactor(camadas): move cliente para cliente.service |
| `6953db7` | refactor(camadas): restaura escapes Unicode na busca do cliente |
| `a66abda` | refactor(camadas): move oficina para oficina.service |
| `26a6763` | fix(oficina): validar datas do bloqueio |
| `740fd4a` | fix(datas): usar o fuso America/Sao_Paulo para hoje, mês e semana |
| `c4842ff` | refactor(camadas): move admin para admin.service |
| `9e5b03c` | fix(admin): impedir alteração de status de contas de administrador |
| `3f90570` | fix(admin): responder 404 ao aprovar ou rejeitar oficina inexistente |
| `e1c293b` | refactor(camadas): move auth para auth.service |
