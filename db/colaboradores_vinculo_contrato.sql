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

-- ===== 19/12/2026: menu Obras/Serviços + itens (sub-módulos) dos kits =====
insert into public.modulos (id,nome,icone,area,ordem,papel_min) values ('obras','Obras','apartment','operacao',46,'tecnico'),('servicos','Serviços','handyman','operacao',48,'tecnico') on conflict (id) do nothing;
update public.modulos set nome='Almoxarifado e Frota' where id='almoxarifado';
update public.modulos set futuro=false where id='estoque';
insert into public.modulos (id,nome,parent_id,icone,area,ordem,papel_min)
select v.id, v.nome, v.pai, p.icone, p.area, p.ordem*100+row_number() over (partition by v.pai order by v.ord), p.papel_min
from (values ('obras.obras_e_contratos','Obras e contratos','obras',0),('servicos.chamados_e_servicos','Chamados e serviços','servicos',1),('sst.painel_sst','Painel SST','sst',2),('sst.risco_e_conformidade','Risco & conformidade','sst',3),('sst.aptidao_da_equipe','Aptidão da equipe','sst',4),('sst.frente_de_servico','Frente de serviço','sst',5),('sst.ocorrencias','Ocorrências','sst',6),('sst.entrega_ao_cliente','Entrega ao cliente','sst',7),('sst.responsavel_tecnico','Responsável técnico','sst',8),('comercial.funil_e_propostas','Funil & Propostas','comercial',9),('comercial.orc_de_barramento','Orç. de barramento','comercial',10),('comercial.clientes','Clientes','comercial',11),('comercial.categorias_comerciais','Categorias Comerciais','comercial',12),('comercial.servicos_comerciais','Serviços Comerciais','comercial',13),('comercial.equipamentos_custo','Equipamentos · custo','comercial',14),('comercial.deslocamento_e_despesas','Deslocamento & Despesas','comercial',15),('comercial.mao_de_obra_valores','Mão de obra · valores','comercial',16),('comercial.abrangencia','Abrangência','comercial',17),('gestao.equipe','Equipe','gestao',18),('almoxarifado.estoque_saldo','Estoque · saldo','almoxarifado',19),('almoxarifado.entrada_notas','Entrada / Notas','almoxarifado',20),('almoxarifado.ferramentas','Ferramentas','almoxarifado',21),('almoxarifado.epis','EPIs','almoxarifado',22),('almoxarifado.uniformes','Uniformes','almoxarifado',23),('almoxarifado.materiais_catalogo','Materiais · catálogo','almoxarifado',24),('estoque.catalogo_vendavel','Catálogo vendável','estoque',25)) v(id,nome,pai,ord) join public.modulos p on p.id=v.pai
on conflict (id) do nothing;

-- ===== 19/12/2026: travas por setor/obra (alcance do kit, equipe, SST, OS, estoque) =====
-- ============ TRAVAS POR SETOR / OBRA ============
-- 1) Alcance do kit: 'obras' (padrão) ou 'empresa'
alter table acesso_kits add column if not exists alcance text not null default 'obras';
do $$ begin
  if not exists (select 1 from pg_constraint where conname='acesso_kits_alcance_chk') then
    alter table acesso_kits add constraint acesso_kits_alcance_chk check (alcance in ('obras','empresa'));
  end if; end $$;

-- 2) Funções de apoio
create or replace function public.meu_colab() returns uuid language sql stable security definer set search_path to 'public' as $f$
  select colaborador_id from perfis where user_id=auth.uid() and ativo limit 1;
$f$;

create or replace function public.alcance_empresa() returns boolean language sql stable security definer set search_path to 'public' as $f$
  select eh_adm() or exists(
    select 1 from perfis p
      join colaborador_kits ck on ck.colaborador_id=p.colaborador_id
      join acesso_kits k on k.id=ck.kit_id
    where p.user_id=auth.uid() and p.ativo and k.deleted_at is null and k.alcance='empresa');
$f$;

-- colaborador visível: eu mesmo, ou colega com acesso a uma obra que eu também tenho (não arquivada)
create or replace function public.colab_visivel(c uuid) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select eh_fundador() or exists(
    select 1 from colaboradores x where x.id=c and x.empresa_id=empresa_atual() and (
      alcance_empresa() or c=meu_colab() or exists(
        select 1 from perfis p2
          join projeto_acesso a2 on a2.user_id=p2.user_id
          join projeto_acesso a1 on a1.projeto_id=a2.projeto_id and a1.user_id=auth.uid()
          join projetos pr on pr.id=a1.projeto_id and coalesce(pr.arquivado,false)=false
        where p2.colaborador_id=c)));
$f$;

-- tem o módulo (grupo inteiro ou algum item dele) no kit
create or replace function public.pode_modulo(s text) returns boolean language sql stable security definer set search_path to 'public' as $f$
  select eh_adm() or exists(select 1 from v_colaborador_modulos v
    where v.colaborador_id=meu_colab() and (v.modulo_id=s or v.modulo_id like s||'.%'));
$f$;

