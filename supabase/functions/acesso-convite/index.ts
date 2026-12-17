// eX Controller · Acessos — criar acesso e convite de uso único (48 h) para a pessoa criar a senha.
// 16/12/2026. 17/12: solicitação marca colaborador ou cliente (empresa e cargo).
// Ações:
//   criar      (Master ou Administrador, com JWT) — cria o login pelo e-mail, o perfil e o convite. Devolve o link.
//   novo_link  (Master ou Administrador, com JWT) — gera outro convite para um acesso que ainda não criou a senha.
//   info       (público, com o token do convite)  — nome e e-mail para a página do convite.
//   senha      (público, com o token do convite)  — define a senha e encerra o convite.
//   solicitar  (público, página Solicitar acesso)  — cria o login (sem perfil = não vê nada) e a solicitação pendente.
//   confirmar  (público, link do e-mail)            — confirma o e-mail da solicitação.
//   aprovar / recusar (Master ou Administrador)   — aprova (só com e-mail confirmado) ligando à ficha ou ao cliente, ou recusa e apaga o login.
// E-mails (confirmação e convite) saem pelo Resend, remetente ex@exeletric.com.br (segredo RESEND_API_KEY).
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
const BASE = 'https://exeletric.github.io/gestao-projetos-campo/';
const PAGINA = BASE + 'eX_Convite.html';
const FROM = 'eX Eletric <ex@exeletric.com.br>';
const escH = (s: string) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

