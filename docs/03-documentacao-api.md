# Documentação da API REST — TechMotors

**Base URL:** `http://localhost:3000/api`  
**Autenticação:** Bearer Token (JWT) no header `Authorization`

---

## Autenticação (`/api/auth`)

| Método | Rota | Descrição | Auth |
|--------|------|-----------|------|
| POST | `/auth/login` | Login (retorna token + user) | ❌ |
| POST | `/auth/cadastro` | Cadastro de cliente ou oficina | ❌ |
| GET | `/auth/me` | Dados do usuário logado | ✅ |
| GET | `/auth/perfil` | Dados completos do perfil | ✅ |
| PUT | `/auth/perfil` | Atualizar perfil (nome, tel, senha, endereço) | ✅ |
| POST | `/auth/foto` | Upload de foto de perfil (multipart) | ✅ |
| DELETE | `/auth/foto` | Remover foto de perfil | ✅ |
| POST | `/auth/esqueci-senha` | Solicitar link de recuperação | ❌ |
| POST | `/auth/redefinir-senha` | Redefinir senha com token | ❌ |
| GET | `/auth/verificar-token-reset/:token` | Verificar validade do token | ❌ |

---

## Cliente (`/api/cliente`) — Requer auth tipo "cliente"

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/cliente/home` | Dashboard do cliente (categorias + oficinas próximas) |
| GET | `/cliente/busca?q=&categoria=&cidade=&lat=&lng=` | Buscar oficinas com filtros |
| GET | `/cliente/oficina/:id` | Detalhes de uma oficina |
| GET | `/cliente/oficina/:id/avaliacoes` | Todas as avaliações de uma oficina |
| GET | `/cliente/horarios?oficina_id=&data=&duracao=` | Horários disponíveis |
| POST | `/cliente/agendar` | Criar agendamento |
| GET | `/cliente/agendamentos` | Listar agendamentos do cliente |
| POST | `/cliente/cancelar/:id` | Cancelar agendamento |
| GET | `/cliente/veiculos` | Listar veículos |
| POST | `/cliente/veiculos` | Cadastrar veículo |
| DELETE | `/cliente/veiculos/:id` | Remover veículo |
| POST | `/cliente/avaliar` | Avaliar oficina após serviço |
| GET | `/cliente/favoritos` | Listar oficinas favoritas |
| POST | `/cliente/favoritos/:oficina_id` | Favoritar oficina |
| DELETE | `/cliente/favoritos/:oficina_id` | Remover dos favoritos |
| GET | `/cliente/favorito/:oficina_id` | Verificar se está favoritada |
| GET | `/cliente/historico?veiculo_id=` | Histórico de serviços concluídos |
| GET | `/cliente/notificacoes` | Listar notificações |
| POST | `/cliente/notificacoes/ler` | Marcar todas como lidas |
| POST | `/cliente/notificacoes/ler/:id` | Marcar uma como lida |
| GET | `/cliente/comprovante/:id` | Dados do comprovante/recibo |

---

## Oficina (`/api/oficina`) — Requer auth tipo "oficina"

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/oficina/status` | Status de aprovação |
| GET | `/oficina/agenda?inicio=` | Agenda semanal |
| GET | `/oficina/quadro` | Quadro de solicitações: agendamentos agrupados em demanda, confirmados, em andamento e concluídos |
| GET | `/oficina/solicitacoes?status=` | Listar agendamentos por status (usado para recusadas/canceladas) |
| POST | `/oficina/solicitacoes/:id/acao` | Ações do fluxo: `confirmar`, `recusar`, `iniciar`, `concluir`, `cancelar` |
| GET | `/oficina/agendamento/:id` | Detalhes do agendamento + registro do atendimento (fotos, itens e totais) |
| PUT | `/oficina/agendamento/:id/registro` | Salvar defeito reclamado e descrição dos serviços |
| POST | `/oficina/agendamento/:id/fotos` | Enviar foto do veículo (multipart, campo `foto`) |
| DELETE | `/oficina/agendamento/:id/fotos/:fotoId` | Remover foto |
| POST | `/oficina/agendamento/:id/itens` | Lançar peça instalada/retirada, produto ou mão de obra |
| PUT | `/oficina/agendamento/:id/itens/:itemId` | Editar item |
| DELETE | `/oficina/agendamento/:id/itens/:itemId` | Remover item |
| GET | `/oficina/agendamento/:id/os` | Dados da ordem de serviço (somente atendimentos concluídos) |
| GET | `/oficina/disponibilidade` | Listar regras de disponibilidade |
| POST | `/oficina/disponibilidade` | Salvar disponibilidade |
| GET | `/oficina/bloqueios` | Listar bloqueios |
| POST | `/oficina/bloqueios` | Criar bloqueio |
| DELETE | `/oficina/bloqueios/:id` | Remover bloqueio |
| GET | `/oficina/servicos` | Listar serviços oferecidos |
| POST | `/oficina/servicos` | Adicionar serviço |
| PUT | `/oficina/servicos/:id` | Atualizar serviço |
| DELETE | `/oficina/servicos/:id` | Remover serviço |
| GET | `/oficina/perfil` | Dados do perfil da oficina |
| PUT | `/oficina/perfil` | Atualizar perfil |
| GET | `/oficina/metricas` | Dashboard + métricas |
| GET | `/oficina/metricas/exportar` | Exportar métricas e histórico da oficina em CSV |
| GET | `/oficina/historico` | Histórico de atendimentos |
| GET | `/oficina/notificacoes` | Notificações da oficina |
| POST | `/oficina/notificacoes/ler` | Marcar como lidas |

