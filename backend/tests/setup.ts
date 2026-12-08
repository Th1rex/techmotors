/*
 * O QUE É ESTE ARQUIVO
 * Preparação dos testes: o Vitest executa este arquivo antes de cada arquivo de teste (setupFiles no
 * vitest.config.ts). process.env guarda as variáveis de ambiente; aqui elas recebem valores próprios
 * para teste, sem depender do .env da máquina.
 */

// Setup global de testes
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test_secret_key_for_automated_tests';
