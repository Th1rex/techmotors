import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppError } from '../src/errors/AppError';
import { capturarErros, tratarErros } from '../src/middleware/tratarErros';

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

afterEach(() => {
  vi.restoreAllMocks();
});

describe('tratarErros: registros duplicados', () => {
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
