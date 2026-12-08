# Contribuindo com o TechMotors

Guia para configurar o ambiente local e contribuir com o projeto.

## Pré-requisitos

- **Node.js** 22.5+ ([download](https://nodejs.org))
- **Git** ([download](https://git-scm.com))
- Editor com suporte a EditorConfig (VS Code, IntelliJ, etc.)

## Setup do ambiente local

### 1. Clonar o repositório

```bash
git clone https://github.com/Eduardosnt/techmotors.git
cd techmotors
```

Confirme a versão do Node antes de continuar:

```bash
node --version
npm --version
```

O Node deve ser `22.5.0` ou superior, pois o projeto usa `node:sqlite`.

### 2. Instalar dependências

```bash
cd backend
npm install
```

### 3. Configurar variáveis de ambiente

```bash
cp .env.example .env
```

No PowerShell do Windows, use:

```powershell
Copy-Item .env.example .env
```

Edite o `.env` e preencha **obrigatoriamente**:

| Variável | Descrição | Obrigatória |
|----------|-----------|:-----------:|
| `JWT_SECRET` | Chave secreta para tokens JWT. Use uma string longa e aleatória. | ✅ |
| `PORT` | Porta do servidor (padrão: 3000) | Não |
| `EMAIL_USER` | E-mail Gmail para recuperação de senha | Não* |
| `EMAIL_PASS` | Senha de app do Gmail | Não* |
| `CORS_ORIGIN` | Origens permitidas (`*` para dev) | Não |

> *Necessário apenas se quiser testar o fluxo de recuperação de senha.

⚠️ O servidor **não inicia** sem `JWT_SECRET`. Isso é intencional para evitar chaves hardcoded em produção.

### 4. Instalar git hooks (opcional)

```bash
cd ..
npx --prefix backend lefthook install
```

Execute esse comando na raiz do repositório (`techmotors`). Ele configura o
hook `pre-commit`, que roda lint, format check e typecheck automaticamente.

### 5. Iniciar o servidor

```bash
cd backend
npm run dev
```

O comando deve ser executado dentro de `backend`. O servidor sobe em
`http://localhost:3000` com hot-reload via ts-node.

### 6. Verificar que está funcionando

Abra `http://localhost:3000` no navegador. Faça login com:
- **Admin:** admin@techmotors.com / Senha@123
- **Cliente:** joao@email.com / Senha@123
- **Oficina:** jm@oficina.com / Senha@123

## Banco de dados

O SQLite é criado automaticamente em `backend/data/techmotors.db` na primeira execução, com schema e dados de teste (seed).

Para resetar o banco, basta deletar o arquivo `.db` e reiniciar o servidor:

```bash
rm backend/data/techmotors.db*
npm run dev
```

## Ferramentas de qualidade

### ESLint (lint)

```bash
npm run lint        # relatório de problemas
npm run lint:fix    # corrige automaticamente o que puder
```

### Prettier (formatação)

```bash
npm run format        # formata todos os arquivos
npm run format:check  # verifica sem alterar (usado no CI)
```

### TypeScript (typecheck)

```bash
npm run build   # compila e verifica tipos
```

## Fluxo de contribuição

1. Crie uma branch a partir de `main`:
   ```bash
   git checkout -b feat/minha-feature
   ```

2. Faça as alterações no código.

3. Ao commitar, o Lefthook roda automaticamente:
   - ESLint (erros bloqueiam o commit)
   - Prettier check (formatação inconsistente bloqueia)
   - tsc (erros de tipo bloqueiam)

4. Se o commit falhar, corrija com:
   ```bash
   npm run lint:fix
   npm run format
   ```

5. Envie a branch e abra um Pull Request.

## Estrutura de pastas

```
backend/
├── src/
│   ├── server.ts                  # Entrada da API: middlewares, rotas e tratarErros
│   ├── config/
│   │   └── database.ts            # Conexão SQLite (node:sqlite), schema, seed e migrações
│   ├── errors/
│   │   └── AppError.ts            # Erro de regra de negócio com status HTTP
│   ├── middleware/
│   │   ├── auth.ts                # JWT (gerarToken, autenticar) e exigirTipo
│   │   └── tratarErros.ts         # Tratador central de erros + capturarErros
│   ├── routes/                    # Só HTTP: recebem, chamam o service e respondem (sem SQL)
│   │   ├── auth.ts                # /api/auth
│   │   ├── cliente.ts             # /api/cliente
│   │   ├── oficina.ts             # /api/oficina (exige oficina aprovada, exceto /status)
│   │   └── admin.ts               # /api/admin
│   ├── services/                  # Regras de negócio e SQL
│   │   ├── auth.service.ts        # Login, cadastro, perfil, foto, recuperação de senha
│   │   ├── cliente.service.ts     # Busca, veículos, avaliações, favoritos
│   │   ├── oficina.service.ts     # Aprovação, serviços, disponibilidade, bloqueios
│   │   ├── agendamento.service.ts # Horários, agendamento, fluxo de atendimento e OS
│   │   └── admin.service.ts       # Painel, aprovações, usuários, ranking, moderação
│   └── utils/                     # Funções puras, sem banco, cada uma com seu .test.ts ao lado
│       ├── atendimento.ts         # TRANSICOES_ATENDIMENTO, itens e totais da OS
│       ├── datas.ts               # Fuso de Brasília e formato dd/mm/aaaa
│       ├── documentos.ts          # CPF e CNPJ
│       ├── enderecos.ts           # As 27 UFs
│       └── csv.ts                 # Geração de CSV
└── tests/                         # Testes de services e da API (Vitest + Supertest)
```

### Onde colocar cada coisa

- **Regra de negócio e SQL ficam em `services/`, nunca em `routes/`.** A rota só lê a requisição (`req.params`, `req.query`, `req.body`, `req.user`), chama uma função do service e responde.
- **Erro de regra lança `AppError`.** No service, use `throw new AppError(422, 'mensagem')` em vez de responder com `res.status(...)`: o service não conhece `req` nem `res`. A rota fica envolvida por `capturarErros`, que leva o erro até o `tratarErros`.
- **Funções puras, sem banco, vão para `utils/`**, com o teste `.test.ts` ao lado (ex.: `utils/datas.ts` e `utils/datas.test.ts`).
- **Toda mudança de schema entra como nova migração em `config/database.ts`:** uma função `migrate...()` com nome único, conferida na tabela `migracoes`, executada em transação e chamada no fim do `initDatabase`, depois das existentes.

## Convenções

- **Commits:** mensagens em português, formato livre (não usamos conventional commits por enquanto)
- **Branches:** `feat/`, `fix/`, `chore/`
- **Variáveis/funções:** camelCase
- **Tabelas/colunas:** snake_case
- **Imports:** organizados por grupo (builtin → external → internal)

## Problemas comuns

| Problema | Solução |
|----------|---------|
| `JWT_SECRET não definido` | Crie o `.env` com a variável preenchida |
| `EADDRINUSE :3000` | Outra instância rodando. Mate o processo ou mude a PORT |
| `database is locked` | Feche conexões abertas (ex: DB Browser) |
| Lefthook não roda | Execute `npx --prefix backend lefthook install` na raiz |