-- 3) EQUIPE — tabela inteira só admin (e a própria ficha); colegas pela vista sem dados pessoais
drop policy if exists iso_emp on colaboradores;
drop policy if exists colab_sel on colaboradores;
drop policy if exists colab_wr on colaboradores;
create policy colab_sel on colaboradores for select using (eh_fundador() or (empresa_id=empresa_atual() and (eh_adm() or id=meu_colab())));
create policy colab_wr on colaboradores for all using (eh_fundador() or (eh_adm() and empresa_id=empresa_atual())) with check (eh_fundador() or (eh_adm() and empresa_id=empresa_atual()));

create or replace view public.v_colaboradores as
select c.id, c.nome, c.ativo, c.gera_custo, c.cargo, c.tipo, c.telefone, c.email, c.telefone_comercial, c.email_comercial,
       c.empresa, c.empresa_id, c.created_at, c.updated_at, c.deleted_at,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.cpf end cpf,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.rg end rg,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.nascimento end nascimento,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.endereco end endereco,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.fin_meio end fin_meio,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.fin_inst end fin_inst,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.fin_cod end fin_cod,
       case when eh_adm() or eh_fundador() or c.id=meu_colab() then c.fin_benef end fin_benef
from colaboradores c
where c.deleted_at is null and colab_visivel(c.id);
grant select on public.v_colaboradores to authenticated;

-- valor-hora: só admin e o próprio
drop policy if exists cf_acc on colaborador_funcoes;
drop policy if exists cf_sel on colaborador_funcoes;
drop policy if exists cf_wr on colaborador_funcoes;
create policy cf_sel on colaborador_funcoes for select using (eh_fundador() or (colaborador_id=meu_colab()) or exists(select 1 from colaboradores c where c.id=colaborador_funcoes.colaborador_id and c.empresa_id=empresa_atual() and eh_adm()));
create policy cf_wr on colaborador_funcoes for all using (eh_fundador() or exists(select 1 from colaboradores c where c.id=colaborador_funcoes.colaborador_id and c.empresa_id=empresa_atual() and eh_adm())) with check (eh_fundador() or exists(select 1 from colaboradores c where c.id=colaborador_funcoes.colaborador_id and c.empresa_id=empresa_atual() and eh_adm()));

-- 4) SST — aptidão só do efetivo visível
drop policy if exists sstapt_sel on sst_aptidoes;
drop policy if exists sst_aptidoes_sel on sst_aptidoes;
create policy sst_aptidoes_sel on sst_aptidoes for select using (deleted_at is null and (eh_fundador() or (empresa_id=empresa_atual() and colab_visivel(colaborador_id))));

-- 5) ORDENS DE SERVIÇO — só da obra dele, no nome dele, ou alcance empresa
drop policy if exists os_sel on ordens_servico;
drop policy if exists os_upd on ordens_servico;
drop policy if exists os_ins on ordens_servico;
create policy os_sel on ordens_servico for select using (eh_fundador() or (empresa_id=empresa_atual() and (alcance_empresa() or executor_colaborador_id=meu_colab() or (projeto_id is not null and pode_ver_projeto(projeto_id)))));
create policy os_upd on ordens_servico for update using (eh_fundador() or (empresa_id=empresa_atual() and (alcance_empresa() or executor_colaborador_id=meu_colab() or (projeto_id is not null and pode_ver_projeto(projeto_id))))) with check (eh_fundador() or empresa_id=empresa_atual());
create policy os_ins on ordens_servico for insert with check (eh_fundador() or (empresa_id=empresa_atual() and (pode_modulo('comercial') or pode_modulo('servicos'))));

-- 6) ESTOQUE — consultar: quem tem Almoxarifado; lançar/alterar/apagar: quem tem Almoxarifado (ou admin)
do $$ declare t text; begin
  foreach t in array array['saldos','movimentacoes','notas_fiscais','nf_itens'] loop
    execute format('drop policy if exists acesso_app on %I', t);
    execute format('drop policy if exists alm_sel on %I', t);
    execute format('drop policy if exists alm_wr on %I', t);
    execute format('create policy alm_sel on %I for select using (eh_fundador() or pode_modulo(''almoxarifado''))', t);
    execute format('create policy alm_wr on %I for all using (eh_fundador() or pode_modulo(''almoxarifado'')) with check (eh_fundador() or pode_modulo(''almoxarifado''))', t);
  end loop;
  foreach t in array array['locais','epi_detalhe'] loop
    execute format('drop policy if exists acesso_app on %I', t);
    execute format('drop policy if exists alm_sel on %I', t);
    execute format('drop policy if exists alm_wr on %I', t);
    execute format('create policy alm_sel on %I for select using (tem_acesso())', t);
    execute format('create policy alm_wr on %I for all using (eh_fundador() or pode_modulo(''almoxarifado'')) with check (eh_fundador() or pode_modulo(''almoxarifado''))', t);
  end loop;
end $$;
drop policy if exists iso_emp on materiais;
drop policy if exists mat_sel on materiais;
drop policy if exists mat_wr on materiais;
create policy mat_sel on materiais for select using (eh_fundador() or empresa_id=empresa_atual());
create policy mat_wr on materiais for all using (eh_fundador() or (empresa_id=empresa_atual() and pode_modulo('almoxarifado'))) with check (eh_fundador() or (empresa_id=empresa_atual() and pode_modulo('almoxarifado')));
