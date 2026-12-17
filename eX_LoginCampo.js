/* eX · login das telas de campo (Bolsas, Entrada de Campo) — 16/12/2026
   Usa o mesmo login do eX Controller. Se a pessoa já entrou no eX Controller neste aparelho, entra direto.
   Uso: CAMPO.pronto(function(){ ...inicia a tela... });  CAMPO.fetch(url, opt) no lugar de fetch.          */
(function(){
  var SB_URL='https://djguxdgaobtminatxkdr.supabase.co';
  var SB_KEY='sb_publishable_ERMLJI78W6ps_5Ppi9V0hg_OCAZwoIf';
  var SB=window.supabase.createClient(SB_URL,SB_KEY);
  function esc(s){return (s==null?'':String(s)).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  var css='#cxl{position:fixed;inset:0;z-index:9999;background:#faf9f5;display:flex;align-items:center;justify-content:center;padding:18px;font-family:-apple-system,"Segoe UI",Roboto,sans-serif}'
   +'#cxl .c{background:#fff;border:1px solid rgba(0,0,0,.12);border-radius:16px;padding:22px 18px;width:100%;max-width:380px;box-shadow:0 8px 28px rgba(0,0,0,.07)}'
   +'#cxl h1{font-size:20px;margin:0 0 4px}#cxl p{font-size:14px;color:#5f5e5a;margin:0 0 14px}'
   +'#cxl label{display:block;font-size:13px;font-weight:600;color:#5f5e5a;margin:10px 0 5px}'
   +'#cxl input{width:100%;box-sizing:border-box;font-size:17px;padding:12px;border:1.5px solid rgba(0,0,0,.22);border-radius:10px}'
   +'#cxl button{width:100%;margin-top:16px;font-size:17px;font-weight:700;padding:13px;border:none;border-radius:11px;background:#533ab7;color:#fff}'
   +'#cxl .e{margin-top:10px;font-size:14px;color:#a32d2d;min-height:18px}#cxl .h{font-size:12.5px;color:#888780;margin-top:10px}';
  function tela(msg){
    if(!document.getElementById('cxl-st')){ var st=document.createElement('style'); st.id='cxl-st'; st.textContent=css; document.head.appendChild(st); }
    var d=document.getElementById('cxl'); if(!d){ d=document.createElement('div'); d.id='cxl'; document.body.appendChild(d); }
    d.innerHTML='<div class="c"><h1>Entrar</h1><p>Use o mesmo e-mail e senha do eX Controller.</p>'
      +'<label for="cxl-e">E-mail</label><input id="cxl-e" type="email" autocomplete="username">'
      +'<label for="cxl-s">Senha</label><input id="cxl-s" type="password" autocomplete="current-password">'
      +'<button id="cxl-b">Entrar</button><div class="e" id="cxl-m">'+esc(msg||'')+'</div>'
      +'<div class="h">Ainda não tem acesso? Peça ao escritório da eX.</div></div>';
    document.getElementById('cxl-b').onclick=entrar;
    document.getElementById('cxl-s').onkeydown=function(ev){ if(ev.key==='Enter') entrar(); };
  }
  var cbs=[];
  function liberar(){ var d=document.getElementById('cxl'); if(d) d.remove(); var l=cbs; cbs=[]; l.forEach(function(f){ try{f();}catch(e){console.error(e);} }); }
  function entrar(){
    var e=document.getElementById('cxl-e').value.trim(), s=document.getElementById('cxl-s').value, m=document.getElementById('cxl-m'), b=document.getElementById('cxl-b');
    if(!e||!s){ m.textContent='Preencha e-mail e senha.'; return; }
    b.disabled=true; b.textContent='Entrando…';
    SB.auth.signInWithPassword({email:e,password:s}).then(function(r){
      if(r.error){ m.textContent='E-mail ou senha incorretos.'; b.disabled=false; b.textContent='Entrar'; return; }
      liberar();
    });
  }
  function token(){ return SB.auth.getSession().then(function(r){ return r.data&&r.data.session&&r.data.session.access_token; }); }
  window.CAMPO={
    sb:SB,
    pronto:function(f){ cbs.push(f); token().then(function(t){ if(t) liberar(); else tela(''); }); },
    fetch:function(url,opt){
      opt=opt||{};
      return token().then(function(t){
        if(!t){ tela('Sua sessão expirou. Entre de novo.'); return Promise.reject(new Error('sessão expirada — entre de novo')); }
        opt.headers=Object.assign({},opt.headers||{},{'Authorization':'Bearer '+t,'apikey':SB_KEY});
        return fetch(url,opt).then(function(r){
          if(r.status===401){ return r.json().catch(function(){return {};}).then(function(j){ tela(j.error||'Entre de novo.'); throw new Error(j.error||'sem acesso'); }); }
          return r;
        });
      });
    },
    sair:function(){ SB.auth.signOut().then(function(){ location.reload(); }); }
  };
})();
