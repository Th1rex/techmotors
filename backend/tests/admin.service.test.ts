/**
 * admin.service: aprovação de oficinas (registra o administrador e ativa a conta; 404 para id inexistente;
 * não reativa um cliente), rejeição com motivo, moderação de avaliações (ocultar tira da nota, restaurar
 * devolve) e alteração de status de usuários, sem permitir mexer na própria conta ou em outro admin.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';

import { beforeAll, describe, expect, it } from 'vitest';

// Banco temporário com o seed padrão: o teste nunca toca no banco local.
const pastaTeste = fs.mkdtempSync(path.join(os.tmpdir(), 'techmotors-admin-'));

const ADMIN = 1; // seed
const OFICINA_PENDENTE = 8; // Auto Center Brasília (seed)
const OFICINA_AVALIADA = 7; // Mecânica do Zé: única avaliação do seed (5 estrelas)

let db: any;
let adminService: typeof import('../src/services/admin.service');
let AppError: typeof import('../src/errors/AppError').AppError;

function erroDe(fn: () => unknown): any {
  try {
    fn();
  } catch (err) {
    return err;
  }
  throw new Error('A função deveria ter lançado um erro.');
}

beforeAll(async () => {
  process.env.DB_PATH = path.join(pastaTeste, 'techmotors.db');
  const database = await import('../src/config/database');
  database.initDatabase();
  db = database.default;
  adminService = await import('../src/services/admin.service');
  AppError = (await import('../src/errors/AppError')).AppError;
});

describe('aprovação de oficinas', () => {
  it('aprovar registra o administrador e ativa a conta da oficina', () => {
    adminService.aprovarOficina(ADMIN, OFICINA_PENDENTE);
    expect(
      db.prepare('SELECT status_aprovacao, aprovado_por FROM oficinas WHERE usuario_id=?').get(OFICINA_PENDENTE)
    ).toEqual({ status_aprovacao: 'aprovada', aprovado_por: ADMIN });
    expect(db.prepare('SELECT status FROM usuarios WHERE id=?').get(OFICINA_PENDENTE).status).toBe('ativo');
  });

  it('aprovar ou rejeitar oficina inexistente responde 404', () => {
    for (const acao of [
      () => adminService.aprovarOficina(ADMIN, 999),
      () => adminService.rejeitarOficina(999, 'Documentação incompleta'),
    ]) {
      const erro = erroDe(acao);
      expect(erro).toBeInstanceOf(AppError);
      expect(erro.status).toBe(404);
    }
  });

  it('aprovar o id de um cliente não reativa a conta dele', () => {
    db.prepare("UPDATE usuarios SET status='bloqueado' WHERE id=4").run(); // cliente do seed
    expect(erroDe(() => adminService.aprovarOficina(ADMIN, 4)).status).toBe(404);
    expect(db.prepare('SELECT status FROM usuarios WHERE id=4').get().status).toBe('bloqueado');
    db.prepare("UPDATE usuarios SET status='ativo' WHERE id=4").run();
  });

  it('rejeitar grava o motivo', () => {
    adminService.rejeitarOficina(9, 'CNPJ não confere'); // Oficina Taguá (seed, pendente)
    expect(db.prepare('SELECT status_aprovacao, motivo_rejeicao FROM oficinas WHERE usuario_id=9').get()).toEqual({
      status_aprovacao: 'rejeitada',
      motivo_rejeicao: 'CNPJ não confere',
    });
  });
});

describe('moderação de avaliações', () => {
  it('ocultar tira a avaliação da nota da oficina e restaurar devolve', () => {
    const avaliacao = db.prepare('SELECT id FROM avaliacoes WHERE oficina_id=?').get(OFICINA_AVALIADA);
    const nota = () =>
      db.prepare('SELECT nota_media, total_avaliacoes FROM oficinas WHERE usuario_id=?').get(OFICINA_AVALIADA);

    adminService.ocultarAvaliacao(avaliacao.id);
    expect(nota()).toEqual({ nota_media: null, total_avaliacoes: 0 });

    adminService.restaurarAvaliacao(avaliacao.id);
    expect(nota()).toEqual({ nota_media: 5, total_avaliacoes: 1 });
  });
});

describe('usuários', () => {
  it('recusa status fora da lista e usuário inexistente', () => {
    const statusInvalido = erroDe(() => adminService.alterarStatusUsuario(ADMIN, 2, 'pendente_aprovacao'));
    expect(statusInvalido).toBeInstanceOf(AppError);
    expect(statusInvalido.status).toBe(400);
    expect(erroDe(() => adminService.alterarStatusUsuario(ADMIN, 999, 'bloqueado')).status).toBe(404);
    expect(erroDe(() => adminService.buscarUsuario(999)).status).toBe(404);
  });

  it('bloqueia e reativa um cliente', () => {
    adminService.alterarStatusUsuario(ADMIN, 3, 'bloqueado');
    expect(db.prepare('SELECT status FROM usuarios WHERE id=3').get().status).toBe('bloqueado');
    adminService.alterarStatusUsuario(ADMIN, 3, 'ativo');
    expect(db.prepare('SELECT status FROM usuarios WHERE id=3').get().status).toBe('ativo');
  });

  it('não deixa o admin alterar o status da própria conta nem de outro admin', () => {
    const outroAdmin = Number(
      db
        .prepare(
          "INSERT INTO usuarios (nome, email, senha, tipo) VALUES ('Outro Admin', 'admin2@teste.com', 'x', 'admin')"
        )
        .run().lastInsertRowid
    );

    const propria = erroDe(() => adminService.alterarStatusUsuario(ADMIN, ADMIN, 'bloqueado'));
    expect(propria).toBeInstanceOf(AppError);
    expect(propria.status).toBe(403);
    const outro = erroDe(() => adminService.alterarStatusUsuario(ADMIN, outroAdmin, 'inativo'));
    expect(outro.status).toBe(403);

    const status = db.prepare('SELECT id, status FROM usuarios WHERE id IN (?, ?) ORDER BY id').all(ADMIN, outroAdmin);
    expect(status).toEqual([
      { id: ADMIN, status: 'ativo' },
      { id: outroAdmin, status: 'ativo' },
    ]);
  });
});
