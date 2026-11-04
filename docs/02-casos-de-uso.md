# Diagrama de Casos de Uso — TechMotors

## Atores

| Ator | Descrição |
|------|-----------|
| **Cliente** | Pessoa física que busca e agenda serviços automotivos |
| **Oficina** | Pessoa jurídica que oferece serviços mecânicos |
| **Administrador** | Gerencia a plataforma, aprova oficinas |
| **Sistema (Bot)** | Assistente virtual automatizado |

## Casos de Uso por Ator

```
┌─────────────────────────────────────────────────────────────────────────┐
│                         SISTEMA TECHMOTORS                                │
│                                                                           │
│  ┌─────────────────────────────────────────────────────────────────┐     │
│  │                        CLIENTE                                   │     │
│  │                                                                  │     │
│  │  • UC01 - Cadastrar-se como cliente                             │     │
│  │  • UC02 - Fazer login / logout                                  │     │
│  │  • UC03 - Recuperar senha por e-mail                            │     │
│  │  • UC04 - Editar perfil e foto                                  │     │
│  │  • UC05 - Cadastrar/remover veículos                            │     │
│  │  • UC06 - Buscar oficinas (por serviço, categoria, localização) │     │
│  │  • UC07 - Visualizar detalhes da oficina                        │     │
│  │  • UC08 - Agendar serviço (wizard 4 etapas)                    │     │
│  │  • UC09 - Cancelar agendamento                                  │     │
│  │  • UC10 - Visualizar agendamentos                               │     │
│  │  • UC11 - Avaliar oficina (1-5 estrelas + comentário)           │     │
│  │  • UC12 - Favoritar/desfavoritar oficinas                       │     │
│  │  • UC13 - Consultar histórico de serviços                      │     │
│  │  • UC14 - Gerar comprovante/recibo                              │     │
│  │  • UC15 - Receber notificações                                  │     │
│  │  • UC18 - Utilizar tema claro                                  │     │
│  │  • UC19 - Ver localização da oficina no mapa                    │     │
│  │  • UC20 - Ver todas as avaliações de uma oficina                │     │
│  └─────────────────────────────────────────────────────────────────┘     │
│                                                                           │
│  ┌─────────────────────────────────────────────────────────────────┐     │
│  │                        OFICINA                                   │     │
│  │                                                                  │     │
│  │  • UC21 - Cadastrar-se como oficina                             │     │
│  │  • UC22 - Fazer login / logout                                  │     │
│  │  • UC23 - Editar perfil, endereço e coordenadas                 │     │
│  │  • UC24 - Gerenciar serviços oferecidos (preço, duração)        │     │
│  │  • UC25 - Configurar disponibilidade semanal                    │     │
│  │  • UC26 - Criar/remover bloqueios de agenda                     │     │
│  │  • UC27 - Visualizar agenda semanal                             │     │
│  │  • UC28 - Ver detalhes de agendamento na agenda                 │     │
│  │  • UC29 - Confirmar/recusar solicitações                        │     │
│  │  • UC30 - Iniciar e concluir atendimento (quadro kanban)        │     │
│  │  • UC31 - Cancelar agendamento confirmado ou em andamento       │     │
│  │  • UC32 - Visualizar painel de métricas                         │     │
│  │  • UC33 - Consultar histórico de atendimentos                   │     │
│  │  • UC35 - Receber notificações                                  │     │
│  │  • UC40 - Registrar atendimento (fotos, relato, peças, produtos │     │
│  │           e mão de obra)                                        │     │
│  │  • UC41 - Emitir ordem de serviço (OS) para impressão           │     │
│  └─────────────────────────────────────────────────────────────────┘     │
│                                                                           │
│  ┌─────────────────────────────────────────────────────────────────┐     │
│  │                      ADMINISTRADOR                               │     │
│  │                                                                  │     │
│  │  • UC36 - Visualizar dashboard geral                            │     │
│  │  • UC37 - Aprovar/rejeitar cadastro de oficinas                 │     │
│  │  • UC38 - Gerenciar usuários (bloquear, ativar)                 │     │
│  │  • UC39 - Visualizar detalhes de oficinas                       │     │
│  └─────────────────────────────────────────────────────────────────┘     │
│                                                                           │
└─────────────────────────────────────────────────────────────────────────┘
```

## Detalhamento dos Principais Casos de Uso

### UC08 — Agendar Serviço

| Campo | Descrição |
|-------|-----------|
| **Ator** | Cliente |
| **Pré-condição** | Estar logado, ter ao menos 1 veículo cadastrado |
| **Fluxo Principal** | 1. Cliente acessa oficina → clica "Agendar" |
| | 2. Seleciona um ou mais serviços |
| | 3. Escolhe data e horário disponível |
| | 4. Seleciona o veículo |
| | 5. Confirma a solicitação |
| **Pós-condição** | Agendamento criado com status "solicitado"; oficina notificada |
| **Fluxo Alternativo** | Sem horários → mostra mensagem; Sem veículos → redireciona pra cadastro |

### UC29 — Confirmar/Recusar Solicitação

| Campo | Descrição |
|-------|-----------|
| **Ator** | Oficina |
| **Pré-condição** | Existir agendamento com status "solicitado" |
| **Fluxo Principal** | 1. Oficina acessa solicitações pendentes |
| | 2. Clica no agendamento → vê detalhes |
| | 3. Clica "Confirmar" ou "Recusar" (com motivo) |
| **Pós-condição** | Status atualizado; cliente recebe notificação |

### UC40 — Registrar Atendimento

| Campo | Descrição |
|-------|-----------|
| **Ator** | Oficina |
| **Pré-condição** | Agendamento confirmado e veículo na oficina |
| **Fluxo Principal** | 1. No quadro de Solicitações, a oficina clica em "Iniciar atendimento" |
| | 2. Sistema abre a OS (número sequencial da oficina), avisa o cliente e abre o registro |
| | 3. Oficina fotografa o veículo e ajusta o defeito reclamado |
| | 4. Lança peças instaladas/retiradas, produtos utilizados e mão de obra, e descreve os serviços |
| | 5. Clica em "Concluir serviço" |
| **Pós-condição** | Status "concluido"; registro travado para edição; OS liberada; cliente notificado |
| **Fluxo Alternativo** | Atendimento cancelado → status "cancelado" com motivo; cliente notificado |
| **Regra** | O cliente acompanha apenas o status; fotos, relato e itens são internos da oficina |

### UC41 — Emitir Ordem de Serviço

| Campo | Descrição |
|-------|-----------|
| **Ator** | Oficina |
| **Pré-condição** | Atendimento concluído pelo fluxo do quadro |
| **Fluxo Principal** | 1. Oficina clica em "Imprimir OS" no card ou no registro do atendimento |
| | 2. Sistema monta a OS: dados da oficina, cliente (CPF mascarado), veículo, defeito reclamado, defeito constatado, peças/mão de obra e totais |
| | 3. Oficina imprime as duas vias (cliente e oficina) com campos de assinatura |
| **Pós-condição** | Documento descritivo entregue às duas partes (sem valor fiscal) |
