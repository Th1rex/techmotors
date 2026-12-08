/*
 * O QUE É ESTE ARQUIVO
 * Tipo de arquivo: TypeScript (.ts), que é JavaScript com tipos (cada variável e parâmetro diz o que guarda).
 * O compilador tsc confere esses tipos e gera o JavaScript que o Node.js executa, na pasta dist/.
 * Este é o primeiro arquivo executado: "npm start" roda node dist/server.js (este arquivo já compilado).
 * Express é a biblioteca que transforma o Node em servidor web: recebe requisições HTTP (GET, POST,
 * PUT, DELETE) e devolve respostas. Ele trabalha com middlewares: funções (req, res, next) por onde a
 * requisição passa em fila. req é o que chegou, res é a resposta e next() passa para o próximo da fila.
 * Quando um middleware responde e não chama next(), a fila termina ali.
 */

/**
 * Ponto de entrada da API TechMotors (Express + TypeScript).
 *
 * A ordem dos middlewares define por onde cada requisição passa:
 *   1. cabeçalhos de segurança (CSP, X-Frame-Options, nosniff etc.);
 *   2. CORS e leitura do corpo JSON (limite de 2 MB);
 *   3. sanitização do corpo (remove <script>, <iframe> e atributos on*);
 *   4. arquivos estáticos do front-end (pasta frontend/);
 *   5. limitação de tentativas nas rotas de login, cadastro e recuperação de senha;
 *   6. rotas da API: /api/auth, /api/cliente, /api/oficina e /api/admin;
 *   7. fallback da SPA (index.html) ou 404 em JSON para /api inexistente;
 *   8. tratamento central de erros (tratarErros), sempre por último.
 */
// Imports trazem código de bibliotecas e de outros arquivos. 'dotenv/config' lê o arquivo .env e preenche
// process.env antes de tudo, para as configurações já estarem disponíveis.
import 'dotenv/config';
import path from 'path';

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';

// Arquivos do próprio projeto (caminhos relativos que começam com ./).
import { initDatabase } from './config/database';
import { tratarErros } from './middleware/tratarErros';
import authRoutes from './routes/auth';
import clienteRoutes from './routes/cliente';
import oficinaRoutes from './routes/oficina';
import adminRoutes from './routes/admin';

// Inicializar banco de dados (cria tabelas + seed se necessário)
initDatabase();

// app é o servidor. PORT é a porta onde ele atende: a definida no .env (ou pelo Render) ou 3000.
const app = express();
const PORT = process.env.PORT || 3000;

// ─── SECURITY HEADERS ───────────────────────────────
/**
 * Middleware global que aplica cabeçalhos HTTP de segurança (defesa contra clickjacking,
 * MIME sniffing, XSS e política restritiva de Content-Security-Policy para a SPA e mapas OpenStreetMap).
 */
app.use((_req: Request, res: Response, next: NextFunction) => {
  // Previne clickjacking
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  // Previne MIME type sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // Ativa filtro XSS do navegador
  res.setHeader('X-XSS-Protection', '1; mode=block');
  // Controle de referrer
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  // Permissions policy
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=()');
  // Content Security Policy
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; " +
      "script-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; " +
      "style-src 'self' https://cdn.jsdelivr.net 'unsafe-inline'; " +
      "font-src 'self' https://cdn.jsdelivr.net; " +
      "img-src 'self' data: https://*.openstreetmap.org https://*.tile.openstreetmap.org; " +
      "frame-src 'self' https://*.openstreetmap.org; " +
      "connect-src 'self'"
  );
  next();
});

// ─── RATE LIMITING ──────────────────────────────────
// Map é um dicionário em memória (chave -> valor): para cada IP + e-mail, guarda quantas tentativas
// houve e quando a contagem volta a zero.
const rateLimitStore = new Map<string, { count: number; resetTime: number }>();

/**
 * Compõe a chave identificadora do cliente para controle de limite de requisições (Rate Limiting),
 * combinando o endereço IP de origem (incluindo suporte a proxy reverso via `X-Forwarded-For`)
 * e o e-mail informado no corpo da requisição, evitando que uma tentativa de força bruta em uma conta
 * bloqueie outros usuários na mesma rede (NAT).
 *
 * @param req Objeto da requisição Express.
 * @returns Chave única no formato `ip:email` ou apenas `ip` quando o e-mail não estiver presente.
 */
function getRateLimitKey(req: Request) {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0].trim()
      : req.ip || req.socket.remoteAddress || 'unknown';

  const email = typeof req.body?.email === 'string' ? req.body.email.toLowerCase().trim() : '';

  return email ? `${ip}:${email}` : ip;
}

/**
 * Cria um middleware de Rate Limiting em memória com janela de tempo fixa para proteger endpoints
 * sensíveis de autenticação (login, cadastro e recuperação de senha) contra ataques de força bruta.
 *
 * @param maxRequests Número máximo de requisições permitidas dentro da janela de tempo.
 * @param windowMs Duração da janela de controle em milissegundos.
 * @returns Middleware Express que contabiliza acessos e responde HTTP 429 (`Too Many Requests`) ao exceder o limite.
 */
