// eX · Entrada de campo (compartimentos, contagem, QR).
// 16/12/2026: acesso pelo login do eX Controller (Bearer JWT) + perfil ativo. A senha fixa foi removida.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const TIPOS = ['bolsa', 'caixa', 'bag'];
const PFX: Record<string, string> = { bolsa: 'B', caixa: 'C', bag: 'S' };
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } });
const sb = () => createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

async function autorizado(req: Request) {
  const jw = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!jw || jw.split('.').length !== 3) return null;
  const db = sb();
  const { data, error } = await db.auth.getUser(jw);
  if (error || !data?.user) return null;
  const { data: p } = await db.from('perfis').select('user_id,ativo,papel').eq('user_id', data.user.id).maybeSingle();
  if (!p || p.ativo === false) return null;
  return { id: data.user.id, papel: p.papel };
}

function toISO(s: any) { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(s || '')); if (m) return m[3] + '-' + m[2] + '-' + m[1]; if (/^\d{4}-\d{2}-\d{2}/.test(String(s || ''))) return String(s).slice(0, 10); return null; }
function modoDe(cat: string) { return cat === 'material' ? 'hierarquia' : 'demanda'; }
function rotuloDe(b: any, modo: string, cat: string) {
  const pre = (b.numero || '') + ' . ';
  if (b.nome && b.nome.indexOf(pre) === 0) { const r = b.nome.slice(pre.length).trim(); if (r) return r; }
  if (modo === 'hierarquia') return ((b.grupos_materiais && b.grupos_materiais.nome) || '') + (b.subgrupo ? ' / ' + b.subgrupo : '');
  if (modo === 'avulso') return 'A definir';
  return cat === 'ferramenta' ? 'Ferramentas' : (b.uso === 'individual' ? 'EPI reposicao' : 'EPI uso comum');
}

async function ensureEstoque(db: any, nome: string) {
  const { data } = await db.from('locais').select('id,nome').eq('nome', nome).is('deleted_at', null).is('parent_id', null).limit(1).maybeSingle();
  if (data) return data;
  const { data: ins, error } = await db.from('locais').insert({ nome, tipo: 'veiculo', ativo: true }).select('id,nome').single();
  if (error) throw error;
  return ins;
}

async function resolveGrupo(db: any, grupoId: string | null, categoria: string | null) {
  if (grupoId) return grupoId;
  const { data } = await db.from('materiais').select('grupo_material_id').eq('categoria', categoria || 'material').not('grupo_material_id', 'is', null).is('deleted_at', null).limit(1000);
  const c: Record<string, number> = {};
  (data || []).forEach((m: any) => { c[m.grupo_material_id] = (c[m.grupo_material_id] || 0) + 1; });
  let best: string | null = null, bn = -1;
  for (const k in c) { if (c[k] > bn) { bn = c[k]; best = k; } }
  return best;
}
async function proxCodigo(db: any, grupoId: string) {
  const { data: g } = await db.from('grupos_materiais').select('sigla').eq('id', grupoId).maybeSingle();
  const sigla = (g && g.sigla) || 'GER';
  const { data: mx } = await db.from('materiais').select('seq_grupo').eq('grupo_material_id', grupoId).not('seq_grupo', 'is', null).order('seq_grupo', { ascending: false }).limit(1).maybeSingle();
  const seq = ((mx && mx.seq_grupo) || 0) + 1;
  return { codigo: sigla + '-' + String(seq).padStart(3, '0'), seq };
}

async function ensureAvulsos(db: any, estId: string) {
  const { data } = await db.from('locais').select('id,numero,qr_code,tipo,categoria,modo,uso,nome').eq('parent_id', estId).eq('numero', 'AV').eq('modo', 'avulso').is('deleted_at', null).limit(1).maybeSingle();
  if (data) return data;
  const qr = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const { data: ins } = await db.from('locais').insert({ nome: 'AV . A definir', tipo: 'bag', parent_id: estId, numero: 'AV', categoria: null, modo: 'avulso', qr_code: qr, ativo: true }).select('id,numero,qr_code,tipo,categoria,modo,uso,nome').single();
  return ins;
}

