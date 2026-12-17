-- 16/12/2026 — Vínculo com a eX + dados de contrato/empresa no Cadastro básico do colaborador
alter table public.colaboradores add column if not exists vinculo text check (vinculo is null or vinculo in ('Proprietário','Diretoria','Administrativo','Operacional','Técnico MEI','Técnico CLT','Visitante','Visitante cliente','Observador'));
alter table public.colaboradores
  add column if not exists contrato_num text,
  add column if not exists contrato_arquivo text,
  add column if not exists regime text check (regime is null or regime in ('simples','presumido','real')),
  add column if not exists empresa_resp_nome text,
  add column if not exists empresa_resp_cpf text,
  add column if not exists empresa_resp_tel text,
  add column if not exists empresa_email text,
  add column if not exists empresa_email_fin text;
-- colaboradores.tipo = tipo de contratação: socio, clt, mei, pj (Empresa terceira)

-- 16/12/2026 — Acessos separados de colaboradores
alter table public.perfis
  add column if not exists vinculo text check (vinculo is null or vinculo in ('Visitante','Visitante cliente','Observador')),
  add column if not exists cliente_id uuid references public.clientes(id);
create table if not exists public.acesso_convites (
  token text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  criado_por uuid references auth.users(id),
  created_at timestamptz not null default now(),
  expira_em timestamptz not null,
  usado_em timestamptz
);
alter table public.acesso_convites enable row level security;  -- sem políticas: só a função acesso-convite (service role)