// e-mail pelo Resend (mesmo serviço e remetente das propostas). Nunca lança: devolve true/false.
async function enviarEmail(to: string, assunto: string, titulo: string, texto: string, botao: string, link: string) {
  const key = Deno.env.get('RESEND_API_KEY');
  if (!key) return false;
  const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#1a1a18">
    <h2 style="font-size:20px;margin:0 0 10px">${escH(titulo)}</h2>
    <p style="font-size:15px;line-height:1.5;margin:0 0 18px">${escH(texto)}</p>
    <p><a href="${link}" style="display:inline-block;background:#533ab7;color:#fff;text-decoration:none;font-weight:bold;padding:13px 22px;border-radius:10px;font-size:16px">${escH(botao)}</a></p>
    <p style="font-size:12px;color:#888;margin-top:18px">Se o botão não abrir, copie este endereço no navegador:<br>${escH(link)}</p>
    <p style="font-size:12px;color:#888">eX Eletric · Anápolis/GO</p></div>`;
  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [to], subject: assunto, html, text: `${titulo}\n\n${texto}\n\n${botao}: ${link}`, tags: [{ name: 'tipo', value: 'acesso' }] }),
    });
    return r.ok;
  } catch (_) { return false; }
}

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

    // ---- público: solicitar acesso ----
    if (a === 'solicitar') {
      if (String(body.site || '')) { await sleep(800); return json({ ok: true }); } // campo-isca contra robôs
      const nome = String(body.nome || '').trim().slice(0, 80);
      const email = String(body.email || '').trim().toLowerCase();
      const celular = String(body.celular || '').replace(/[^0-9]/g, '').slice(0, 13);
      const tipo = ['pf', 'mei', 'empresa'].includes(String(body.tipo)) ? String(body.tipo) : 'pf';
      const razao_social = tipo === 'pf' ? null : (String(body.razao_social || '').trim().slice(0, 120) || null);
      const cnpj = tipo === 'pf' ? null : (String(body.cnpj || '').replace(/[^0-9]/g, '').slice(0, 14) || null);
      const perfil = String(body.perfil) === 'cliente' ? 'cliente' : 'colab';
      const empresa_cliente = perfil === 'cliente' ? (String(body.empresa_cliente || '').trim().slice(0, 120) || null) : null;
      const cargo = perfil === 'cliente' ? (String(body.cargo || '').trim().slice(0, 80) || null) : null;
      const senha = String(body.senha || '');
      if (perfil === 'cliente' && !empresa_cliente) return json({ error: 'informe a empresa onde você trabalha' }, 400);
      if (nome.length < 3) return json({ error: 'informe o nome completo' }, 400);
      if (!okEmail(email)) return json({ error: 'e-mail inválido' }, 400);
      if (celular.length < 10) return json({ error: 'informe o celular com DDD' }, 400);
      if (senha.length < 8 || senha.length > 100) return json({ error: 'a senha precisa ter pelo menos 8 caracteres' }, 400);
      const { data: pend } = await db.from('acesso_solicitacoes').select('id,nome,email_token,email_confirmado_em').eq('email', email).eq('status', 'pendente').maybeSingle();
      if (pend) {
        let enviado = false;
        if (!pend.email_confirmado_em) {
          const tk = pend.email_token || rnd(24);
          if (!pend.email_token) await db.from('acesso_solicitacoes').update({ email_token: tk }).eq('id', pend.id);
          enviado = await enviarEmail(email, 'Confirme seu e-mail · eX Eletric', 'Confirme o seu e-mail', `Olá, ${pend.nome.split(' ')[0]}! Toque no botão para confirmar o seu e-mail. Depois, é só aguardar a aprovação da eX.`, 'Confirmar meu e-mail', `${BASE}eX_Solicitar.html?c=${tk}`);
        }
        return json({ ok: true, ja: true, email_enviado: enviado, confirmado: !!pend.email_confirmado_em });
      }
      const { count } = await db.from('acesso_solicitacoes').select('id', { count: 'exact', head: true }).eq('status', 'pendente');
      if ((count || 0) > 50) return json({ error: 'muitas solicitações pendentes — fale com o atendimento da eX' }, 429);
      const { data: novo, error: e1 } = await db.auth.admin.createUser({ email, password: senha, email_confirm: true, user_metadata: { nome } });
      if (e1) { await sleep(400); return json({ error: /already|registered|exists/i.test(e1.message) ? 'este e-mail já tem cadastro — use Entrar, ou fale com o atendimento da eX' : e1.message }, 409); }
      const tk = rnd(24);
      const { error: e2 } = await db.from('acesso_solicitacoes').insert({ user_id: novo.user.id, nome, celular, email, tipo: perfil === 'cliente' ? 'pf' : tipo, razao_social: perfil === 'cliente' ? null : razao_social, cnpj: perfil === 'cliente' ? null : cnpj, perfil, empresa_cliente, cargo, email_token: tk });
      if (e2) { await db.auth.admin.deleteUser(novo.user.id); throw e2; }
      const enviado = await enviarEmail(email, 'Confirme seu e-mail · eX Eletric', 'Confirme o seu e-mail', `Olá, ${nome.split(' ')[0]}! Recebemos o seu pedido de acesso ao sistema da eX. Toque no botão para confirmar o seu e-mail. Depois, é só aguardar a aprovação.`, 'Confirmar meu e-mail', `${BASE}eX_Solicitar.html?c=${tk}`);
      return json({ ok: true, email_enviado: enviado });
    }

    // ---- público: confirmar e-mail (link do e-mail) ----
    if (a === 'confirmar') {
      const c = String(body.c || '');
      if (!okToken(c)) { await sleep(400); return json({ error: 'link inválido' }, 404); }
      const { data: sol } = await db.from('acesso_solicitacoes').select('id,nome,email,status,email_confirmado_em').eq('email_token', c).maybeSingle();
      if (!sol) { await sleep(400); return json({ error: 'link inválido ou já usado' }, 404); }
      if (!sol.email_confirmado_em) await db.from('acesso_solicitacoes').update({ email_confirmado_em: new Date().toISOString() }).eq('id', sol.id);
      return json({ ok: true, nome: sol.nome, email: sol.email, status: sol.status });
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
      const email_enviado = await enviarEmail(email, 'Seu acesso ao eX Controller · eX Eletric', 'Seu acesso ao eX Controller', `Olá, ${nome.split(' ')[0]}! A eX criou o seu acesso. Toque no botão para criar a sua senha. O link vale uma vez, por 48 horas.`, 'Criar minha senha', cv.link);
      return json({ ok: true, user_id: uid, ...cv, email_enviado });
    }

    if (a === 'novo_link') {
      const uid = String(body.user_id || '');
      const { data: p } = await db.from('perfis').select('user_id,ativo,empresa_id').eq('user_id', uid).maybeSingle();
      if (!p || p.ativo === false) return json({ error: 'acesso não encontrado ou desativado' }, 404);
      if (!eu.master && p.empresa_id !== eu.empresa_id) return json({ error: 'sem permissão' }, 403);
      const cv = await novoConvite(db, uid, eu.id);
      const { data: pp } = await db.from('perfis').select('email,nome').eq('user_id', uid).maybeSingle();
      const email_enviado = pp?.email ? await enviarEmail(pp.email, 'Link para criar sua senha · eX Eletric', 'Crie a sua senha', `Olá${pp.nome ? ', ' + String(pp.nome).split(' ')[0] : ''}! Toque no botão para criar a sua senha do eX Controller. O link vale uma vez, por 48 horas.`, 'Criar minha senha', cv.link) : false;
      return json({ ok: true, ...cv, email_enviado });
    }

    if (a === 'aprovar' || a === 'recusar') {
      const { data: sol } = await db.from('acesso_solicitacoes').select('*').eq('id', String(body.id || '')).maybeSingle();
      if (!sol || sol.status !== 'pendente') return json({ error: 'solicitação não encontrada ou já decidida' }, 404);
      const fim = { decidido_por: eu.id, decidido_em: new Date().toISOString() };
      if (a === 'recusar') {
        await db.from('acesso_solicitacoes').update({ status: 'recusada', ...fim }).eq('id', sol.id);
        if (sol.user_id) { const { data: tem } = await db.from('perfis').select('user_id').eq('user_id', sol.user_id).maybeSingle(); if (!tem) await db.auth.admin.deleteUser(sol.user_id); }
        return json({ ok: true });
      }
      if (!sol.user_id) return json({ error: 'login da solicitação não existe mais' }, 409);
      if (!sol.email_confirmado_em) return json({ error: 'a pessoa ainda não confirmou o e-mail' }, 409);
      const papel = String(body.papel || 'tecnico');
      if (!PAPEIS.includes(papel)) return json({ error: 'papel inválido' }, 400);
      if (papel === 'adm' && !eu.master) return json({ error: 'só o Master dá papel de Administrador' }, 403);
      const colaborador_id = body.colaborador_id ? String(body.colaborador_id) : null;
      let vinculo: string | null = null, cliente_id: string | null = null;
      if (colaborador_id) {
        const { data: c } = await db.from('colaboradores').select('id,nome,email,telefone,empresa,empresa_cnpj,ativo,deleted_at').eq('id', colaborador_id).maybeSingle();
        if (!c || c.deleted_at || c.ativo === false) return json({ error: 'colaborador não encontrado ou desativado' }, 404);
        const { data: ja } = await db.from('perfis').select('user_id').eq('colaborador_id', colaborador_id).maybeSingle();
        if (ja) return json({ error: 'este colaborador já tem acesso' }, 409);
        const patch: any = {};
        if (!c.email) patch.email = sol.email;
        if (!c.telefone && sol.celular) patch.telefone = sol.celular;
        if (!c.empresa && sol.razao_social) patch.empresa = sol.razao_social;
        if (!c.empresa_cnpj && sol.cnpj) patch.empresa_cnpj = sol.cnpj;
        if (Object.keys(patch).length) await db.from('colaboradores').update(patch).eq('id', c.id);
      } else {
        vinculo = String(body.vinculo || '');
        if (!V_FORA.includes(vinculo)) return json({ error: 'escolha a ficha de colaborador ou o vínculo de fora' }, 400);
        if (vinculo === 'Observador' && !eu.master) return json({ error: 'só o Master cria Observador' }, 403);
        if (papel === 'adm') return json({ error: 'pessoa de fora não pode ser Administrador' }, 400);
        cliente_id = body.cliente_id ? String(body.cliente_id) : null;
        if (vinculo === 'Visitante cliente' && !cliente_id) return json({ error: 'escolha o cliente' }, 400);
      }
      const { error: e3 } = await db.from('perfis').insert({ user_id: sol.user_id, email: sol.email, nome: sol.nome, telefone: sol.celular, papel, ativo: true, empresa_id: eu.empresa_id, colaborador_id, vinculo, cliente_id });
      if (e3) throw e3;
      await db.from('acesso_solicitacoes').update({ status: 'aprovada', ...fim }).eq('id', sol.id);
      return json({ ok: true, user_id: sol.user_id });
    }

    return json({ error: 'acao invalida' }, 400);
  } catch (e: any) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
});
