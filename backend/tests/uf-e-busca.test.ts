/**
 * Ajustes de 02/12 pela API: UF da oficina validada contra as 27 siglas (cadastro, "Meu Perfil" e perfil
 * da oficina), UF "DF" gravada como "DF", e busca por proximidade com as oficinas sem localização no fim.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';

// App real sobre um banco temporário com o seed padrão (nunca o banco local).
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-uf-busca-'));
let app: any;
let db: any;
let gerarToken: typeof import('../src/middleware/auth').gerarToken;

const OFICINA = 5; // JM Auto Centro (seed, aprovada)

beforeAll(async () => {
  process.env.DB_PATH = path.join(pastaTeste, 'techmotors.db');
  app = (await import('../src/server')).default;
  db = (await import('../src/config/database')).default;
  gerarToken = (await import('../src/middleware/auth')).gerarToken;
});

function token(id: number, tipo: 'cliente' | 'oficina') {
  return `Bearer ${gerarToken({ id, nome: 'Teste', email: `teste${id}@teste.com`, tipo, status: 'ativo' })}`;
}

const cadastroOficina = {
  tipo: 'oficina',
  nome: 'Carlos Pereira',
  email: 'oficina.nova@teste.com',
  senha: 'Senha@123',
  senha2: 'Senha@123',
  aceite: true,
  cnpj: '11.222.333/0001-81',
  nome_fantasia: 'Oficina Nova',
  bairro: 'Asa Norte',
  cidade: 'Brasília',
  cep: '70000-000',
};

describe('UF da oficina', () => {
  it('cadastro de PJ com UF "DF" grava "DF" no banco', async () => {
    const res = await request(app)
      .post('/api/auth/cadastro')
      .send({ ...cadastroOficina, uf: 'DF' });
    expect(res.status).toBe(201);
    expect(db.prepare('SELECT uf FROM oficinas WHERE usuario_id=?').get(res.body.user.id).uf).toBe('DF');
  });

  it('cadastro de PJ com UF inválida ou ausente responde 400 com mensagem clara e não cria a conta', async () => {
    for (const uf of ['XX', 'D', '', undefined]) {
      const res = await request(app)
        .post('/api/auth/cadastro')
        .send({ ...cadastroOficina, email: `uf.${uf ?? 'ausente'}@teste.com`, cnpj: '45.723.174/0001-10', uf });
      expect(res.status).toBe(400);
      expect(res.body.errors).toContain('UF inválida. Selecione uma das 27 siglas de estado (ex.: DF, SP).');
    }
    expect(db.prepare("SELECT COUNT(*) AS c FROM usuarios WHERE email LIKE 'uf.%'").get().c).toBe(0);
  });

  it('"Meu Perfil" da oficina recusa UF inválida sem alterar nada', async () => {
    const auth = token(OFICINA, 'oficina');
    const invalida = await request(app)
      .put('/api/auth/perfil')
      .set('Authorization', auth)
      .send({ nome: 'JM Auto Centro', nome_fantasia: 'JM Alterada', uf: 'ZZ' });
    expect(invalida.status).toBe(400);
    expect(db.prepare('SELECT nome_fantasia FROM oficinas WHERE usuario_id=?').get(OFICINA).nome_fantasia).toBe(
      'JM Auto Centro'
    );

    const valida = await request(app)
      .put('/api/auth/perfil')
      .set('Authorization', auth)
      .send({ nome: 'JM Auto Centro', nome_fantasia: 'JM Auto Centro', uf: 'go' });
    expect(valida.status).toBe(200);
    expect(db.prepare('SELECT uf FROM oficinas WHERE usuario_id=?').get(OFICINA).uf).toBe('GO');
  });

  it('PUT /api/oficina/perfil também recusa UF inválida', async () => {
    const res = await request(app)
      .put('/api/oficina/perfil')
      .set('Authorization', token(OFICINA, 'oficina'))
      .send({ nome: 'JM Auto Centro', nome_fantasia: 'JM Auto Centro', uf: 'BR' });
    expect(res.status).toBe(400);
  });
});

describe('busca por proximidade', () => {
  it('ordena pela distância e deixa as oficinas sem localização no fim', async () => {
    // Oficina aprovada sem latitude/longitude: antes aparecia em primeiro (NULL vem antes no SQLite).
    db.prepare('UPDATE oficinas SET latitude=NULL, longitude=NULL WHERE usuario_id=?').run(OFICINA);

    const res = await request(app)
      .get('/api/cliente/busca?q=&categoria=&cidade=&lat=-15.8&lng=-47.9')
      .set('Authorization', token(2, 'cliente'));
    expect(res.status).toBe(200);

    const oficinas = res.body.oficinas as any[];
    expect(oficinas.length).toBeGreaterThan(1);
    expect(oficinas[oficinas.length - 1].usuario_id).toBe(OFICINA);
    const distancias = oficinas.filter((o) => o.dist !== null).map((o) => o.dist);
    expect(distancias).toEqual([...distancias].sort((a, b) => a - b));
  });
});