function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = getRateLimitKey(req);
    const now = Date.now();
    const record = rateLimitStore.get(key);

    // Primeira tentativa ou janela vencida: começa a contar de novo. Dentro do limite: soma 1 e segue.
    // Acima do limite: responde 429 (muitas requisições) e a requisição para aqui.
    if (!record || now > record.resetTime) {
      rateLimitStore.set(key, { count: 1, resetTime: now + windowMs });
      next();
    } else if (record.count < maxRequests) {
      record.count++;
      next();
    } else {
      const retryAfter = Math.ceil((record.resetTime - now) / 1000);
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: `Muitas tentativas. Tente novamente em ${retryAfter} segundos.` });
    }
  };
}

// Limpa registros expirados a cada 5 minutos para evitar crescimento indefinido de memória
setInterval(
  () => {
    const now = Date.now();
    for (const [key, val] of rateLimitStore) {
      if (now > val.resetTime) rateLimitStore.delete(key);
    }
  },
  5 * 60 * 1000
);

// Middleware
// CORS libera o front-end hospedado em outra origem (restrinja com CORS_ORIGIN em produção).
// express.json converte o corpo em objeto; JSON malformado ou acima de 2 MB vira 4xx no tratarErros.
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── INPUT SANITIZATION ─────────────────────────────
/**
 * Sanitiza recursivamente strings, arrays e objetos do payload de entrada removendo tags `<script>`,
 * `<iframe>` e atributos de eventos inline (`onload`, `onerror`, `onclick`, etc.) para mitigar ataques XSS armazenados.
 *
 * @param val Valor de entrada (primitivo, array ou objeto aninhado) extraído de `req.body`.
 * @returns Novo valor com todas as propriedades textuais higienizadas.
 */
function sanitizeValue(val: any): any {
  // Função recursiva: texto é limpo na hora; lista ou objeto faz a função chamar a si mesma para cada
  // item, até chegar aos textos lá dentro.
  if (typeof val === 'string') {
    return val
      .replace(/<script[^>]*>.*?<\/script>/gi, '')
      .replace(/<iframe[^>]*>.*?<\/iframe>/gi, '')
      .replace(/on\w+\s*=\s*"[^"]*"/gi, '')
      .replace(/on\w+\s*=\s*'[^']*'/gi, '');
  }
  if (Array.isArray(val)) return val.map(sanitizeValue);
  if (val && typeof val === 'object') {
    const clean: any = {};
    for (const k of Object.keys(val)) clean[k] = sanitizeValue(val[k]);
    return clean;
  }
  return val;
}

/**
 * Middleware global que higieniza automaticamente o corpo (`req.body`) de todas as requisições recebidas.
 * Fica depois do express.json(): só a partir daqui o corpo já é um objeto.
 */
app.use((req: Request, _res: Response, next: NextFunction) => {
  if (req.body) req.body = sanitizeValue(req.body);
  next();
});

// Servir arquivos estáticos do frontend
// Arquivos reais (HTML, JS, CSS, imagens e uploads) saem daqui, sem passar pelas rotas da API.
app.use(express.static(path.join(__dirname, '../../frontend')));

// Rate limit nas rotas sensíveis
// Registrado antes das rotas: a requisição excedente recebe 429 e nem chega ao service.
// A contagem fica em memória e zera quando o servidor reinicia.
app.use('/api/auth/login', rateLimit(10, 15 * 60 * 1000)); // 10 tentativas por 15min
app.use('/api/auth/esqueci-senha', rateLimit(5, 60 * 60 * 1000)); // 5 por hora
app.use('/api/auth/cadastro', rateLimit(8, 60 * 60 * 1000)); // 8 por hora

// Rotas da API
// Cada grupo de rotas fica num arquivo de routes/. Ex.: GET /api/cliente/veiculos vai para routes/cliente.ts,
// que trata o caminho /veiculos.
app.use('/api/auth', authRoutes);
app.use('/api/cliente', clienteRoutes);
app.use('/api/oficina', oficinaRoutes);
app.use('/api/admin', adminRoutes);

/**
 * Rota curinga (fallback): entrega o `index.html` da SPA para rotas de navegação do frontend
 * ou retorna erro JSON 404 para endpoints `/api/*` inexistentes.
 */
app.get('*', (req, res) => {
  if (!req.path.startsWith('/api')) {
    res.sendFile(path.join(__dirname, '../../frontend/index.html'));
  } else {
    // Sem isso, rotas /api inexistentes ficavam sem resposta e a tela travava em "Carregando..."
    res.status(404).json({ error: 'Rota não encontrada' });
  }
});

// Tratamento central de erros: precisa ficar depois de todas as rotas
app.use(tratarErros);

// Inicia o servidor apenas quando executado diretamente (não em testes)
if (process.env.NODE_ENV !== 'test') {
  app.listen(PORT, () => {
    console.log(`✅ TechMotors API rodando em http://localhost:${PORT}`);
    console.log(`📁 Frontend servido de: ${path.join(__dirname, '../../frontend')}`);
    console.log(`💾 Banco SQLite: backend/data/techmotors.db`);
  });
}

// Exporta o app para os testes (Supertest) fazerem requisições sem abrir uma porta de rede.
export default app;
