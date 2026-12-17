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

-- 16/12/2026 — Trava de nível: ninguém muda o próprio nível; só o Master (fundador) dá ou tira Master/Administrador
create or replace function public.perfis_trava_nivel() returns trigger
language plpgsql security invoker set search_path = public as $$
begin
  if auth.uid() is null then return new; end if;
  if new.user_id = auth.uid() then
    if new.papel is distinct from old.papel or new.empresa_id is distinct from old.empresa_id
       or new.ativo is distinct from old.ativo or new.vinculo is distinct from old.vinculo
       or new.cliente_id is distinct from old.cliente_id or new.colaborador_id is distinct from old.colaborador_id then
      raise exception 'Você não pode alterar o seu próprio nível de acesso.';
    end if;
    return new;
  end if;
  if (new.papel is distinct from old.papel or new.empresa_id is distinct from old.empresa_id) and not eh_fundador() then
    raise exception 'Só o Master muda o nível de acesso.';
  end if;
  if old.papel = 'fundador' and not eh_fundador() then
    raise exception 'Só o Master altera o acesso do Master.';
  end if;
  return new;
end $$;
drop trigger if exists perfis_trava_nivel on public.perfis;
create trigger perfis_trava_nivel before update on public.perfis for each row execute function public.perfis_trava_nivel();

-- 16/12/2026 — colaboradores.vinculo só com internos (gente de fora fica em perfis.vinculo)
alter table public.colaboradores drop constraint if exists colaboradores_vinculo_check;
alter table public.colaboradores add constraint colaboradores_vinculo_check check (vinculo is null or vinculo in ('Proprietário','Diretoria','Administrativo','Operacional','Técnico MEI','Técnico CLT'));

-- 16/12/2026 — Tabelas abertas para qualquer conta logada passam a exigir acesso ativo (perfil aprovado)
create or replace function public.tem_acesso() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from perfis where user_id = auth.uid() and ativo);
$$;
-- policies "acesso_app"/"vinc_rw" (true) -> tem_acesso(); modulos_sel; sst_* sel com empresa;
-- storage anexos (sel/ins/upd/del) e publico (ins/upd) -> tem_acesso(); pode_ver_projeto exige tem_acesso() no ramo projeto_acesso.
-- search_path fixo em eh_adm, set_updated_at, orc_proximo_numero, atendimento_eventos_guard.

-- 17/12/2026 — Solicitar acesso (página pública) + confirmação de e-mail
create table if not exists public.acesso_solicitacoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  nome text not null, celular text, email text not null,
  tipo text check (tipo in ('pf','mei','empresa')), razao_social text, cnpj text,
  status text not null default 'pendente' check (status in ('pendente','aprovada','recusada')),
  created_at timestamptz not null default now(), decidido_por uuid references auth.users(id), decidido_em timestamptz,
  email_token text, email_confirmado_em timestamptz
);
alter table public.acesso_solicitacoes enable row level security;
-- policy sol_adm_sel: select para eh_fundador() or eh_adm()

-- 17/12/2026 — solicitação marca colaborador ou cliente
alter table public.acesso_solicitacoes
  add column if not exists perfil text not null default 'colab' check (perfil in ('colab','cliente')),
  add column if not exists empresa_cliente text,
  add column if not exists cargo text;

-- 17/12/2026 — Obras: tipo contrato + arquivado; Onda 2 como contrato; acesso à Onda 2 pelo contrato
alter table public.projetos
  add column if not exists tipo text not null default 'obra' check (tipo in ('obra','contrato')),
  add column if not exists arquivado boolean not null default false,
  add column if not exists pagina text;
-- contrato "Onda 2 · Copeland / Atacadão" (pagina eX_Onda2.html); Perimetral antiga e model_250626 arquivados; Robson liberado no contrato