Enquanto a oficina estiver pendente ou rejeitada, somente `GET /oficina/status` fica disponível. As demais rotas exigem aprovação administrativa.

### Fluxo de atendimento

Cada ação só é aceita a partir de determinadas etapas; fora delas a API responde `409`:

| Ação | De | Para | Efeito |
|------|----|------|--------|
| `confirmar` | solicitado | confirmado | Cliente notificado |
| `recusar` | solicitado | recusado | Grava o motivo; cliente notificado |
| `iniciar` | confirmado | em_andamento | Gera o número da OS, preenche o defeito reclamado e a mão de obra com o serviço agendado; cliente notificado |
| `concluir` | em_andamento | concluido | Trava o registro e libera a OS; cliente notificado |
| `cancelar` | confirmado, em_andamento | cancelado | Grava o motivo; cliente notificado |

O registro (`/registro`, `/fotos`, `/itens`) só pode ser alterado com o agendamento `em_andamento`. Tipos de item: `peca_instalada`, `peca_retirada`, `produto`, `mao_de_obra`; unidades: `un`, `L`, `ml`, `kg`, `g`, `m`, `par`, `jogo`, `kit`, `h`. Peça retirada não tem valor e não entra nos totais. Na OS, o CPF do cliente vem mascarado (ex.: `***.982.247-**`).

Exemplo de item:

```http
POST /api/oficina/agendamento/12/itens
Content-Type: application/json

{ "tipo": "produto", "codigo": "5W30", "descricao": "Óleo do motor 5W30", "quantidade": 3, "unidade": "L", "valor_unitario": 58.5 }
```

---

## Admin (`/api/admin`) — Requer auth tipo "admin"

| Método | Rota | Descrição |
|--------|------|-----------|
| GET | `/admin/dashboard` | Estatísticas gerais |
| GET | `/admin/metricas/exportar` | Exportar indicadores, oficinas e agendamentos em CSV |
| GET | `/admin/pendentes` | Oficinas aguardando aprovação |
| POST | `/admin/aprovar/:id` | Aprovar oficina |
| POST | `/admin/rejeitar/:id` | Rejeitar oficina (com motivo) |
| GET | `/admin/oficina/:id` | Detalhes de uma oficina |
| GET | `/admin/usuarios?tipo=&status=` | Listar usuários |
| PUT | `/admin/usuarios/:id/status` | Alterar status do usuário |

---

## Códigos de Status HTTP

| Código | Significado |
|--------|-------------|
| 200 | Sucesso |
| 201 | Criado com sucesso |
| 400 | Dados inválidos / erro de validação |
| 401 | Não autenticado (token ausente/expirado) |
| 403 | Acesso negado (tipo de usuário sem permissão, oficina ainda não aprovada, alteração de status de conta de administrador) |
| 404 | Recurso não encontrado |
| 409 | Conflito (ex: horário já ocupado, registro duplicado — CPF, CNPJ, avaliação —, ação fora da etapa do atendimento) |
| 422 | Pedido recusado pela regra de negócio (ex: horário fora da agenda da oficina, em data bloqueada ou já passado; datas de bloqueio inválidas) |
| 500 | Erro interno do servidor (mensagem genérica; o detalhe do erro fica só no log do servidor) |

Todas as respostas de erro têm o formato `{ "error": "mensagem" }`. Exceções: o 400 do cadastro traz também
`errors` (lista de mensagens) e o 403 da oficina não aprovada traz `status_aprovacao` e `motivo_rejeicao`.

---

## Exemplo de Requisição

```http
POST /api/auth/login
Content-Type: application/json

{
  "email": "joao@email.com",
  "senha": "Senha@123"
}
```

**Resposta:**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": {
    "id": 2,
    "nome": "João Silva",
    "email": "joao@email.com",
    "tipo": "cliente",
    "status": "ativo"
  }
}
```
