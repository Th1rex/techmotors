/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: teste automatizado (.test.ts), escrito em TypeScript e executado pelo Vitest (npm test).
 * Um teste chama o código com valores conhecidos e confere se o resultado é o esperado. Se uma mudança
 * quebrar alguma regra, o teste falha e avisa antes de o problema chegar ao usuário.
 * Este é um teste de integração pela API: faz requisições HTTP ao app Express com o Supertest, passando
 * por rotas, middlewares e services, como o navegador faria. O banco é um SQLite temporário.
 */

/**
 * Tratamento de erros (tratarErros) e respostas pela API: AppError com status e extras, 500 genérico sem
 * expor o banco, 400 para JSON malformado, 409 para duplicidades (avaliação repetida, CPF), 422 fora da
 * agenda, 403 para oficina pendente, CSV com BOM e cabeçalhos de download e o login devolvendo token.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import express from 'express';
import request from 'supertest';
// Funções do Vitest: describe agrupa testes de um mesmo assunto; it é um teste (o texto diz o comportamento
// esperado); expect(valor) confere o resultado: toBe compara valores simples, toEqual compara o conteúdo
// de objetos e listas, toContain procura um item numa lista ou trecho num texto.
// vi traz as ferramentas de simulação, como vi.spyOn (espiona ou substitui uma função durante o teste).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AppError } from '../src/errors/AppError';
import { capturarErros, tratarErros } from '../src/middleware/tratarErros';

// App real sobre um banco temporário com o seed padrão (nunca o banco local).
// mkdtempSync cria uma pasta temporária com nome único (os.tmpdir() é a pasta de temporários do sistema).
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-erros-'));
let app: any;
let gerarToken: typeof import('../src/middleware/auth').gerarToken;

// beforeAll roda uma vez, antes de todos os testes. DB_PATH aponta para o banco temporário antes de o
// server ser importado, porque é ao importar o server que o banco é aberto e preparado.
beforeAll(async () => {
  process.env.DB_PATH = path.join(pastaTeste, 'techmotors.db');
  app = (await import('../src/server')).default;
  gerarToken = (await import('../src/middleware/auth')).gerarToken;
});

// Gera um token válido para o cliente, sem precisar fazer login. "Bearer <token>" é o formato que o
// middleware autenticar espera no cabeçalho Authorization.
function comoCliente(id: number) {
  const token = gerarToken({ id, nome: 'Cliente', email: `cliente${id}@teste.com`, tipo: 'cliente', status: 'ativo' });
  return `Bearer ${token}`;
}

// Garante que a resposta de erro não carrega SQL nem detalhes do banco.
function semDetalhesDoBanco(texto: string) {
  expect(texto).not.toMatch(/UNIQUE|constraint|SQLITE|INSERT|SELECT/i);
}

// App mínimo com uma rota que lança o erro informado, para testar só o tratarErros.
function appQueLanca(erro: unknown) {
  const app = express();
  app.use(express.json());
  app.post(
    '/teste',
    capturarErros(async () => {
      throw erro;
    })
  );
  app.use(tratarErros);
  return app;
}

function erroDeUnicidade(colunas: string) {
  return new Error(`UNIQUE constraint failed: ${colunas}`);
}

// afterEach roda depois de cada teste. vi.restoreAllMocks desfaz os vi.spyOn, devolvendo as funções originais.
afterEach(() => {
  vi.restoreAllMocks();
});

describe('tratarErros: registros duplicados', () => {
  // it.each roda o mesmo teste uma vez para cada linha da lista; o %s do título é trocado pelo primeiro valor da linha.
  it.each([
    ['agendamentos.oficina_id, agendamentos.data_hora', 'Esse horário acabou de ser ocupado. Escolha outro.'],
    ['avaliacoes.agendamento_id', 'Você já avaliou este agendamento.'],
    ['clientes.cpf', 'CPF já cadastrado.'],
    ['oficinas.cnpj', 'CNPJ já cadastrado.'],
    ['usuarios.email', 'E-mail já cadastrado.'],
    ['veiculos.placa', 'Placa já cadastrada no sistema.'],
    ['favoritos.cliente_id, favoritos.oficina_id', 'Este registro já existe.'],
  ])('UNIQUE em %s responde 409 com mensagem clara', async (colunas, mensagem) => {
    const res = await request(appQueLanca(erroDeUnicidade(colunas))).post('/teste');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: mensagem });
    expect(res.text).not.toMatch(/UNIQUE|constraint/i);
  });
});

describe('tratarErros: demais erros', () => {
  it('AppError responde com o status, a mensagem e os campos extras', async () => {
    const res = await request(
      appQueLanca(new AppError(400, 'Nome obrigatório.', { errors: ['Nome obrigatório.'] }))
    ).post('/teste');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Nome obrigatório.', errors: ['Nome obrigatório.'] });
  });

  it('falha inesperada em operação conhecida mantém a mensagem amigável e registra o erro real', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const causa = new Error('disk I/O error');
    const res = await request(appQueLanca(AppError.interno('Não foi possível remover o veículo.', causa))).post(
      '/teste'
    );
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Não foi possível remover o veículo.' });
    expect(log).toHaveBeenCalledWith(causa);
  });

  it('erro inesperado responde 500 genérico sem expor a mensagem do banco', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appQueLanca(new Error('no such column: senha in SELECT * FROM usuarios'))).post('/teste');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Erro interno do servidor' });
    expect(res.text).not.toContain('usuarios');
    expect(log).toHaveBeenCalled();
  });

  it('JSON malformado responde 400 em JSON', async () => {
    const res = await request(appQueLanca(new Error('não deveria chegar na rota')))
      .post('/teste')
      .set('Content-Type', 'application/json')
      .send('{"nome":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Requisição inválida.' });
  });
});

// request(app) é o Supertest: monta uma requisição HTTP para o app sem abrir uma porta de rede.
// .get/.post definem o método e o caminho, .set adiciona um cabeçalho (o token em Authorization) e .send
// envia o corpo em JSON. await espera a resposta, e res.status e res.body são conferidos com expect.
describe('pela API: cliente', () => {
  it('avaliação repetida responde 409 sem expor o SQL', async () => {
    // Seed: o agendamento 4 do cliente 4 já está concluído e avaliado.
    const res = await request(app)
      .post('/api/cliente/avaliar')
      .set('Authorization', comoCliente(4))
      .send({ agendamento_id: 4, estrelas: 4, comentario: 'De novo' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'Você já avaliou este agendamento.' });
    semDetalhesDoBanco(res.text);
  });

  it('placa já cadastrada continua respondendo 400 pela verificação prévia', async () => {
    const res = await request(app)
      .post('/api/cliente/veiculos')
      .set('Authorization', comoCliente(2))
      .send({ placa: 'abc1d34', marca: 'Fiat', modelo: 'Uno' }); // seed: ABC-1D34
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Placa já cadastrada no sistema.' });
  });

  it('veículo com agendamento ativo mantém o 409 com a mensagem amigável', async () => {
    const res = await request(app).delete('/api/cliente/veiculos/1').set('Authorization', comoCliente(2));
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/possui agendamento ativo/);
  });

  it('agendar fora da agenda da oficina responde 422', async () => {
    const res = await request(app)
      .post('/api/cliente/agendar')
      .set('Authorization', comoCliente(2))
      .send({ oficina_id: 5, servico_ids: [11], data: '2099-01-05', hora: '03:00', veiculo_id: 1 });
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Horário indisponível/);
  });
});

describe('pela API: oficina', () => {
  function comoOficina(id: number) {
    const token = gerarToken({
      id,
      nome: 'Oficina',
      email: `oficina${id}@teste.com`,
      tipo: 'oficina',
      status: 'ativo',
    });
    return `Bearer ${token}`;
  }

  it('oficina pendente recebe 403 com a situação da aprovação', async () => {
    // Seed: a oficina 8 (Auto Center Brasília) aguarda aprovação.
    const status = await request(app).get('/api/oficina/status').set('Authorization', comoOficina(8));
    expect(status.status).toBe(200);
    expect(status.body.oficina.status_aprovacao).toBe('pendente');

    const res = await request(app).get('/api/oficina/perfil').set('Authorization', comoOficina(8));
    expect(res.status).toBe(403);
    expect(res.body).toEqual({
      error: 'Sua oficina precisa ser aprovada pelo administrador para acessar este recurso.',
      status_aprovacao: 'pendente',
      motivo_rejeicao: null,
    });
  });

  it('exporta as métricas em CSV com BOM e cabeçalhos de download', async () => {
    const res = await request(app).get('/api/oficina/metricas/exportar').set('Authorization', comoOficina(5));
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toContain('techmotors-metricas-oficina.csv');
    expect(res.text.startsWith('\uFEFF"Indicador / Data"')).toBe(true);
  });
});

describe('pela API: auth', () => {
  const cadastroCliente = {
    nome: 'Ana Teste',
    senha: 'Senha@123',
    senha2: 'Senha@123',
    tipo: 'cliente',
    aceite: true,
    cpf: '529.982.247-25',
  };

  it('login devolve token e os dados do usuário', async () => {
    const res = await request(app).post('/api/auth/login').send({ email: 'joao@email.com', senha: 'Senha@123' });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
    expect(res.body.user).toEqual({
      id: 2,
      nome: 'João Silva',
      email: 'joao@email.com',
      tipo: 'cliente',
      status: 'ativo',
      foto_url: null,
    });

    const errada = await request(app).post('/api/auth/login').send({ email: 'joao@email.com', senha: 'errada' });
    expect(errada.status).toBe(401);
    expect(errada.body).toEqual({ error: 'E-mail ou senha inválidos' });
  });

  it('cadastro inválido continua devolvendo a lista "errors"', async () => {
    const res = await request(app).post('/api/auth/cadastro').send({ tipo: 'cliente', email: 'x' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual(expect.arrayContaining(['Nome obrigatório.', 'E-mail inválido.', 'CPF inválido.']));
  });

  it('CPF já cadastrado responde 409 sem expor o SQL', async () => {
    const primeiro = await request(app)
      .post('/api/auth/cadastro')
      .send({ ...cadastroCliente, email: 'ana@teste.com' });
    expect(primeiro.status).toBe(201);
    expect(primeiro.body.user).toMatchObject({ nome: 'Ana Teste', tipo: 'cliente', status: 'ativo' });

    const repetido = await request(app)
      .post('/api/auth/cadastro')
      .send({ ...cadastroCliente, email: 'ana.outra@teste.com' });
    expect(repetido.status).toBe(409);
    expect(repetido.body).toEqual({ error: 'CPF já cadastrado.' });
    semDetalhesDoBanco(repetido.text);
  });

  it('e-mail já cadastrado continua respondendo 400 pela verificação prévia', async () => {
    const res = await request(app)
      .post('/api/auth/cadastro')
      .send({ ...cadastroCliente, email: 'joao@email.com', cpf: '111.444.777-35' });
    expect(res.status).toBe(400);
    expect(res.body.errors).toEqual(['E-mail já cadastrado.']);
  });
});