async function itensDoCompartimento(db: any, c: any) {
  if (c.modo === 'avulso') {
    const { data: sal } = await db.from('saldos').select('material_id,quantidade').eq('local_id', c.id);
    const { data: uni } = await db.from('unidades').select('material_id').eq('local_id', c.id).is('deleted_at', null);
    const ids = new Set<string>();
    (sal || []).forEach((s: any) => { if (Number(s.quantidade) > 0) ids.add(s.material_id); });
    (uni || []).forEach((u: any) => ids.add(u.material_id));
    if (!ids.size) return [];
    const { data } = await db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').in('id', Array.from(ids)).is('deleted_at', null).order('descricao_padronizada');
    return (data || []).map((m: any) => ({ ...m, uso: null }));
  }
  if (c.modo === 'hierarquia') {
    let q = db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').eq('grupo_material_id', c.grupo_material_id).is('deleted_at', null);
    if (c.subgrupo) q = q.eq('subgrupo', c.subgrupo);
    const { data } = await q.order('subgrupo').order('descricao_padronizada');
    return (data || []).map((m: any) => ({ ...m, uso: null }));
  }
  const cat = c.categoria || 'ferramenta';
  if (cat === 'epi') {
    const alvo = c.uso || 'comum';
    const { data } = await db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo,epi_detalhe(uso)').eq('categoria', 'epi').is('deleted_at', null).order('subgrupo').order('descricao_padronizada');
    return (data || []).filter((m: any) => ((m.epi_detalhe && m.epi_detalhe.uso) || 'comum') === alvo)
      .map((m: any) => ({ id: m.id, codigo_interno: m.codigo_interno, categoria: m.categoria, descricao_padronizada: m.descricao_padronizada, marca: m.marca, unidade: m.unidade, subgrupo: m.subgrupo, uso: (m.epi_detalhe && m.epi_detalhe.uso) || 'comum' }));
  }
  const { data } = await db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').eq('categoria', cat).is('deleted_at', null).order('subgrupo').order('descricao_padronizada');
  return (data || []).map((m: any) => ({ ...m, uso: null }));
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const url = new URL(req.url);
  if (!(await autorizado(req))) return json({ error: 'entre com o seu login do eX Controller' }, 401);
  const db = sb();
  try {
    if (req.method === 'GET') {
      const action = url.searchParams.get('action') || 'estrutura';
      if (action === 'estrutura') {
        const nome = (url.searchParams.get('estoque') || 'Almox. Móvel · Frente 1').trim();
        const est = await ensureEstoque(db, nome);
        await ensureAvulsos(db, est.id);
        const { data: comps } = await db.from('locais').select('id,numero,qr_code,tipo,categoria,modo,uso,nome,grupo_material_id,subgrupo,grupos_materiais(nome)').eq('parent_id', est.id).in('tipo', TIPOS).is('deleted_at', null).order('numero');
        const ids = (comps || []).map((b: any) => b.id);
        const counts: Record<string, number> = {};
        if (ids.length) { const { data: sal } = await db.from('saldos').select('local_id,quantidade').in('local_id', ids); (sal || []).forEach((s: any) => { if (Number(s.quantidade) > 0) counts[s.local_id] = (counts[s.local_id] || 0) + 1; }); }
        const bl = (comps || []).map((b: any) => {
          const modo = b.modo || (b.tipo === 'bolsa' ? 'hierarquia' : 'demanda');
          const cat = b.categoria || (modo === 'hierarquia' ? 'material' : (modo === 'avulso' ? null : 'ferramenta'));
          const rot = rotuloDe(b, modo, cat || '');
          return { id: b.id, numero: b.numero, qr: b.qr_code, tipo: b.tipo, modo, categoria: cat, uso: b.uso, nome: b.nome, rotulo: rot, grupo_id: b.grupo_material_id, grupo: b.grupos_materiais && b.grupos_materiais.nome, subgrupo: b.subgrupo, itens_com_saldo: counts[b.id] || 0 };
        });
        const { data: mats } = await db.from('materiais').select('grupo_material_id,subgrupo,grupos_materiais(nome)').eq('categoria', 'material').is('deleted_at', null);
        const gmap: Record<string, any> = {};
        (mats || []).forEach((m: any) => { const gid = m.grupo_material_id; if (!gid) return; if (!gmap[gid]) gmap[gid] = { id: gid, nome: (m.grupos_materiais && m.grupos_materiais.nome) || '(sem grupo)', subs: new Set() }; if (m.subgrupo) gmap[gid].subs.add(m.subgrupo); });
        const grupos = Object.values(gmap).map((g: any) => ({ id: g.id, nome: g.nome, subgrupos: Array.from(g.subs).sort() })).sort((a: any, b: any) => a.nome.localeCompare(b.nome));
        return json({ estoque: est, compartimentos: bl, bolsas: bl, grupos });
      }
      if (action === 'bolsa' || action === 'compartimento') {
        const qr = url.searchParams.get('b') || '';
        const { data: b } = await db.from('locais').select('id,numero,qr_code,tipo,categoria,modo,uso,nome,grupo_material_id,subgrupo,parent_id,grupos_materiais(nome)').eq('qr_code', qr).in('tipo', TIPOS).is('deleted_at', null).limit(1).maybeSingle();
        if (!b) return json({ error: 'compartimento nao encontrado' }, 404);
        const modo = b.modo || (b.tipo === 'bolsa' ? 'hierarquia' : 'demanda');
        const cat = b.categoria || (modo === 'hierarquia' ? 'material' : (modo === 'avulso' ? null : 'ferramenta'));
        const { data: est } = await db.from('locais').select('id,nome').eq('id', b.parent_id).maybeSingle();
        const itens = await itensDoCompartimento(db, { id: b.id, modo, categoria: cat, uso: b.uso, grupo_material_id: b.grupo_material_id, subgrupo: b.subgrupo });
        const { data: sal } = await db.from('saldos').select('material_id,quantidade').eq('local_id', b.id);
        const smap: Record<string, number> = {}; (sal || []).forEach((s: any) => smap[s.material_id] = Number(s.quantidade));
        const { data: uns } = await db.from('unidades').select('material_id,serial,patrimonio,estado').eq('local_id', b.id).is('deleted_at', null);
        const umap: Record<string, any[]> = {}; (uns || []).forEach((u: any) => { (umap[u.material_id] = umap[u.material_id] || []).push({ serial: u.serial, patrimonio: u.patrimonio, estado: u.estado }); });
        const list = (itens || []).map((m: any) => ({ id: m.id, codigo: m.codigo_interno, categoria: m.categoria || 'material', descricao: m.descricao_padronizada, marca: m.marca, unidade: m.unidade, subgrupo: m.subgrupo, uso: m.uso, saldo: smap[m.id] || 0, unidades: umap[m.id] || [] }));
        const rot = rotuloDe(b, modo, cat || '');
        return json({ bolsa: { id: b.id, numero: b.numero, qr: b.qr_code, tipo: b.tipo, modo, categoria: cat, uso: b.uso, nome: b.nome, rotulo: rot, grupo_id: b.grupo_material_id, grupo: b.grupos_materiais && b.grupos_materiais.nome, subgrupo: b.subgrupo, estoque: est && est.nome, estoque_id: est && est.id }, itens: list });
      }
      if (action === 'buscar') {
        const norm = (s: any) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const terms = norm(url.searchParams.get('q') || '').split(/\s+/).filter(Boolean);
        const { data } = await db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').is('deleted_at', null).order('descricao_padronizada').limit(400);
        let res = data || [];
        if (terms.length) res = res.filter((m: any) => { const hay = norm([m.descricao_padronizada, m.codigo_interno, m.marca, m.subgrupo].join(' ')); return terms.every((t: string) => hay.indexOf(t) >= 0); });
        return json({ itens: res.slice(0, 40).map((m: any) => ({ id: m.id, codigo: m.codigo_interno, categoria: m.categoria || 'material', descricao: m.descricao_padronizada, marca: m.marca, unidade: m.unidade, subgrupo: m.subgrupo })) });
      }
      return json({ error: 'acao GET invalida' }, 400);
    }
    if (req.method === 'POST') {
      const body = await req.json();
      const action = body.action || 'salvar';
      if (action === 'criar_bolsa' || action === 'criar_compartimento') {
        const nome = String(body.estoque || '').trim(); if (!nome) return json({ error: 'informe o almoxarifado' }, 400);
        const tipo = TIPOS.includes(body.tipo) ? body.tipo : 'bolsa';
        const modo = body.modo || modoDe(body.categoria || (body.grupo_material_id ? 'material' : 'ferramenta'));
        let categoria: string | null = body.categoria || (body.grupo_material_id ? 'material' : 'ferramenta');
        const est = await ensureEstoque(db, nome);
        let grupo_id: string | null = null, sub: string | null = null, uso: string | null = null, rot = '';
        if (modo === 'avulso') {
          categoria = null;
          rot = String(body.nome || '').trim() || 'Bag';
        } else if (modo === 'hierarquia') {
          grupo_id = body.grupo_material_id; if (!grupo_id) return json({ error: 'informe o grupo' }, 400);
          sub = body.subgrupo || null;
          const { data: existentes } = await db.from('locais').select('id,subgrupo').eq('parent_id', est.id).in('tipo', TIPOS).eq('grupo_material_id', grupo_id).is('deleted_at', null);
          const dup = (existentes || []).find((x: any) => (x.subgrupo || null) === (sub || null));
          if (dup) return json({ error: 'ja existe um compartimento para esse grupo+subgrupo' }, 409);
          const { data: g } = await db.from('grupos_materiais').select('nome').eq('id', grupo_id).maybeSingle();
          rot = ((g && g.nome) || '') + (sub ? ' / ' + sub : '');
        } else {
          if (categoria === 'epi') uso = body.uso === 'individual' ? 'individual' : 'comum';
          rot = String(body.nome || '').trim() || (categoria === 'ferramenta' ? 'Ferramentas' : (uso === 'individual' ? 'EPI reposicao' : 'EPI uso comum'));
        }
        let numero: string;
        if (modo === 'avulso') {
          const { count: avn } = await db.from('locais').select('id', { count: 'exact', head: true }).eq('parent_id', est.id).eq('modo', 'avulso').is('deleted_at', null);
          numero = (avn || 0) < 1 ? 'AV' : 'AV-' + String((avn || 0) + 1).padStart(2, '0');
        } else {
          const { count } = await db.from('locais').select('id', { count: 'exact', head: true }).eq('parent_id', est.id).eq('tipo', tipo).neq('modo', 'avulso').is('deleted_at', null);
          numero = (PFX[tipo] || 'B') + '-' + String((count || 0) + 1).padStart(2, '0');
        }
        const qr = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
        const { data: ins, error } = await db.from('locais').insert({ nome: numero + ' . ' + rot, tipo, parent_id: est.id, numero, categoria, modo, uso, grupo_material_id: grupo_id, subgrupo: sub, qr_code: qr, ativo: true }).select('id,numero,qr_code,tipo,categoria,modo,uso').single();
        if (error) throw error;
        return json({ ok: true, bolsa: { id: ins.id, numero: ins.numero, qr: ins.qr_code }, compartimento: { id: ins.id, numero: ins.numero, qr: ins.qr_code, tipo: ins.tipo, categoria: ins.categoria, modo: ins.modo, uso: ins.uso, rotulo: rot } });
      }
      if (action === 'cadastrar_material') {
        const row: any = { descricao_padronizada: String(body.descricao || '').trim() || null, subgrupo: body.subgrupo || null, categoria: body.categoria || 'material', marca: body.marca || null, modelo: body.modelo || null, unidade: body.unidade || 'UND', codigo_barras: body.codigo_barras || null };
        if (!row.descricao_padronizada) return json({ error: 'informe a descricao' }, 400);
        {
          const { data: dup } = await db.from('materiais').select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').ilike('descricao_padronizada', row.descricao_padronizada).is('deleted_at', null).limit(1).maybeSingle();
          if (dup) return json({ ok: true, reaproveitado: true, material: { id: dup.id, codigo: dup.codigo_interno, categoria: dup.categoria, descricao: dup.descricao_padronizada, marca: dup.marca, unidade: dup.unidade, subgrupo: dup.subgrupo, saldo: 0 } });
        }
        const grupoId = await resolveGrupo(db, body.grupo_material_id || null, row.categoria);
        row.grupo_material_id = grupoId;
        if (grupoId) { const cg = await proxCodigo(db, grupoId); row.codigo_interno = cg.codigo; row.seq_grupo = cg.seq; }
        const { data: emp } = await db.from('materiais').select('empresa_id').is('deleted_at', null).not('empresa_id', 'is', null).limit(1).maybeSingle();
        if (emp) row.empresa_id = emp.empresa_id;
        const { data: m, error } = await db.from('materiais').insert(row).select('id,codigo_interno,categoria,descricao_padronizada,marca,unidade,subgrupo').single();
        if (error) throw error;
        if (row.categoria === 'epi' || row.categoria === 'uniforme') {
          const uso = body.uso === 'individual' ? 'individual' : 'comum';
          await db.from('epi_detalhe').upsert({ material_id: m.id, uso, ca: body.ca || null, validade_ca: toISO(body.validade_ca), tamanho: body.tamanho || null, reaproveitavel: true, is_uniforme: row.categoria === 'uniforme' }, { onConflict: 'material_id' });
        }
        return json({ ok: true, material: { id: m.id, codigo: m.codigo_interno, categoria: m.categoria, descricao: m.descricao_padronizada, marca: m.marca, unidade: m.unidade, subgrupo: m.subgrupo, saldo: 0 } });
      }
      if (action === 'foto') {
        const b64 = String(body.base64 || ''); if (!b64) return json({ error: 'sem imagem' }, 400);
        if (b64.length > 8_000_000) return json({ error: 'imagem grande demais' }, 413);
        const bin = Uint8Array.from(atob(b64.replace(/^data:[^,]+,/, '')), (c) => c.charCodeAt(0));
        const pasta = String(body.pasta || 'geral').replace(/[^A-Za-z0-9._\-]/g, '_').slice(0, 60) || 'geral';
        const path = 'campo/' + pasta + '/' + Date.now() + '.jpg';
        const up = await db.storage.from('anexos').upload(path, bin, { contentType: 'image/jpeg', upsert: true });
        if (up.error) throw up.error;
        const sg = await db.storage.from('anexos').createSignedUrl(path, 60 * 60 * 24 * 365);
        return json({ ok: true, path, url: sg.data && sg.data.signedUrl });
      }
      if (action === 'salvar') {
        const bolsaId = body.bolsa_id; const qr = body.b;
        let bId = bolsaId;
        if (!bId && qr) { const { data: bb } = await db.from('locais').select('id').eq('qr_code', qr).in('tipo', TIPOS).maybeSingle(); bId = bb && bb.id; }
        if (!bId) return json({ error: 'compartimento nao informado' }, 400);
        const { data: comp } = await db.from('locais').select('id,categoria,modo,uso').eq('id', bId).maybeSingle();
        const compUso = (comp && comp.uso) || 'comum';
        const itens = Array.isArray(body.itens) ? body.itens : [];
        let grav = 0, un = 0, uni = 0;
        for (const it of itens) {
          const q = Number(it.quantidade); if (!it.material_id || !(q > 0)) continue;
          const { data: prev } = await db.from('saldos').select('quantidade').eq('material_id', it.material_id).eq('local_id', bId).maybeSingle();
          const antigo = prev ? Number(prev.quantidade) : 0;
          await db.from('saldos').upsert({ material_id: it.material_id, local_id: bId, quantidade: q }, { onConflict: 'material_id,local_id' });
          const delta = q - antigo;
          if (delta !== 0) {
            const obsx = 'contagem de campo (compartimento)' + (it.obs ? ' ' + String(it.obs).slice(0, 120) : '');
            await db.from('movimentacoes').insert({ tipo: 'ajuste', material_id: it.material_id, quantidade: Math.abs(delta), local_destino_id: bId, obs: obsx, anexo_url: it.foto || null, data: new Date().toISOString() });
          }
          const iso = toISO(it.validade_ca);
          if (it.ca || iso || it.tamanho) {
            try {
              const patch: any = {};
              if (it.ca) patch.ca = it.ca;
              if (iso) patch.validade_ca = iso;
              if (it.tamanho) patch.tamanho = it.tamanho;
              const { data: ex } = await db.from('epi_detalhe').select('material_id').eq('material_id', it.material_id).maybeSingle();
              if (ex) { if (Object.keys(patch).length) await db.from('epi_detalhe').update(patch).eq('material_id', it.material_id); }
              else await db.from('epi_detalhe').insert({ material_id: it.material_id, uso: compUso, reaproveitavel: true, is_uniforme: false, ...patch });
            } catch (_e) { /* ignora */ }
          }
          if (Array.isArray(it.unidades) && it.unidades.length) {
            for (const u of it.unidades) {
              try {
                const serial = (u.serial || '').trim() || null;
                if (serial) {
                  const { data: exu } = await db.from('unidades').select('id').eq('material_id', it.material_id).eq('local_id', bId).eq('serial', serial).is('deleted_at', null).maybeSingle();
                  if (exu) await db.from('unidades').update({ patrimonio: u.patrimonio || null, estado: u.estado || 'bom' }).eq('id', exu.id);
                  else { await db.from('unidades').insert({ material_id: it.material_id, serial: serial, patrimonio: u.patrimonio || null, estado: u.estado || 'bom', situacao: 'disponivel', local_id: bId, ativo: true }); uni++; }
                } else {
                  await db.from('unidades').insert({ material_id: it.material_id, serial: null, patrimonio: u.patrimonio || null, estado: u.estado || 'bom', situacao: 'disponivel', local_id: bId, ativo: true }); uni++;
                }
              } catch (_e) { /* ignora unidade invalida */ }
            }
          }
          grav++; un += q;
        }
        return json({ ok: true, itens: grav, unidades_saldo: un, unidades_serie: uni });
      }
      if (action === 'editar_compartimento') {
        const id = body.id; if (!id) return json({ error: 'informe o compartimento' }, 400);
        const { data: c } = await db.from('locais').select('id,numero').eq('id', id).in('tipo', TIPOS).is('deleted_at', null).maybeSingle();
        if (!c) return json({ error: 'compartimento nao encontrado' }, 404);
        const patch: any = {};
        if (TIPOS.includes(body.tipo)) patch.tipo = body.tipo;
        const rot = String(body.rotulo || '').trim();
        if (rot) patch.nome = c.numero + ' . ' + rot;
        if (!Object.keys(patch).length) return json({ error: 'nada para alterar' }, 400);
        const { error } = await db.from('locais').update(patch).eq('id', id);
        if (error) throw error;
        return json({ ok: true });
      }
      if (action === 'remover_compartimento') {
        const id = body.id; if (!id) return json({ error: 'informe o compartimento' }, 400);
        const { data: c } = await db.from('locais').select('id,modo').eq('id', id).in('tipo', TIPOS).is('deleted_at', null).maybeSingle();
        if (!c) return json({ error: 'compartimento nao encontrado' }, 404);
        if (c.modo === 'avulso') return json({ error: 'A bag A definir e do sistema e nao pode ser removida.' }, 409);
        const { data: sal } = await db.from('saldos').select('material_id,quantidade').eq('local_id', id);
        const comSaldo = (sal || []).filter((s: any) => Number(s.quantidade) > 0);
        if (comSaldo.length) return json({ error: 'Este compartimento tem ' + comSaldo.length + ' item(ns) com saldo. Esvazie ou transfira antes de remover.' }, 409);
        const { data: un } = await db.from('unidades').select('id').eq('local_id', id).is('deleted_at', null).limit(1);
        if (un && un.length) return json({ error: 'Ha unidades (ferramentas) neste compartimento. Remova antes.' }, 409);
        await db.from('saldos').delete().eq('local_id', id);
        await db.from('locais').update({ deleted_at: new Date().toISOString(), ativo: false }).eq('id', id);
        return json({ ok: true });
      }
      if (action === 'atribuir_compartimento') {
        const origemQr = body.origem_qr || body.b; const destinoQr = body.destino_qr; const matId = body.material_id;
        if (!origemQr || !destinoQr || !matId) return json({ error: 'faltam dados' }, 400);
        const { data: o } = await db.from('locais').select('id').eq('qr_code', origemQr).in('tipo', TIPOS).is('deleted_at', null).maybeSingle();
        const { data: d } = await db.from('locais').select('id,grupo_material_id,subgrupo,modo').eq('qr_code', destinoQr).in('tipo', TIPOS).is('deleted_at', null).maybeSingle();
        if (!o || !d) return json({ error: 'compartimento nao encontrado' }, 404);
        const { data: so } = await db.from('saldos').select('quantidade').eq('material_id', matId).eq('local_id', o.id).maybeSingle();
        const qtd = so ? Number(so.quantidade) : 0;
        const { data: uo } = await db.from('unidades').select('id').eq('material_id', matId).eq('local_id', o.id).is('deleted_at', null);
        if (qtd <= 0 && !(uo && uo.length)) return json({ error: 'nao ha saldo para atribuir' }, 400);
        if (qtd > 0) {
          const { data: sd } = await db.from('saldos').select('quantidade').eq('material_id', matId).eq('local_id', d.id).maybeSingle();
          const novo = (sd ? Number(sd.quantidade) : 0) + qtd;
          await db.from('saldos').upsert({ material_id: matId, local_id: d.id, quantidade: novo }, { onConflict: 'material_id,local_id' });
          await db.from('saldos').delete().eq('material_id', matId).eq('local_id', o.id);
        }
        if (uo && uo.length) await db.from('unidades').update({ local_id: d.id }).eq('material_id', matId).eq('local_id', o.id).is('deleted_at', null);
        if (d.modo === 'hierarquia' && d.grupo_material_id) { await db.from('materiais').update({ grupo_material_id: d.grupo_material_id, subgrupo: d.subgrupo || null }).eq('id', matId); }
        await db.from('movimentacoes').insert({ tipo: 'transferencia', material_id: matId, quantidade: qtd || (uo ? uo.length : 0), local_origem_id: o.id, local_destino_id: d.id, obs: 'atribuir compartimento (campo)', data: new Date().toISOString() });
        return json({ ok: true, quantidade: qtd });
      }
      return json({ error: 'acao POST invalida' }, 400);
    }
    return new Response('method not allowed', { status: 405, headers: cors });
  } catch (e: any) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
});
