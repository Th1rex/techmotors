-- =====================================================================
-- TechMotors – Modelo lógico do banco de dados (versão MySQL 8)
-- ---------------------------------------------------------------------
-- Conversão fiel do esquema SQLite usado pelo sistema
-- (backend/src/config/database.ts, após as 3 migrações).
-- Uso: gerar o diagrama no MySQL Workbench.
--   File > Import > Reverse Engineer MySQL Create Script...
--   (marcar "Place imported objects on a diagram")
-- Observação: o sistema em execução continua usando SQLite.
-- Conferido em 28/11/2026 contra o banco gerado pelo sistema (commit ec78b99):
--   15 tabelas, todas as colunas, NOT NULL, 20 chaves estrangeiras e 4 índices.
-- Versão 2: recria o banco do zero e usa TINYINT sem largura (sem avisos 1681).
-- =====================================================================

-- Apaga a versão anterior, para o script poder ser executado de novo.
DROP DATABASE IF EXISTS techmotors;
CREATE DATABASE techmotors
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE techmotors;

-- ---------------------------------------------------------------------
-- Usuários e perfis
-- ---------------------------------------------------------------------
CREATE TABLE usuarios (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  nome          VARCHAR(120) NOT NULL,
  email         VARCHAR(160) NOT NULL UNIQUE,
  senha         VARCHAR(100) NOT NULL COMMENT 'Hash bcrypt',
  telefone      VARCHAR(20),
  tipo          VARCHAR(10)  NOT NULL,
  status        VARCHAR(20)  DEFAULT 'ativo',
  foto_url      VARCHAR(255),
  criado_em     DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_usuarios_tipo   CHECK (tipo IN ('cliente','oficina','admin')),
  CONSTRAINT ck_usuarios_status CHECK (status IN ('ativo','inativo','bloqueado','pendente_aprovacao'))
) ENGINE=InnoDB;

