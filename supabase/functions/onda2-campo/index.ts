// eX · Onda 2 Lote 1 (Copeland/Atacadão) — acompanhamento com login (usuário e senha).
// Também aceita a sessão do app eX Controller (Supabase Auth, parâmetro j).
// Sessão de campo: token em onda2_chaves (login preenchido). Tokens antigos sem login continuam valendo até serem desligados.
// v3: ao salvar uma loja, chaves que já existem no banco e não vieram no envio são mantidas (protege plano/eqx etc. contra versões antigas da página).
// v4: fotos das marcações de campo (bucket privado onda2-fotos): foto_up envia, foto_url gera link temporário de 1 h.
// v5: configuração do lote (tabela onda2_lotes): GET devolve o lote; lote_cfg grava (só administrador).
// v6 (16/12/2026): conta do eX Controller deixa de ser administrador automático. O papel vem de perfis + colaboradores.vinculo:
//   - fundador, ou vínculo Proprietário / Diretoria / Administrativo / Operacional  -> administrador
//   - vínculo Visitante / Visitante cliente / Observador                          -> leitor (só vê; nenhuma gravação)
//   - demais (técnicos)                                                            -> campo (grava lojas, sem administração)
//   - (v7) quem é de fora não tem ficha: o vínculo vem de perfis.vinculo
//   - (v8) quem não é administrador precisa estar liberado no contrato Onda 2 (projeto_acesso)
//   - conta sem perfil ativo                                                       -> sem acesso
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const sb = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const LOJAS = ['903','817','930','936','929','61','931','935','922','297','343','14','900','320','904','295'];
const V_ADMIN = ['Proprietário', 'Diretoria', 'Administrativo', 'Operacional'];
const V_LEITOR = ['Visitante', 'Visitante cliente', 'Observador'];
const txt = (s: any, n = 120) => (s == null ? '' : String(s).slice(0, n));
const okId = (s: any) => /^[A-Za-z0-9_\-]{4,80}$/.test(String(s || ''));
const okLogin = (s: any) => /^[a-z0-9._-]{3,40}$/.test(String(s || ''));
const hex = (b: ArrayBuffer | Uint8Array) => Array.from(new Uint8Array(b as ArrayBuffer)).map(x => x.toString(16).padStart(2, '0')).join('');
const rnd = (n: number) => hex(crypto.getRandomValues(new Uint8Array(n)));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function hashPw(senha: string, salt: string) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 120000 }, key, 256);
  return hex(bits);
}
function eq(a: string, b: string) { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; }

async function sessao(db: any, k: string) {
  if (!k || k.length < 12) return null;
  const { data } = await db.from('onda2_chaves').select('token,nome,ativo,login').eq('token', k).maybeSingle();
  if (!data || !data.ativo) return null;
  if (!data.login) return { nome: data.nome || '', login: '', admin: false, leitor: false };
  const { data: u } = await db.from('onda2_usuarios').select('login,nome,admin,ativo').eq('login', data.login).maybeSingle();
  if (!u || !u.ativo) return null;
  return { nome: u.nome, login: u.login, admin: !!u.admin, leitor: false };
}

