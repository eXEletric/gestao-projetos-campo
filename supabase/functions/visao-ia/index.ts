// eX · visão por IA (reconhece o item pela foto, na Entrada de Campo).
// 16/12/2026: acesso pelo login do eX Controller (Bearer JWT) + perfil ativo. A senha fixa foi removida.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const MODEL = 'claude-haiku-4-5';
const TIPOS = ['bolsa', 'caixa', 'bag'];
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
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

async function candidatosDoCompartimento(db: any, qr: string) {
  const { data: bo } = await db.from('locais').select('grupo_material_id,subgrupo,categoria,modo,uso,tipo,grupos_materiais(nome)').eq('qr_code', qr).in('tipo', TIPOS).is('deleted_at', null).maybeSingle();
  if (!bo) return { ctx: '', candidatos: [] as any[] };
  const modo = bo.modo || (bo.tipo === 'bolsa' ? 'hierarquia' : 'demanda');
  const cols = 'id,descricao_padronizada,marca,categoria';
  if (modo === 'hierarquia' && bo.grupo_material_id) {
    const g = (bo as any).grupos_materiais?.nome || '';
    let q = db.from('materiais').select(cols).eq('grupo_material_id', bo.grupo_material_id).is('deleted_at', null);
    if (bo.subgrupo) q = q.eq('subgrupo', bo.subgrupo);
    const { data } = await q.order('descricao_padronizada');
    return { ctx: 'Grupo: ' + g + (bo.subgrupo ? ' / Subgrupo: ' + bo.subgrupo : ''), candidatos: data || [] };
  }
  if (modo === 'demanda') {
    const cat = bo.categoria || 'ferramenta';
    const nm: Record<string, string> = { ferramenta: 'Ferramentas', epi: 'EPIs', consumivel: 'Consumíveis', uniforme: 'Uniformes', material: 'Materiais' };
    const { data } = await db.from('materiais').select(cols).eq('categoria', cat).is('deleted_at', null).order('descricao_padronizada');
    return { ctx: 'Natureza: ' + (nm[cat] || cat), candidatos: data || [] };
  }
  return { ctx: 'Sem lista fixa (compartimento "A definir"). Leia a etiqueta e descreva o item.', candidatos: [] };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (!(await autorizado(req))) return json({ error: 'entre com o seu login do eX Controller' }, 401);
  const KEY = (Deno.env.get('ANTHROPIC_API_KEY') || '').trim();
  if (!KEY) return json({ error: 'sem_chave', configurar: true, msg: 'Falta o secret ANTHROPIC_API_KEY no Supabase.' });
  try {
    const body = await req.json();
    const b64raw = String(body.imagem_base64 || '');
    if (!b64raw) return json({ error: 'sem imagem' }, 400);
    if (b64raw.length > 8_000_000) return json({ error: 'imagem grande demais' }, 413);
    const b64 = b64raw.replace(/^data:[^,]+,/, '');
    const db = sb();
    let candidatos: any[] = [];
    let ctx = '';
    if (body.b) { const r = await candidatosDoCompartimento(db, body.b); ctx = r.ctx; candidatos = r.candidatos; }
    const lista = candidatos.map((c: any, i: number) => i + ': ' + c.descricao_padronizada + (c.marca ? ' (' + c.marca + ')' : '')).join('\n');
    const prompt = 'Voce ajuda a catalogar itens de um almoxarifado eletrico a partir de uma foto. ' + (ctx ? ('Contexto -> ' + ctx + '. ') : '') +
      'Candidatos do catalogo (indice: descricao):\n' + (lista || '(nenhum candidato listado)') + '\n\n' +
      'Olhe a imagem e responda SOMENTE com JSON valido, sem texto fora do JSON, no formato: ' +
      '{"match_index": <indice do candidato que aparece na foto, ou -1 se for item novo/nao listado>, "confianca": <0-100>, "novo": <true se nao for nenhum candidato>, "campos": {"descricao": "", "marca": "", "modelo": "", "ca": "", "validade": "dd/mm/aaaa", "tamanho": "", "categoria": "material"}}. ' +
      'Classifique a categoria pelo que a foto mostra: "ferramenta" (alicate, chave, furadeira, instrumento de medicao), "epi" (capacete, luva, oculos, bota, protetor auricular/facial - equipamento de protecao individual), "uniforme" (vestuario/roupa de trabalho), "consumivel" (fita, abracadeira, item de uso unico) ou "material" (o resto: cabos, disjuntores, conectores, eletroduto, tomada, contator...). ' +
      'Preencha em campos apenas o que estiver legivel na etiqueta/placa (CA, validade, tamanho, marca, modelo) e sempre uma descricao curta do item. Deixe "" quando nao souber, MAS categoria sempre preencha com um dos 5 valores.';
    const air = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model: MODEL, max_tokens: 1024, messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64 } }, { type: 'text', text: prompt }] }] }),
    });
    const aj = await air.json();
    if (aj.error) return json({ error: 'ia: ' + (aj.error.message || JSON.stringify(aj.error)) }, 502);
    if (aj.stop_reason === 'refusal') return json({ error: 'ia recusou a imagem' }, 502);
    const txt = (aj.content || []).filter((c: any) => c.type === 'text').map((c: any) => c.text).join('');
    const m = txt.match(/\{[\s\S]*\}/);
    if (!m) return json({ error: 'ia sem json', raw: txt.slice(0, 300) }, 502);
    const out = JSON.parse(m[0]);
    let material = null;
    if (typeof out.match_index === 'number' && out.match_index >= 0 && candidatos[out.match_index]) {
      const c = candidatos[out.match_index];
      material = { id: c.id, descricao: c.descricao_padronizada, marca: c.marca, categoria: c.categoria };
    }
    return json({ ok: true, novo: !!out.novo && !material, confianca: out.confianca || 0, material, campos: out.campos || {} });
  } catch (e: any) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
});
