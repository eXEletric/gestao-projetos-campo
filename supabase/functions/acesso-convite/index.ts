// eX Controller · Acessos — criar acesso e convite de uso único (48 h) para a pessoa criar a senha.
// 16/12/2026.
// Ações:
//   criar      (Master ou Administrador, com JWT) — cria o login pelo e-mail, o perfil e o convite. Devolve o link.
//   novo_link  (Master ou Administrador, com JWT) — gera outro convite para um acesso que ainda não criou a senha.
//   info       (público, com o token do convite)  — nome e e-mail para a página do convite.
//   senha      (público, com o token do convite)  — define a senha e encerra o convite.
// Regras: Observador só o Master cria; papel "adm" só o Master dá. Quem é de fora não tem ficha de colaborador.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const sb = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const hex = (b: Uint8Array) => Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('');
const rnd = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const okEmail = (s: string) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,}$/i.test(s);
const okToken = (s: string) => /^[0-9a-f]{48}$/.test(s);
const V_FORA = ['Visitante', 'Visitante cliente', 'Observador'];
const PAPEIS = ['tecnico', 'adm'];
const HORAS = 48;
const PAGINA = 'https://exeletric.github.io/gestao-projetos-campo/eX_Convite.html';

async function quem(db: any, req: Request) {
  const jw = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jw) return null;
  const { data, error } = await db.auth.getUser(jw);
  if (error || !data?.user) return null;
  const { data: p } = await db.from('perfis').select('papel,ativo,empresa_id').eq('user_id', data.user.id).maybeSingle();
  if (!p || p.ativo === false) return null;
  return { id: data.user.id, papel: p.papel, empresa_id: p.empresa_id, master: p.papel === 'fundador', admin: p.papel === 'fundador' || p.papel === 'adm' };
}

async function novoConvite(db: any, user_id: string, criado_por: string | null) {
  await db.from('acesso_convites').update({ usado_em: new Date().toISOString() }).eq('user_id', user_id).is('usado_em', null);
  const token = rnd(24);
  const expira_em = new Date(Date.now() + HORAS * 3600_000).toISOString();
  const { error } = await db.from('acesso_convites').insert({ token, user_id, criado_por, expira_em });
  if (error) throw error;
  return { link: `${PAGINA}?t=${token}`, expira_em };
}

async function conviteValido(db: any, t: string) {
  if (!okToken(t)) return null;
  const { data } = await db.from('acesso_convites').select('token,user_id,expira_em,usado_em').eq('token', t).maybeSingle();
  if (!data || data.usado_em || new Date(data.expira_em).getTime() < Date.now()) return null;
  return data;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'metodo invalido' }, 405);
  const db = sb();
  try {
    const body = await req.json().catch(() => ({}));
    const a = String(body.action || '');

    // ---- público: página do convite ----
    if (a === 'info' || a === 'senha') {
      const cv = await conviteValido(db, String(body.t || ''));
      if (!cv) { await sleep(400); return json({ error: 'convite inválido ou vencido — peça um novo link' }, 404); }
      const { data: p } = await db.from('perfis').select('nome,email').eq('user_id', cv.user_id).maybeSingle();
      if (a === 'info') return json({ ok: true, nome: p?.nome || '', email: p?.email || '', expira_em: cv.expira_em });
      const senha = String(body.senha || '');
      if (senha.length < 8 || senha.length > 100) return json({ error: 'a senha precisa ter pelo menos 8 caracteres' }, 400);
      const { error } = await db.auth.admin.updateUserById(cv.user_id, { password: senha, email_confirm: true });
      if (error) throw error;
      await db.from('acesso_convites').update({ usado_em: new Date().toISOString() }).eq('token', cv.token);
      return json({ ok: true, email: p?.email || '' });
    }

    // ---- restrito: Master ou Administrador ----
    const eu = await quem(db, req);
    if (!eu) return json({ error: 'entre no eX Controller de novo' }, 401);
    if (!eu.admin) return json({ error: 'só o Master ou um Administrador cria acessos' }, 403);

    if (a === 'criar') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!okEmail(email)) return json({ error: 'e-mail inválido' }, 400);
      const papel = String(body.papel || 'tecnico');
      if (!PAPEIS.includes(papel)) return json({ error: 'papel inválido' }, 400);
      if (papel === 'adm' && !eu.master) return json({ error: 'só o Master dá papel de Administrador' }, 403);
      const colaborador_id = body.colaborador_id ? String(body.colaborador_id) : null;
      let nome = String(body.nome || '').trim().slice(0, 80);
      let vinculo: string | null = null, cliente_id: string | null = null;
      if (colaborador_id) {
        const { data: c } = await db.from('colaboradores').select('id,nome,ativo,deleted_at').eq('id', colaborador_id).maybeSingle();
        if (!c || c.deleted_at || c.ativo === false) return json({ error: 'colaborador não encontrado ou desativado' }, 404);
        const { data: ja } = await db.from('perfis').select('user_id').eq('colaborador_id', colaborador_id).maybeSingle();
        if (ja) return json({ error: 'este colaborador já tem acesso' }, 409);
        nome = nome || c.nome;
      } else {
        vinculo = String(body.vinculo || '');
        if (!V_FORA.includes(vinculo)) return json({ error: 'para pessoa de fora, escolha Visitante, Visitante cliente ou Observador' }, 400);
        if (vinculo === 'Observador' && !eu.master) return json({ error: 'só o Master cria Observador' }, 403);
        if (papel === 'adm') return json({ error: 'pessoa de fora não pode ser Administrador' }, 400);
        cliente_id = body.cliente_id ? String(body.cliente_id) : null;
        if (vinculo === 'Visitante cliente' && !cliente_id) return json({ error: 'escolha o cliente' }, 400);
        if (!nome) return json({ error: 'informe o nome' }, 400);
      }
      const { data: novo, error: e1 } = await db.auth.admin.createUser({ email, email_confirm: true, password: rnd(24), user_metadata: { nome } });
      if (e1) return json({ error: /already|registered|exists/i.test(e1.message) ? 'já existe um login com este e-mail' : e1.message }, 409);
      const uid = novo.user.id;
      const { error: e2 } = await db.from('perfis').insert({ user_id: uid, email, nome, papel, ativo: true, empresa_id: eu.empresa_id, colaborador_id, vinculo, cliente_id });
      if (e2) { await db.auth.admin.deleteUser(uid); throw e2; }
      const cv = await novoConvite(db, uid, eu.id);
      return json({ ok: true, user_id: uid, ...cv });
    }

    if (a === 'novo_link') {
      const uid = String(body.user_id || '');
      const { data: p } = await db.from('perfis').select('user_id,ativo,empresa_id').eq('user_id', uid).maybeSingle();
      if (!p || p.ativo === false) return json({ error: 'acesso não encontrado ou desativado' }, 404);
      if (!eu.master && p.empresa_id !== eu.empresa_id) return json({ error: 'sem permissão' }, 403);
      const cv = await novoConvite(db, uid, eu.id);
      return json({ ok: true, ...cv });
    }

    return json({ error: 'acao invalida' }, 400);
  } catch (e: any) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
});