// conta do eX Controller: papel pelo perfil + vínculo do colaborador
async function sessaoApp(db: any, jw: string) {
  const { data, error } = await db.auth.getUser(jw);
  if (error || !data || !data.user) return null;
  const user = data.user;
  const { data: p } = await db.from('perfis').select('papel,ativo,colaborador_id,nome,vinculo').eq('user_id', user.id).maybeSingle();
  if (!p || p.ativo === false) return null;
  let vinculo = p.vinculo || '', nomeC = '';  // quem é de fora: vínculo vem do acesso
  if (p.colaborador_id) {
    const { data: c } = await db.from('colaboradores').select('nome,vinculo,ativo').eq('id', p.colaborador_id).maybeSingle();
    if (c && c.ativo === false) return null;
    vinculo = (c && c.vinculo) || vinculo; nomeC = (c && c.nome) || '';
  }
  const m: any = user.user_metadata || {};
  const nome = nomeC || p.nome || m.nome || m.name || m.full_name || (user.email || '').split('@')[0];
  const admin = p.papel === 'fundador' || V_ADMIN.includes(vinculo);
  const leitor = !admin && V_LEITOR.includes(vinculo);
  // v8 (17/12/2026): quem não é administrador só entra se estiver liberado no CONTRATO Onda 2 (Acessos → obras e contratos)
  if (!admin) {
    const { data: ct } = await db.from('projetos').select('id').eq('tipo', 'contrato').eq('pagina', 'eX_Onda2.html').is('deleted_at', null);
    const ids = (ct || []).map((x: any) => x.id);
    const { data: ac } = ids.length ? await db.from('projeto_acesso').select('projeto_id').eq('user_id', user.id).in('projeto_id', ids) : { data: [] };
    if (!ac || !ac.length) return { semContrato: true, nome };
  }
  return { nome, login: '', email: user.email || '', admin, leitor, vinculo, app: true };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const db = sb();
  try {
    const url = new URL(req.url);
    const body = req.method === 'POST' ? await req.json() : {};

    // ---- login (sem sessão) ----
    if (req.method === 'POST' && body.action === 'login') {
      const login = String(body.login || '').trim().toLowerCase(), senha = String(body.senha || '');
      if (!okLogin(login) || senha.length < 6 || senha.length > 100) { await sleep(500); return json({ error: 'usuário ou senha incorretos' }, 401); }
      const { data: u } = await db.from('onda2_usuarios').select('*').eq('login', login).maybeSingle();
      if (!u || !u.ativo) { await sleep(500); return json({ error: 'usuário ou senha incorretos' }, 401); }
      const primeiro = false;
      if (!u.hash) { await sleep(500); return json({ error: 'senha ainda não definida — peça ao administrador' }, 401); }
      { const h = await hashPw(senha, u.salt || '');
        if (!eq(h, u.hash)) { await sleep(500); return json({ error: 'usuário ou senha incorretos' }, 401); } }
      const token = rnd(24);
      const { error } = await db.from('onda2_chaves').insert({ token, nome: u.nome, ativo: true, login });
      if (error) throw error;
      return json({ ok: true, token, usuario: { login, nome: u.nome, admin: !!u.admin }, primeiro });
    }

    const k = String(body.k || url.searchParams.get('k') || '');
    const jw = String(body.j || url.searchParams.get('j') || '');
    let ses: any = null;
    if (jw) ses = await sessaoApp(db, jw);
    if (ses && ses.semContrato) return json({ error: 'você ainda não está liberado no contrato Onda 2 — peça ao administrador' }, 403);
    if (!ses) ses = await sessao(db, k);
    if (!ses) return json({ error: 'sessao invalida — entre de novo' }, 401);

    if (req.method === 'GET') {
      const [l, t, h, lt] = await Promise.all([
        db.from('onda2_lojas').select('cod,dados,versao,updated_at,por'),
        db.from('onda2_transf').select('id,dados'),
        db.from('onda2_hist').select('id,dados,created_at').order('created_at', { ascending: false }).limit(40),
        db.from('onda2_lotes').select('id,nome,config,versao,updated_at,por').eq('id', 'onda2-l1').maybeSingle(),
      ]);
      if (l.error) throw l.error;
      return json({ chave: ses.nome, usuario: ses, lojas: l.data || [], transf: (t.data || []).map((x: any) => ({ id: x.id, ...x.dados })), hist: (h.data || []).map((x: any) => x.dados), lote: lt.data || null });
    }
    if (req.method !== 'POST') return json({ error: 'metodo invalido' }, 405);
    const a = body.action;
    // leitor (visitante / cliente / observador): só consulta — nenhuma gravação
    if (ses.leitor && a !== 'logout' && a !== 'foto_url') return json({ error: 'acesso somente para visualização' }, 403);
    const autor = (ses.login || ses.app) ? ses.nome : (txt(body.autor, 80) || ses.nome || '');

    if (a === 'logout') { await db.from('onda2_chaves').update({ ativo: false }).eq('token', k).not('login', 'is', null); return json({ ok: true }); }
    if (a === 'senha') {
      if (!ses.login) return json({ error: 'sem usuário' }, 400);
      const nova = String(body.nova || ''); if (nova.length < 6 || nova.length > 100) return json({ error: 'a senha precisa ter pelo menos 6 caracteres' }, 400);
      const salt = rnd(16); const h = await hashPw(nova, salt);
      const { error } = await db.from('onda2_usuarios').update({ hash: h, salt }).eq('login', ses.login); if (error) throw error;
      return json({ ok: true });
    }
    if (a === 'usr_list' || a === 'usr_set') {
      if (!ses.admin) return json({ error: 'só o administrador' }, 403);
      if (a === 'usr_list') { const { data, error } = await db.from('onda2_usuarios').select('login,nome,admin,ativo,hash').order('nome'); if (error) throw error; return json({ usuarios: (data || []).map((u: any) => ({ login: u.login, nome: u.nome, admin: u.admin, ativo: u.ativo, temSenha: !!u.hash })) }); }
      const login = String(body.login || '').trim().toLowerCase();
      if (!okLogin(login)) return json({ error: 'usuário inválido: use letras minúsculas, números, ponto ou traço (3 a 40)' }, 400);
      const row: any = { login };
      if (body.nome != null) row.nome = txt(body.nome, 80).trim() || login;
      if (body.admin != null) row.admin = !!body.admin;
      if (body.ativo != null) row.ativo = !!body.ativo;
      if (body.senha) { const s = String(body.senha); if (s.length < 6) return json({ error: 'senha com pelo menos 6 caracteres' }, 400); row.salt = rnd(16); row.hash = await hashPw(s, row.salt); }
      if (ses.login && login === ses.login && (row.ativo === false || row.admin === false)) return json({ error: 'você não pode tirar o próprio acesso' }, 400);
      const { data: ex } = await db.from('onda2_usuarios').select('login').eq('login', login).maybeSingle();
      if (!ex && !row.nome) row.nome = login;
      if (!ex && !row.hash) return json({ error: 'defina uma senha provisória para o novo usuário' }, 400);
      const { error } = ex ? await db.from('onda2_usuarios').update(row).eq('login', login) : await db.from('onda2_usuarios').insert(row);
      if (error) throw error;
      if (row.ativo === false || body.senha) await db.from('onda2_chaves').update({ ativo: false }).eq('login', login);
      return json({ ok: true });
    }

    if (a === 'loja') {
      const cod = String(body.cod || '');
      if (!LOJAS.includes(cod)) return json({ error: 'loja invalida' }, 400);
      const dados = body.dados;
      if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return json({ error: 'dados invalidos' }, 400);
      if (JSON.stringify(dados).length > 400_000) return json({ error: 'dados grandes demais' }, 413);
      const { data: cur } = await db.from('onda2_lojas').select('versao,dados').eq('cod', cod).maybeSingle();
      if (cur && body.versao != null && Number(body.versao) !== cur.versao) return json({ error: 'conflito', versao: cur.versao, dados: cur.dados }, 409);
      // mantém o que já está gravado e não veio neste envio (ex.: plano, eqx de uma página antiga em cache)
      if (cur && cur.dados && typeof cur.dados === 'object') {
        for (const key of Object.keys(cur.dados)) {
          if (!(key in dados) || (dados[key] == null && cur.dados[key] != null && ['plano', 'eqx'].includes(key))) dados[key] = cur.dados[key];
        }
      }
      const versao = (cur ? cur.versao : 0) + 1;
      dados.por = autor;
      const { error } = await db.from('onda2_lojas').upsert({ cod, dados, versao, updated_at: new Date().toISOString(), por: autor });
      if (error) throw error;
      return json({ ok: true, versao });
    }
    if (a === 'transf_set') {
      if (!okId(body.id) || !body.dados || typeof body.dados !== 'object') return json({ error: 'dados invalidos' }, 400);
      const d = body.dados;
      if (!LOJAS.includes(String(d.de)) || !LOJAS.includes(String(d.para))) return json({ error: 'loja invalida' }, 400);
      const { error } = await db.from('onda2_transf').upsert({ id: body.id, dados: d });
      if (error) throw error;
      return json({ ok: true });
    }
    if (a === 'transf_del') {
      if (!okId(body.id)) return json({ error: 'id invalido' }, 400);
      const { error } = await db.from('onda2_transf').delete().eq('id', body.id);
      if (error) throw error;
      return json({ ok: true });
    }
    if (a === 'hist') {
      if (!okId(body.id) || !body.dados || typeof body.dados !== 'object') return json({ error: 'dados invalidos' }, 400);
      if (JSON.stringify(body.dados).length > 20_000) return json({ error: 'grande demais' }, 413);
      const { error } = await db.from('onda2_hist').upsert({ id: body.id, dados: body.dados });
      if (error) throw error;
      return json({ ok: true });
    }
    if (a === 'lote_cfg') {
      if (!ses.admin) return json({ error: 'só o administrador' }, 403);
      const id = String(body.id || 'onda2-l1');
      if (!okId(id)) return json({ error: 'lote invalido' }, 400);
      const cfg = body.config;
      if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) return json({ error: 'config invalida' }, 400);
      if (JSON.stringify(cfg).length > 100_000) return json({ error: 'config grande demais' }, 413);
      const { data: cur } = await db.from('onda2_lotes').select('versao,config').eq('id', id).maybeSingle();
      if (!cur) return json({ error: 'lote nao encontrado' }, 404);
      const config = Object.assign({}, cur.config || {}, cfg);
      const { error } = await db.from('onda2_lotes').update({ config, versao: (cur.versao || 0) + 1, updated_at: new Date().toISOString(), por: autor }).eq('id', id);
      if (error) throw error;
      return json({ ok: true, config });
    }
    if (a === 'foto_up') {
      const cod = String(body.cod || '');
      if (!LOJAS.includes(cod)) return json({ error: 'loja invalida' }, 400);
      const key = String(body.key || '').replace(/[^A-Za-z0-9._\-]/g, '_').slice(0, 80) || 'item';
      const b64 = String(body.b64 || '');
      if (!b64 || b64.length > 2_800_000) return json({ error: 'foto grande demais' }, 413);
      let bin: Uint8Array;
      try { bin = Uint8Array.from(atob(b64), c => c.charCodeAt(0)); } catch (_) { return json({ error: 'foto invalida' }, 400); }
      if (!(bin[0] === 0xFF && bin[1] === 0xD8)) return json({ error: 'formato invalido (use JPEG)' }, 400);
      const path = `${cod}/${key}/${Date.now()}_${rnd(4)}.jpg`;
      const { error } = await db.storage.from('onda2-fotos').upload(path, bin, { contentType: 'image/jpeg', upsert: false });
      if (error) throw error;
      return json({ ok: true, path });
    }
    if (a === 'foto_url') {
      const path = String(body.path || '');
      if (!/^[0-9]{2,3}\/[A-Za-z0-9._\-]{1,80}\/[0-9]+_[0-9a-f]{8}\.jpg$/.test(path) || !LOJAS.includes(path.split('/')[0])) return json({ error: 'caminho invalido' }, 400);
      const { data, error } = await db.storage.from('onda2-fotos').createSignedUrl(path, 3600);
      if (error) throw error;
      return json({ ok: true, url: data.signedUrl });
    }
    return json({ error: 'acao invalida' }, 400);
  } catch (e: any) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
});
