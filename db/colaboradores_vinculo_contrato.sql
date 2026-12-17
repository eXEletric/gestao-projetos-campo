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
