/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de integração pela API: faz requisições HTTP ao app Express com o Supertest, passando
 * por rotas, middlewares e services, como o navegador faria. O banco é um SQLite temporário.
 * Também cobre a migração "fluxo_atendimento_os": o banco temporário começa no formato antigo.
 */

/**
 * Fluxo de atendimento da oficina: migração fluxo_atendimento_os sem perda de dados, colunas do quadro,
 * transições sem pular etapas, isolamento entre oficinas, abertura da OS com número sequencial ao iniciar,
 * registro de textos, itens e fotos só em andamento e liberação da OS apenas após a conclusão.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';

import request from 'supertest';
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// O app é importado só depois de criar um banco temporário no esquema anterior ao
// fluxo de atendimento: assim o teste cobre a migração e nunca toca no banco local.
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-fluxo-'));
const dbPath = path.join(pastaTeste, 'techmotors.db');
const pastaFotos = path.join(__dirname, '../../frontend/uploads/atendimentos');
// Imagem PNG de 1 x 1 pixel escrita em base64 (texto), usada para testar o envio de fotos.
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
);

let app: any;
let db: any;
let tokenOficina: string;
let tokenOutraOficina: string;
const fotosEnviadas: string[] = [];

// Cria as tabelas como eram antes da migração, usando o SQLite direto (DatabaseSync), e insere alguns registros.
// Quando o app for importado, o database.ts encontra esse banco antigo e aplica as migrações.
function criarBancoLegado() {
  const legado = new DatabaseSync(dbPath);
  legado.exec(`
    CREATE TABLE usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, email TEXT NOT NULL UNIQUE, senha TEXT NOT NULL,
      telefone TEXT, tipo TEXT NOT NULL, status TEXT DEFAULT 'ativo', foto_url TEXT,
      criado_em TEXT DEFAULT (datetime('now','localtime')), atualizado_em TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE clientes (
      usuario_id INTEGER PRIMARY KEY, cpf TEXT NOT NULL UNIQUE,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );
    CREATE TABLE oficinas (
      usuario_id INTEGER PRIMARY KEY, cnpj TEXT NOT NULL UNIQUE, nome_fantasia TEXT NOT NULL, razao_social TEXT,
      logradouro TEXT, numero TEXT, bairro TEXT, cidade TEXT, uf TEXT, cep TEXT, latitude REAL, longitude REAL,
      nota_media REAL DEFAULT 0, total_avaliacoes INTEGER DEFAULT 0, status_aprovacao TEXT DEFAULT 'pendente',
      motivo_rejeicao TEXT, aprovado_por INTEGER, aprovado_em TEXT,
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE
    );
    CREATE TABLE veiculos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, cliente_id INTEGER NOT NULL, placa TEXT NOT NULL UNIQUE,
      marca TEXT, modelo TEXT, ano INTEGER, tipo TEXT DEFAULT 'carro',
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id) ON DELETE CASCADE
    );
    CREATE TABLE catalogo_servicos (
      id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, categoria TEXT, descricao TEXT, ativo INTEGER DEFAULT 1
    );
    CREATE TABLE agendamentos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL,
      veiculo_id INTEGER NOT NULL,
      servico_id INTEGER NOT NULL,
      data_hora TEXT NOT NULL,
      duracao_minutos INTEGER DEFAULT 60,
      status TEXT DEFAULT 'solicitado' CHECK(status IN ('solicitado','confirmado','concluido','cancelado','recusado')),
      motivo_cancelamento TEXT,
      valor_estimado REAL,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      atualizado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id),
      FOREIGN KEY (veiculo_id) REFERENCES veiculos(id),
      FOREIGN KEY (servico_id) REFERENCES catalogo_servicos(id),
      UNIQUE(oficina_id, data_hora)
    );
    CREATE TABLE avaliacoes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, agendamento_id INTEGER NOT NULL UNIQUE, cliente_id INTEGER NOT NULL,
      oficina_id INTEGER NOT NULL, qtd_estrelas INTEGER NOT NULL, comentario TEXT, ocultada INTEGER DEFAULT 0,
      criado_em TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
      FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
      FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id)
    );

    INSERT INTO usuarios (id, nome, email, senha, telefone, tipo) VALUES
      (1, 'Oficina Teste', 'oficina@teste.com', 'x', '(61) 3333-0000', 'oficina'),
      (2, 'Cliente Teste', 'cliente@teste.com', 'x', '(61) 99999-0000', 'cliente'),
      (3, 'Outra Oficina', 'outra@teste.com', 'x', NULL, 'oficina');
    INSERT INTO clientes (usuario_id, cpf) VALUES (2, '529.982.247-25');
    INSERT INTO oficinas (usuario_id, cnpj, nome_fantasia, razao_social, logradouro, numero, bairro, cidade, uf, cep, status_aprovacao)
      VALUES (1, '11.222.333/0001-81', 'Oficina Teste', 'Oficina Teste LTDA', 'Rua A', '10', 'Centro', 'Brasília', 'DF', '70000-000', 'aprovada'),
             (3, '12.ABC.345/01DE-35', 'Outra Oficina', NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'aprovada');
    INSERT INTO veiculos (id, cliente_id, placa, marca, modelo, ano) VALUES (1, 2, 'ABC1D23', 'Fiat', 'Palio', 2015);
    INSERT INTO catalogo_servicos (id, nome, categoria) VALUES (1, 'Troca de Óleo', 'Manutenção Preventiva');
    INSERT INTO agendamentos (id, cliente_id, oficina_id, veiculo_id, servico_id, data_hora, status, valor_estimado) VALUES
      (1, 2, 1, 1, 1, '2026-12-01 09:00:00', 'confirmado', 80),
      (2, 2, 1, 1, 1, '2026-10-01 09:00:00', 'concluido', 80),
      (3, 2, 1, 1, 1, '2026-12-02 10:00:00', 'solicitado', 80);
    INSERT INTO avaliacoes (agendamento_id, cliente_id, oficina_id, qtd_estrelas) VALUES (2, 2, 1, 5);
    -- Simula agendamentos já excluídos: o próximo id deve continuar depois de 10.
    UPDATE sqlite_sequence SET seq=10 WHERE name='agendamentos';
  `);
  legado.close();
}

// Atalhos para as requisições mais repetidas (request(app) é o Supertest, que chama o app sem abrir porta).
// "token = tokenOficina" é um valor padrão, usado quando o terceiro argumento não é informado.
function acao(id: number, nome: string, token = tokenOficina) {
  return request(app)
    .post(`/api/oficina/solicitacoes/${id}/acao`)
    .set('Authorization', `Bearer ${token}`)
    .send({ acao: nome });
}

function detalhes(id: number) {
  return request(app).get(`/api/oficina/agendamento/${id}`).set('Authorization', `Bearer ${tokenOficina}`);
}

// beforeAll roda uma vez, antes de todos os testes: cria o banco antigo, aponta DB_PATH para ele e só então
// importa o app (que abre o banco e roda as migrações). Depois gera os tokens das duas oficinas.
beforeAll(async () => {
  criarBancoLegado();
  process.env.DB_PATH = dbPath;
  app = (await import('../src/server')).default;
  db = (await import('../src/config/database')).default;
  const { gerarToken } = await import('../src/middleware/auth');
  tokenOficina = gerarToken({
    id: 1,
    nome: 'Oficina Teste',
    email: 'oficina@teste.com',
    tipo: 'oficina',
    status: 'ativo',
  });
  tokenOutraOficina = gerarToken({
    id: 3,
    nome: 'Outra Oficina',
    email: 'outra@teste.com',
    tipo: 'oficina',
    status: 'ativo',
  });
});

// afterAll roda uma vez, depois de todos os testes: apaga as fotos enviadas e a pasta temporária.
afterAll(() => {
  for (const url of fotosEnviadas) fs.rmSync(path.join(pastaFotos, path.basename(url)), { force: true });
  try {
    fs.rmSync(pastaTeste, { recursive: true, force: true });
  } catch {
    // No Windows o arquivo do banco pode continuar aberto até o fim do processo.
  }
});

describe('migração do banco para o fluxo de atendimento', () => {
  it('recria agendamentos com o novo status sem perder dados, avaliações ou a sequência de ids', () => {
    const sql = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='agendamentos'").get().sql;
    expect(sql).toContain("'em_andamento'");
    expect(
      db
        .prepare('SELECT id, status FROM agendamentos ORDER BY id')
        .all()
        .map((a: any) => [a.id, a.status])
    ).toEqual([
      [1, 'confirmado'],
      [2, 'concluido'],
      [3, 'solicitado'],
    ]);
    expect(db.prepare('SELECT agendamento_id FROM avaliacoes').get().agendamento_id).toBe(2);
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    expect(db.prepare("SELECT seq FROM sqlite_sequence WHERE name='agendamentos'").get().seq).toBe(10);
    expect(db.prepare('SELECT foreign_keys FROM pragma_foreign_keys').get().foreign_keys).toBe(1);
  });
});

describe('fluxo de atendimento da oficina', () => {
  it('agrupa os agendamentos nas colunas do quadro', async () => {
    const res = await request(app).get('/api/oficina/quadro').set('Authorization', `Bearer ${tokenOficina}`);
    expect(res.status).toBe(200);
    expect(res.body.colunas.solicitado.map((a: any) => a.id)).toEqual([3]);
    expect(res.body.colunas.confirmado.map((a: any) => a.id)).toEqual([1]);
    expect(res.body.colunas.em_andamento).toEqual([]);
    expect(res.body.colunas.concluido.map((a: any) => a.id)).toEqual([2]);
  });

  it('não pula etapas nem aceita ação desconhecida', async () => {
    expect((await acao(1, 'concluir')).status).toBe(409);
    expect((await acao(3, 'iniciar')).status).toBe(409);
    expect((await acao(1, 'constructor')).status).toBe(400);
  });

  it('isola os atendimentos de outra oficina', async () => {
    expect((await acao(1, 'iniciar', tokenOutraOficina)).status).toBe(404);
    const quadro = await request(app).get('/api/oficina/quadro').set('Authorization', `Bearer ${tokenOutraOficina}`);
    expect(quadro.body.colunas.confirmado).toEqual([]);
  });

  it('ao iniciar, abre a OS com número sequencial e mão de obra do serviço agendado, sem copiar o serviço para o defeito', async () => {
    const res = await acao(1, 'iniciar');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('em_andamento');

    const { body } = await detalhes(1);
    expect(body.agendamento.numero_os).toBe(1);
    expect(body.agendamento.iniciado_em).toBeTruthy();
    // O serviço solicitado aparece à parte (campo servico); o defeito reclamado fica para o relato da oficina.
    expect(body.agendamento.defeito_reclamado).toBeNull();
    expect(body.agendamento.servico).toBe('Troca de Óleo');
    expect(body.itens).toMatchObject([{ tipo: 'mao_de_obra', descricao: 'Troca de Óleo', valor_unitario: 80 }]);

    const notificacao = db.prepare("SELECT titulo FROM notificacoes WHERE usuario_id=2 AND tipo='em_andamento'").get();
    expect(notificacao).toBeTruthy();
  });

  it('registra textos, peças, produtos e fotos enquanto o atendimento está em andamento', async () => {
    const auth = `Bearer ${tokenOficina}`;
    const registro = await request(app).put('/api/oficina/agendamento/1/registro').set('Authorization', auth).send({
      defeito_reclamado: 'Troca de óleo e luz do airbag acesa',
      descricao_servicos: 'Trocados óleo e filtro.',
    });
    expect(registro.status).toBe(200);

    const invalido = await request(app)
      .post('/api/oficina/agendamento/1/itens')
      .set('Authorization', auth)
      .send({ tipo: 'produto', descricao: 'Óleo', quantidade: 0 });
    expect(invalido.status).toBe(400);

    for (const item of [
      {
        tipo: 'produto',
        codigo: '5W30',
        descricao: 'Óleo do motor 5W30',
        quantidade: 3,
        unidade: 'L',
        valor_unitario: 58.5,
      },
      { tipo: 'peca_instalada', codigo: 'LB55', descricao: 'Filtro de óleo', quantidade: 1, valor_unitario: 35 },
      { tipo: 'peca_retirada', descricao: 'Filtro de óleo usado', quantidade: 1 },
    ]) {
      const res = await request(app).post('/api/oficina/agendamento/1/itens').set('Authorization', auth).send(item);
      expect(res.status).toBe(201);
    }

    const maoDeObra = (await detalhes(1)).body.itens.find((i: any) => i.tipo === 'mao_de_obra');
    const edicao = await request(app)
      .put(`/api/oficina/agendamento/1/itens/${maoDeObra.id}`)
      .set('Authorization', auth)
      .send({ tipo: 'mao_de_obra', descricao: 'Mão de obra mecânica', quantidade: 1, valor_unitario: 220 });
    expect(edicao.status).toBe(200);

    const foto = await request(app)
      .post('/api/oficina/agendamento/1/fotos')
      .set('Authorization', auth)
      .attach('foto', PNG_1X1, 'painel.png');
    expect(foto.status).toBe(201);
    fotosEnviadas.push(foto.body.foto.url);
    expect(foto.body.foto.url).toMatch(/^\/uploads\/atendimentos\/[0-9a-f-]{36}\.png$/);
    expect(fs.existsSync(path.join(pastaFotos, path.basename(foto.body.foto.url)))).toBe(true);

    const formatoInvalido = await request(app)
      .post('/api/oficina/agendamento/1/fotos')
      .set('Authorization', auth)
      .attach('foto', Buffer.from('<html></html>'), 'pagina.html');
    expect(formatoInvalido.status).toBe(400);

    const { body } = await detalhes(1);
    expect(body.fotos).toHaveLength(1);
    expect(body.itens).toHaveLength(4);
    expect(body.totais).toEqual({ pecas_produtos: 210.5, mao_de_obra: 220, geral: 430.5 });
  });

  it('libera a OS só após a conclusão e então trava o registro', async () => {
    const auth = `Bearer ${tokenOficina}`;
    expect((await request(app).get('/api/oficina/agendamento/1/os').set('Authorization', auth)).status).toBe(409);

    expect((await acao(1, 'concluir')).status).toBe(200);

    const os = await request(app).get('/api/oficina/agendamento/1/os').set('Authorization', auth);
    expect(os.status).toBe(200);
    expect(os.body.os).toMatchObject({
      numero_os: 1,
      cliente_nome: 'Cliente Teste',
      cliente_cpf: '***.982.247-**',
      defeito_reclamado: 'Troca de óleo e luz do airbag acesa',
      descricao_servicos: 'Trocados óleo e filtro.',
      placa: 'ABC1D23',
    });
    expect(os.body.os.concluido_em).toBeTruthy();
    expect(os.body.oficina).toMatchObject({ nome_fantasia: 'Oficina Teste', cnpj: '11.222.333/0001-81' });
    expect(os.body.totais.geral).toBe(430.5);

    const fotoId = (await detalhes(1)).body.fotos[0].id;
    expect(
      (await request(app).delete(`/api/oficina/agendamento/1/fotos/${fotoId}`).set('Authorization', auth)).status
    ).toBe(409);
    const novoItem = await request(app)
      .post('/api/oficina/agendamento/1/itens')
      .set('Authorization', auth)
      .send({ tipo: 'produto', descricao: 'Aditivo', quantidade: 1 });
    expect(novoItem.status).toBe(409);
  });

  it('não gera OS para atendimento concluído antes do fluxo existir', async () => {
    const res = await request(app).get('/api/oficina/agendamento/2/os').set('Authorization', `Bearer ${tokenOficina}`);
    expect(res.status).toBe(409);
  });

  it('numera a próxima OS da oficina em sequência', async () => {
    expect((await acao(3, 'confirmar')).status).toBe(200);
    expect((await acao(3, 'iniciar')).status).toBe(200);
    expect((await detalhes(3)).body.agendamento.numero_os).toBe(2);
  });
});