CREATE TABLE clientes (
  usuario_id INT PRIMARY KEY,
  cpf        VARCHAR(14) NOT NULL UNIQUE,
  CONSTRAINT fk_clientes_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE oficinas (
  usuario_id       INT PRIMARY KEY,
  cnpj             VARCHAR(18)  NOT NULL UNIQUE,
  nome_fantasia    VARCHAR(120) NOT NULL,
  razao_social     VARCHAR(160),
  logradouro       VARCHAR(160),
  numero           VARCHAR(10),
  bairro           VARCHAR(80),
  cidade           VARCHAR(80),
  uf               CHAR(2),
  cep              VARCHAR(9),
  latitude         DOUBLE,
  longitude        DOUBLE,
  nota_media       DECIMAL(3,2) DEFAULT 0,
  total_avaliacoes INT DEFAULT 0,
  status_aprovacao VARCHAR(10)  DEFAULT 'pendente',
  motivo_rejeicao  TEXT,
  aprovado_por     INT,
  aprovado_em      DATETIME,
  CONSTRAINT ck_oficinas_status CHECK (status_aprovacao IN ('pendente','aprovada','rejeitada')),
  CONSTRAINT fk_oficinas_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios(id) ON DELETE CASCADE,
  CONSTRAINT fk_oficinas_aprovador FOREIGN KEY (aprovado_por)
    REFERENCES usuarios(id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Cliente: veículos e favoritos
-- ---------------------------------------------------------------------
CREATE TABLE veiculos (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  placa      VARCHAR(8) NOT NULL UNIQUE,
  marca      VARCHAR(60),
  modelo     VARCHAR(60),
  ano        SMALLINT,
  tipo       VARCHAR(5) DEFAULT 'carro',
  CONSTRAINT ck_veiculos_tipo CHECK (tipo IN ('carro','moto')),
  CONSTRAINT fk_veiculos_cliente FOREIGN KEY (cliente_id)
    REFERENCES clientes(usuario_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE favoritos (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id INT NOT NULL,
  oficina_id INT NOT NULL,
  criado_em  DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT uq_favoritos UNIQUE (cliente_id, oficina_id),
  CONSTRAINT fk_favoritos_cliente FOREIGN KEY (cliente_id)
    REFERENCES clientes(usuario_id) ON DELETE CASCADE,
  CONSTRAINT fk_favoritos_oficina FOREIGN KEY (oficina_id)
    REFERENCES oficinas(usuario_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Oficina: serviços, expediente e bloqueios
-- ---------------------------------------------------------------------
CREATE TABLE catalogo_servicos (
  id        INT AUTO_INCREMENT PRIMARY KEY,
  nome      VARCHAR(120) NOT NULL,
  categoria VARCHAR(60),
  descricao TEXT,
  ativo     TINYINT DEFAULT 1
) ENGINE=InnoDB;

CREATE TABLE oficina_servicos (
  id               INT AUTO_INCREMENT PRIMARY KEY,
  oficina_id       INT NOT NULL,
  servico_id       INT NOT NULL,
  preco_modalidade VARCHAR(12) DEFAULT 'a_partir_de',
  preco            DECIMAL(10,2),
  duracao_minutos  INT DEFAULT 60,
  ativo            TINYINT DEFAULT 1,
  CONSTRAINT ck_oficina_servicos_modalidade CHECK (preco_modalidade IN ('fixo','a_partir_de','orcamento')),
  CONSTRAINT uq_oficina_servico UNIQUE (oficina_id, servico_id),
  CONSTRAINT fk_ofserv_oficina FOREIGN KEY (oficina_id)
    REFERENCES oficinas(usuario_id) ON DELETE CASCADE,
  CONSTRAINT fk_ofserv_servico FOREIGN KEY (servico_id)
    REFERENCES catalogo_servicos(id)
) ENGINE=InnoDB;

CREATE TABLE disponibilidade (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  oficina_id  INT NOT NULL,
  dia_semana  TINYINT NOT NULL COMMENT '0 = domingo ... 6 = sábado',
  hora_inicio TIME NOT NULL,
  hora_fim    TIME NOT NULL,
  ativo       TINYINT DEFAULT 1,
  CONSTRAINT fk_disponibilidade_oficina FOREIGN KEY (oficina_id)
    REFERENCES oficinas(usuario_id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE bloqueios (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  oficina_id  INT NOT NULL,
  data_inicio DATETIME NOT NULL,
  data_fim    DATETIME NOT NULL,
  motivo      VARCHAR(255),
  CONSTRAINT fk_bloqueios_oficina FOREIGN KEY (oficina_id)
    REFERENCES oficinas(usuario_id) ON DELETE CASCADE
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Agendamento e ordem de serviço
-- ---------------------------------------------------------------------
CREATE TABLE agendamentos (
  id                  INT AUTO_INCREMENT PRIMARY KEY,
  cliente_id          INT NOT NULL,
  oficina_id          INT NOT NULL,
  veiculo_id          INT NOT NULL,
  servico_id          INT NOT NULL,
  data_hora           DATETIME NOT NULL,
  duracao_minutos     INT DEFAULT 60,
  status              VARCHAR(12) DEFAULT 'solicitado',
  motivo_cancelamento TEXT,
  valor_estimado      DECIMAL(10,2),
  numero_os           INT COMMENT 'Número da OS, sequencial por oficina',
  defeito_reclamado   TEXT,
  descricao_servicos  TEXT,
  iniciado_em         DATETIME,
  concluido_em        DATETIME,
  criado_em           DATETIME DEFAULT CURRENT_TIMESTAMP,
  atualizado_em       DATETIME DEFAULT CURRENT_TIMESTAMP,
  -- O SQLite usa um índice único parcial (só agendamentos ativos).
  -- O MySQL não tem índice parcial; a coluna gerada abaixo reproduz a regra:
  -- fica NULL para cancelado/recusado, e NULL não conta na unicidade.
  horario_ativo       DATETIME AS (IF(status IN ('cancelado','recusado'), NULL, data_hora)) STORED,
  CONSTRAINT ck_agendamentos_status CHECK (status IN
    ('solicitado','confirmado','em_andamento','concluido','cancelado','recusado')),
  CONSTRAINT uq_agendamentos_horario_ativo UNIQUE (oficina_id, horario_ativo),
  CONSTRAINT uq_agendamentos_numero_os     UNIQUE (oficina_id, numero_os),
  CONSTRAINT fk_agend_cliente FOREIGN KEY (cliente_id) REFERENCES clientes(usuario_id),
  CONSTRAINT fk_agend_oficina FOREIGN KEY (oficina_id) REFERENCES oficinas(usuario_id),
  CONSTRAINT fk_agend_veiculo FOREIGN KEY (veiculo_id) REFERENCES veiculos(id),
  CONSTRAINT fk_agend_servico FOREIGN KEY (servico_id) REFERENCES catalogo_servicos(id)
) ENGINE=InnoDB;

CREATE TABLE agendamento_fotos (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  agendamento_id INT NOT NULL,
  url            VARCHAR(255) NOT NULL,
  criado_em      DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agendamento_fotos_agendamento (agendamento_id),
  CONSTRAINT fk_fotos_agendamento FOREIGN KEY (agendamento_id)
    REFERENCES agendamentos(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE agendamento_itens (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  agendamento_id INT NOT NULL,
  tipo           VARCHAR(15) NOT NULL,
  codigo         VARCHAR(40),
  descricao      VARCHAR(255) NOT NULL,
  quantidade     DECIMAL(10,3) NOT NULL DEFAULT 1,
  unidade        VARCHAR(10) NOT NULL DEFAULT 'un',
  valor_unitario DECIMAL(10,2),
  criado_em      DATETIME DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_agendamento_itens_agendamento (agendamento_id),
  CONSTRAINT ck_itens_tipo CHECK (tipo IN ('peca_instalada','peca_retirada','produto','mao_de_obra')),
  CONSTRAINT fk_itens_agendamento FOREIGN KEY (agendamento_id)
    REFERENCES agendamentos(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE avaliacoes (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  agendamento_id INT NOT NULL UNIQUE,
  cliente_id     INT NOT NULL,
  oficina_id     INT NOT NULL,
  qtd_estrelas   TINYINT NOT NULL,
  comentario     TEXT,
  ocultada       TINYINT DEFAULT 0,
  criado_em      DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT ck_avaliacoes_estrelas CHECK (qtd_estrelas BETWEEN 1 AND 5),
  CONSTRAINT fk_aval_agendamento FOREIGN KEY (agendamento_id) REFERENCES agendamentos(id),
  CONSTRAINT fk_aval_cliente     FOREIGN KEY (cliente_id)     REFERENCES clientes(usuario_id),
  CONSTRAINT fk_aval_oficina     FOREIGN KEY (oficina_id)     REFERENCES oficinas(usuario_id)
) ENGINE=InnoDB;

-- ---------------------------------------------------------------------
-- Notificações e controle de migrações
-- ---------------------------------------------------------------------
CREATE TABLE notificacoes (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  usuario_id INT NOT NULL,
  tipo       VARCHAR(30)  NOT NULL,
  titulo     VARCHAR(120) NOT NULL,
  mensagem   TEXT NOT NULL,
  lida       TINYINT DEFAULT 0,
  link       VARCHAR(255),
  criado_em  DATETIME DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_notificacoes_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios(id) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE migracoes (
  nome VARCHAR(100) PRIMARY KEY
) ENGINE=InnoDB;
