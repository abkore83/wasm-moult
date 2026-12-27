/* Moult 2: lets a running WebAssembly program give memory back, without losing a write.
   const {install} = require('./lib.js'); const moult = install();   // before the wasm is loaded
   ... load any wasm package as usual ...
   await moult.shed();      // now: {moved, reason, returned, pause, ...}
   moult.auto();            // or by itself, when the program is idle and it is worth it */
(function(root,f){ if(typeof module==='object'&&module.exports) module.exports=f(); else root.Moult=f(); })
(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
/*CORE-START*/
const PAGE=4096, WPAGE=65536;
class Refuse extends Error{ constructor(m){super(m);this.name='MoultRefused';} }

/* ---- 1. small binary rewrite: memory and tables become imports, hidden mutable
   globals become exports, the start function becomes an ordinary export. No index moves. */
function leb(n){ const o=[]; n>>>=0; do{ let b=n&127; n>>>=7; if(n) b|=128; o.push(b);}while(n); return o; }
function str(s){ const b=Array.from(new TextEncoder().encode(s)); return [...leb(b.length),...b]; }
function rewrite(bytes){
  const u=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes.buffer||bytes,bytes.byteOffset||0,bytes.byteLength);
  if(u[0]!==0||u[1]!==0x61||u[2]!==0x73||u[3]!==0x6d) throw new Refuse('not a wasm file');
  let p=8; const dec=new TextDecoder();
  const U=()=>{ let r=0,s=0,b; do{ b=u[p++]; r+=(b&127)*2**s; s+=7; }while(b&128); return r; };
  const S=()=>{ while(u[p++]&128); };
  const name=()=>{ const n=U(); const s=dec.decode(u.subarray(p,p+n)); p+=n; return s; };
  const limits=()=>{ const f=u[p++]; const min=U(); const max=f&1?U():undefined; return {shared:!!(f&2),is64:!!(f&4),min,max}; };
  const reftype=()=>{ const t=u[p++]; if(t===0x63||t===0x64) S(); return t; };
  const constExpr=()=>{ let v=null,n=0; for(;;){ const op=u[p++]; if(op===0x0b) return n===1?v:null; n++;
    if(op===0x41){ const a=p; let r=0,s=0,b; do{ b=u[p++]; r|=(b&127)<<s; s+=7; }while(b&128); if(s<32&&(b&64)) r|=-1<<s; v=r>>>0; }
    else if(op===0x42) S(); else if(op===0x43) p+=4; else if(op===0x44) p+=8;
    else if(op===0x23||op===0xd2){ U(); v=null; } else if(op===0xd0) S();
    else if([0x6a,0x6b,0x6c,0x7c,0x7d,0x7e].includes(op)){} else throw new Refuse('unusual start value 0x'+op.toString(16)); } };
  const secs=[]; while(p<u.length){ const id=u[p++]; const n=U(); secs.push({id,a:p,b:p+n}); p+=n; }
  const at=id=>secs.find(s=>s.id===id);
  const info={memImport:null,mem:null,tables:[],tags:[],globals:[],start:false,dataTop:0,exports:0};
  let nGlobalImp=0,nMemImp=0;
  if(at(2)){ p=at(2).a; for(let n=U();n--;){ const m=name(),f=name(),k=u[p++];
    if(k===0) U(); else if(k===1){ const t=reftype(); limits(); info.tables.push({t,imp:[m,f]}); }
    else if(k===2){ info.mem=limits(); info.memImport=[m,f]; nMemImp++; }
    else if(k===3){ reftype(); p++; nGlobalImp++; } else if(k===4){ p++; U(); } else throw new Refuse('unknown import'); } }
  const extra=[]; // new import entries
  if(at(4)){ p=at(4).a; for(let n=U(),i=0;i<n;i++){ if(u[p]===0x40) throw new Refuse('unusual table'); const a=p; const t=reftype(); const l=limits();
    info.tables.push({t,min:l.min,max:l.max}); extra.push([...str('moult'),...str('t'+(info.tables.length-1)),1,...u.subarray(a,p)]); } }
  if(at(5)){ p=at(5).a; const n=U(); if(n+nMemImp>1) throw new Refuse('more than one memory'); if(n){ const a=p; info.mem=limits();
    extra.push([...str('moult'),...str('m'),2,...u.subarray(a,p)]); } }
  if(!info.mem&&!info.tables.some(t=>t.imp)) throw new Refuse('has no memory');
  if(!info.mem) info.mem={none:true};
  if(info.mem.shared) throw new Refuse('uses threads (shared memory)');
  if(info.mem.is64) throw new Refuse('uses 64-bit memory');
  // exception tags must stay the very same object, or JS would no longer recognise the program's exceptions
  if(at(13)){ const types=[]; p=at(1).a; for(let n=U();n--;){ if(u[p++]!==0x60) throw new Refuse('uses garbage-collected types'); const a=[]; for(let k=U();k--;) a.push(reftype()); for(let k=U();k--;) reftype(); types.push(a); }
    const N={0x7f:'i32',0x7e:'i64',0x7d:'f32',0x7c:'f64',0x7b:'v128',0x70:'anyfunc',0x6f:'externref'};
    p=at(13).a; for(let n=U(),i=0;i<n;i++){ const a=p; p++; const t=U(); const ps=types[t].map(x=>N[x]); if(ps.includes(undefined)) throw new Refuse('unusual exception type');
      info.tags.push(ps); extra.push([...str('moult'),...str('e'+i),4,...u.subarray(a,p)]); } }
  if(at(6)){ p=at(6).a; for(let n=U(),i=0;i<n;i++){ const t=reftype(); const mut=u[p++]; constExpr();
    if(mut){ if(t===0x7b) throw new Refuse('keeps a 128-bit value in a hidden global'); info.globals.push(nGlobalImp+i); } } }
  let expBody=[],nExp=0;
  if(at(7)){ p=at(7).a; nExp=U(); expBody=u.subarray(p,at(7).b); }
  const add=info.globals.map(g=>[...str('moult_g'+g),3,...leb(g)]);
  if(at(8)){ p=at(8).a; add.push([...str('moult_start'),0,...leb(U())]); info.start=true; }
  if(at(11)){ p=at(11).a; for(let n=U();n--;){ const f=U(); if(f===2) U(); if(f!==1){ const o=constExpr(); const l=U(); p+=l;
      info.dataTop=o===null?Infinity:Math.max(info.dataTop,o+l); } else { const l=U(); p+=l; } } }
  const G=guard(u,at,info,nGlobalImp); if(G) add.push([...str('moult_deny'),3,...leb(G.global)]);
  const out=[u.subarray(0,8)]; const put=(id,parts)=>{ let n=0; for(const x of parts) n+=x.length; out.push([id,...leb(n)],...parts); };
  let didImp=!extra.length,didExp=!add.length,didGlob=!G;
  const doImp=()=>{ didImp=true; const s=at(2); let n=0,body=[]; if(s){ p=s.a; n=U(); body=u.subarray(p,s.b); } put(2,[leb(n+extra.length),body,...extra]); };
  const doExp=()=>{ didExp=true; put(7,[leb(nExp+add.length),expBody,...add]); };
  const order=[0,1,2,3,4,5,13,6,7,8,9,12,10,11], rank=id=>order.indexOf(id);
  for(const s of secs){
    if(s.id&&!didImp&&rank(s.id)>=rank(2)) { doImp(); }
    if(G&&s.id===0&&G.dropHints(s)) continue;
    if(s.id&&!didGlob&&rank(s.id)>=rank(6)){ didGlob=true; put(6,G.globals()); }
    if(s.id&&!didExp&&rank(s.id)>=rank(7)) { doExp(); }
    if(G&&s.id===6) continue; if(G&&(s.id===1||s.id===3||s.id===10)){ put(s.id,s.id===1?G.types():s.id===3?G.funcs():G.code); continue; }
    if((s.id===2&&extra.length)||s.id===4||s.id===5||s.id===13||(s.id===7&&add.length)||s.id===8) continue;
    put(s.id,[u.subarray(s.a,s.b)]);
  }
  let n=0; for(const x of out) n+=x.length; const r=new Uint8Array(n); n=0; for(const x of out){ r.set(x,n); n+=x.length; }
  return {bytes:r,info};
}

/* A program that grows by the memory.grow instruction cannot be told "no" from outside. Put a switch in front of it:
   one new function and one new global, both added at the END, so again no index moves. */
function guard(u,at,info,nGlobalImp){
  const C=at(10); if(!C||!at(5)&&!info.memImport) return null; let any=false; for(let i=C.a;i<C.b-1;i++) if(u[i]===0x40&&u[i+1]===0){ any=true; break; } if(!any) return null;
  let p=0; const U=()=>{ let r=0,s=0,b; do{ b=u[p++]; r+=(b&127)*2**s; s+=7; }while(b&128); return r; }, S=()=>{ while(u[p++]&128); }, vt=()=>{ const t=u[p++]; if(t===0x63||t===0x64) S(); }, bt=()=>{ if(u[p]===0x63||u[p]===0x64){ p++; } S(); };
  const ma=()=>{ if(U()&64) U(); U(); };
  let nImp=0; if(at(2)){ p=at(2).a; for(let n=U();n--;){ let l=U(); p+=l; l=U(); p+=l; const k=u[p++]; if(k===0){ U(); nImp++; } else if(k===1){ vt(); const f=u[p++]; U(); if(f&1) U(); } else if(k===2){ const f=u[p++]; U(); if(f&1) U(); } else if(k===3){ vt(); p++; } else { p++; U(); } } }
  p=at(3).a; const nF=U(), fRest=u.subarray(p,at(3).b), me=nImp+nF;
  function hits(a,b){ const h=[]; p=a; for(let n=U();n--;){ U(); vt(); }
    while(p<b){ const at0=p, op=u[p++];
      if(op>=0x45&&op<=0xc4||op<=1||op===5||op===0xa||op===0xb||op===0xf||op===0x19||op===0x1a||op===0x1b||op===0xd1||op===0xd3||op===0xd4){}
      else if(op>=2&&op<=4||op===6) bt(); else if(op>=0x28&&op<=0x3e) ma();
      else if([7,8,9,0xc,0xd,0x10,0x12,0x14,0x15,0x18,0x20,0x21,0x22,0x23,0x24,0x25,0x26,0x3f,0xd2,0xd5,0xd6].includes(op)) U();
      else if(op===0x11||op===0x13){ U(); U(); } else if(op===0x0e){ for(let n=U();n-->=0;) U(); } else if(op===0x1c){ for(let n=U();n--;) vt(); }
      else if(op===0x40){ if(U()) throw new Refuse('more than one memory'); h.push([at0,p]); }
      else if(op===0x41||op===0x42||op===0xd0) S(); else if(op===0x43) p+=4; else if(op===0x44) p+=8;
      else if(op===0x1f){ bt(); for(let n=U();n--;){ const k=u[p++]; if(k<2) U(); U(); } }
      else if(op===0xfc){ const x=U(); if(x<8){} else if([8,10,12,14].includes(x)){ U(); U(); } else if(x<18) U(); else throw new Refuse('unknown instruction'); }
      else if(op===0xfd){ const x=U(); if(x<=11||x===92||x===93) ma(); else if(x===12||x===13) p+=16; else if(x>=21&&x<=34) p++; else if(x>=84&&x<=91){ ma(); p++; } }
      else throw new Refuse('its code uses an instruction Moult does not know: 0x'+op.toString(16)); }
    if(p!==b) throw new Refuse('could not read its code'); return h; }
  const parts=[]; let count=0,from; p=C.a; const nB=U(); from=p; const call=[0x10,...leb(me)];
  for(let k=0;k<nB;k++){ const start=p, n=U(), a=p, b=p+n; let maybe=false; for(let i=a;i<b-1;i++) if(u[i]===0x40&&u[i+1]===0){ maybe=true; break; }
    const h=maybe?hits(a,b):[]; p=b; if(!h.length) continue; count+=h.length; parts.push(u.subarray(from,start),leb(n+h.reduce((x,[c,d])=>x+call.length-(d-c),0))); let q=a; for(const [c,d] of h){ parts.push(u.subarray(q,c),call); q=d; } parts.push(u.subarray(q,b)); from=b; }
  if(!count) return null; parts.push(u.subarray(from,C.b));
  p=at(1).a; const nT=U(), tRest=u.subarray(p,at(1).b); for(let i=0;i<nT;i++){ if(u[p++]!==0x60) throw new Refuse('uses garbage-collected types'); for(let j=0;j<2;j++) for(let k=U();k--;) vt(); }
  let nG=0,gRest=[]; if(at(6)){ p=at(6).a; nG=U(); gRest=u.subarray(p,at(6).b); } const global=nGlobalImp+nG; const body=[0,0x23,...leb(global),4,0x7f,0x41,2,0x24,...leb(global),0x41,0x7f,5,0x20,0,0x40,0,0x0b,0x0b];
  return {global, types:()=>[leb(nT+1),tRest,[0x60,1,0x7f,1,0x7f]], funcs:()=>[leb(nF+1),fRest,leb(nT)], globals:()=>[leb(nG+1),gRest,[0x7f,1,0x41,0,0x0b]], code:[leb(nB+1),...parts,[...leb(body.length),...body]],
    dropHints:s=>{ p=s.a; const n=U(); return new TextDecoder().decode(u.subarray(p,p+n)).startsWith('metadata.code'); }};
}

/* ---- 2. ask the program's own malloc for everything it has ---- */
function harvest(malloc,mem,sizes,got){
  // got fills up as we go, so the caller can release it even if malloc throws half way
  for(const size of sizes) for(;;){
    const before=mem.pages(); let q=0,err=null; try{ q=malloc(size)>>>0; }catch(e){ err=e; }
    if(q) got.push(q,size); if(mem.pages()!==before) throw new Refuse('its memory grew while looking for free memory');
    if(err&&!(mem.refused&&mem.refused())) throw err; // a crash that is not the answer "no memory left"
    if(!q) break; }
  return got;
}
function blank(w64,a,b){ for(let i=a;i<b;i+=8) if(w64[i]|w64[i+1]|w64[i+2]|w64[i+3]|w64[i+4]|w64[i+5]|w64[i+6]|w64[i+7]) return false; return true; }
// The parts of the memory that may hold live data: everything except whole pages inside a borrowed block. The junk is never even read.
function liveRuns(bytes,got){
  const b=[]; for(let i=0;i<got.length;i+=2){ const x=Math.ceil(got[i]/PAGE)*PAGE, y=Math.floor((got[i]+got[i+1])/PAGE)*PAGE; if(y>x) b.push([x,y]); }
  b.sort((p,q)=>p[0]-q[0]); const runs=[]; let a=0; for(const [x,y] of b){ if(x<a) throw new Refuse('its malloc handed out the same bytes twice'); if(x>a) runs.push([a,x]); a=y; } if(a<bytes) runs.push([a,bytes]); return runs; }
// how much of the borrowed memory was ever written? look at a sample
function junk(buf,got){ let n=0,hit=0,all=0; const w=new Int32Array(buf); const k=got.length/2; for(let i=0;i<k;i++){ const p=Math.ceil(got[2*i]/PAGE)*PAGE, pages=Math.floor((got[2*i]+got[2*i+1]-p)/PAGE); if(pages<1) continue; all+=pages*PAGE;
    const take=k>512?(i%Math.ceil(k/512)?0:1):Math.min(pages,Math.ceil(512/k)); for(let j=0;j<take;j++){ const q=(p+Math.floor((j+0.5)*pages/take)*PAGE)>>2; n++; if(!blank(w,q,q+PAGE/4)) hit++; } } return n?all*hit/n:0; }

/* ---- 3. copy only live pages that are not blank ---- */
function moveMemory(oldBuf,newBuf,dataTop,runs){
  const o=new Int32Array(oldBuf), n=new Int32Array(newBuf), step=PAGE/4; let copied=0;
  for(const [ra,rb] of runs||[[0,oldBuf.byteLength]]) for(let i=ra>>2,end=rb>>2;i<end;){
    if(!blank(o,i,i+step)){ let j=i+step; while(j<end&&!blank(o,j,j+step)) j+=step; n.set(o.subarray(i,j),i); copied+=(j-i)*4; i=j; continue; }
    if(i*4<dataTop&&!blank(n,i,i+step)) n.fill(0,i,i+step); i+=step; }
  return copied;
}
/*CORE-END*/

const SIZES=[1<<24,1<<20,65536,16384,8184,4088];
const now=()=>typeof performance!=='undefined'?performance.now():Date.now();
function install(opt={}){
  const W=opt.WebAssembly||WebAssembly, O={};
  for(const k of ['Module','Instance','Memory','Table','Global','instantiate','compile','instantiateStreaming','compileStreaming','promising']) O[k]=W[k];
  const infos=new WeakMap(), refused=new WeakMap(), units=[], st=new WeakMap(); // st: stand-in -> what is behind it now
  let depth=0, calls=0; // depth: how many calls into wasm are in progress
  const EXT=0x6f;

  /* Stand-ins. JS glue keeps these; the real objects behind them can be exchanged. */
  class Mem{ constructor(m,max){ st.set(this,{m,max,mode:'',asked:0,probe:null}); }
    get buffer(){ const r=st.get(this); if(r.mode==='pretend') r.asked++; return r.m.buffer; }
    grow(n){ const r=st.get(this);
      if(r.mode==='deny'){ r.said=true; if(r.probe) r.probe(); throw new RangeError('Moult: no growth while looking for free memory'); }
      if(r.mode==='pretend') return r.m.buffer.byteLength/WPAGE; // no wasm code is running: only the glue hears this, and looks at .buffer again
      return r.m.grow(n); } }
  class Tab{ constructor(t,ext,max){ st.set(this,{t,ext,max,memo:[]}); }
    get length(){ return st.get(this).t.length; }
    grow(n,v){ const t=st.get(this).t; return v===undefined?t.grow(n):t.grow(n,raw(v)); }
    set(i,v){ st.get(this).t.set(i,v===undefined?null:raw(v)); }
    get(i){ const r=st.get(this), v=r.t.get(i); if(typeof v!=='function'||r.ext) return v; return r.memo[i]||(r.memo[i]=callable(()=>r.t.get(i))); } }
  function Glob(get){ const o=Object.create(O.Global.prototype); Object.defineProperty(o,'value',{get:()=>get().value,set:x=>{ get().value=x; }}); o.valueOf=()=>get().value; st.set(o,{get}); return o; }
  function callable(get){ const f=function(a,b,c,d){ calls++; depth++; try{ switch(arguments.length){ case 0:return get()(); case 1:return get()(a); case 2:return get()(a,b); case 3:return get()(a,b,c); case 4:return get()(a,b,c,d); default:return get()(...arguments); } } finally{ depth--; } }; st.set(f,{get}); return f; }
  // V8 may copy a WebAssembly call straight into optimised JavaScript; that code then holds the old body for good, and no later move can become final.
  // It does this only where a call site has always met one target. So let ours meet several kinds first.
  { const many=[x=>x,y=>y,(z,w)=>z,function(){}]; for(let i=0;i<4000;i++){ const g=callable(()=>many[i&3]); g(); g(1); g(1,2); g(1,2,3); g(1,2,3,4); g(1,2,3,4,5); } calls=0; }
  // the real thing behind a stand-in, right now
  const raw=v=>{ if(v===null||(typeof v!=='object'&&typeof v!=='function')) return v; const r=st.get(v); return !r?v:r.m||r.t||r.get(); };

  const record=(mod,res,err)=>{ if(res) infos.set(mod,res.info); else refused.set(mod,err); return mod; };
  function prep(b){ try{ const r=rewrite(b); return [r.bytes,r,null]; }catch(e){ return [b,null,e instanceof Refuse?e.message:'could not be read: '+e.message]; } }

  function plan(mod,imports){
    const info=infos.get(mod), vals=O.Module.imports(mod).filter(x=>x.module!=='moult').map(x=>[x.module,x.name,(imports[x.module]||{})[x.name]]);
    if(!info){ for(const [,,v] of vals) if(v instanceof Mem||v instanceof Tab){ for(const u of units) if(u.mem===v||u.tabs.includes(v)) u.pinned='a module that '+refused.get(mod)+' shares its memory'; }
      return {vals,plain:true}; }
    const U={mod,info,vals,mem:null,tabs:[],inst:null,fn:null,names:[],fills:[],pinned:null,sheds:0,tags:info.tags.map(p=>new W.Tag({parameters:p}))};
    const look=([a,b])=>vals.find(v=>v[0]===a&&v[1]===b);
    if(info.memImport){ const e=look(info.memImport); if(!st.has(e[2])) e[2]=new Mem(e[2],info.mem.max); U.mem=e[2]; }
    else if(!info.mem.none){ const d={initial:info.mem.min}; if(info.mem.max!==undefined) d.maximum=info.mem.max; U.mem=new Mem(new O.Memory(d),info.mem.max); }
    U.tabs=info.tables.map(t=>{ if(t.imp){ const e=look(t.imp); if(!st.has(e[2])) e[2]=new Tab(e[2],t.t===EXT); return e[2]; }
      const d={initial:t.min,element:t.t===EXT?'externref':'anyfunc'}; if(t.max!==undefined) d.maximum=t.max; return new Tab(new O.Table(d),t.t===EXT,t.max); });
    return U;
  }
  // While we ask malloc for everything, the glue would print 'out of memory' again and again. Answer for it. (Only about noise; if the guess fails, the glue answers itself.)
  function quiet(U,v){ if(typeof v!=='function'||!U.mem||st.has(v)) return null; let q=hush.get(v); if(q===undefined){ q=/\.grow\(|growMemory\(|resize_heap/.test(Function.prototype.toString.call(v)); hush.set(v,q); } if(!q) return null;
    const S=st.get(U.mem); return function(...a){ if(S.mode==='deny'&&!S.probe){ S.said=true; return 0; } return v.apply(this,a); }; }
  const hush=new WeakMap();
  function importsNow(U){ const o={}; for(const [m,n,v] of U.vals) (o[m]=o[m]||{})[n]=quiet(U,v)||raw(v);
    o.moult=o.moult||{}; if(U.mem) o.moult.m=raw(U.mem); (U.tabs||[]).forEach((t,i)=>o.moult['t'+i]=raw(t)); (U.tags||[]).forEach((t,i)=>o.moult['e'+i]=t); return o; }
  const slots=tab=>{ const t=st.get(tab).t, a=new Array(t.length); for(let i=0;i<a.length;i++) a[i]=t.get(i); return a; };
  const fns=ex=>{ const o=Object.create(null); for(const k of Object.keys(ex)) if(typeof ex[k]==='function') o[k]=ex[k]; return o; };
  function facade(U){
    const f=Object.create(null), ex=U.inst.exports;
    for(const k of Object.keys(ex)){ if(k.startsWith('moult_')) continue; f[k]=standIn(U,k,ex[k]); }
    return Object.freeze(f);
  }
  // kept apart: a closure over a real export would keep the old body alive
  function tabOf(U,v){ for(const t of U.tabs) if(st.get(t).t===v) return t; }
  function standIn(U,k,v){
    if(typeof v==='function') return callable(()=>U.fn[k]);
    if(v instanceof O.Memory) return U.mem;
    if(v instanceof O.Table) return tabOf(U,v);
    if(v instanceof O.Global) return Glob(()=>U.inst.exports[k]);
    return v; }
  function born(U,inst,before){
    U.inst=inst; U.fn=fns(inst.exports);
    U.fills=U.tabs.map((t,ti)=>{ if(st.get(t).ext) return []; const b=before[ti],a=slots(t),o=[]; for(let i=0;i<a.length;i++) if(a[i]!==b[i]) o.push(i); return o; });
    const f=facade(U); units.push(U);
    if(U.info.start){ depth++; try{ inst.exports.moult_start(); } finally{ depth--; } }
    const i=Object.create(O.Instance.prototype); Object.defineProperty(i,'exports',{value:f,enumerable:true}); return i; }

  function Module_(b,o){ const [c,r,e]=prep(b); return record(o===undefined?new O.Module(c):new O.Module(c,o),r,e); }
  Module_.prototype=O.Module.prototype;
  Module_.customSections=(m,n)=>O.Module.customSections(m,n);
  Module_.imports=m=>O.Module.imports(m).filter(x=>x.module!=='moult'); Module_.exports=m=>O.Module.exports(m).filter(x=>!x.name.startsWith('moult_'));
  function Instance_(mod,imports){ const U=plan(mod,imports||{}); if(U.plain) return new O.Instance(mod,importsNow(U)); const b=U.tabs.map(slots); return born(U,new O.Instance(mod,importsNow(U)),b); }
  Instance_.prototype=O.Instance.prototype;
  const compile_=async(b,o)=>{ const [c,r,e]=prep(b); return record(await (o===undefined?O.compile.call(W,c):O.compile.call(W,c,o)),r,e); };
  const instantiate_=async(x,imports,o)=>{
    if(!(x instanceof O.Module)){ const module=await compile_(x,o); return {module,instance:await instantiate_(module,imports)}; }
    const U=plan(x,imports||{}); if(U.plain) return O.instantiate.call(W,x,importsNow(U)); const b=U.tabs.map(slots); return born(U,await O.instantiate.call(W,x,importsNow(U)),b); };
  W.Module=Module_; W.Instance=Instance_; W.compile=compile_; W.instantiate=instantiate_;
  if(O.instantiateStreaming){ W.instantiateStreaming=async(r,i,o)=>instantiate_(await (await r).arrayBuffer(),i,o); W.compileStreaming=async(r,o)=>compile_(await (await r).arrayBuffer(),o); }
  const ctor=(name,Cls,mk)=>{ const C=function(...a){ return mk(...a); }; C.prototype=Cls.prototype; Object.defineProperty(C,Symbol.hasInstance,{value:x=>x instanceof Cls||O[name].prototype.isPrototypeOf(x)}); W[name]=C; };
  ctor('Memory',Mem,d=>d&&d.shared?new O.Memory(d):new Mem(new O.Memory(d),d.maximum));
  ctor('Table',Tab,(d,v)=>new Tab(v===undefined?new O.Table(d):new O.Table(d,raw(v)),d.element==='externref',d.maximum));
  // a paused async call keeps the counter up, so nothing moves under it
  if(O.promising) W.promising=f=>{ const r=st.get(f); if(!r) return O.promising(f); let last,p; return function(...a){ const c=raw(f); if(c!==last){ last=c; p=O.promising(c); } depth++; return p(...a).finally(()=>{ depth--; }); }; };

  function group(U){ const g=new Set([U]); for(let n=-1;n!==g.size;){ n=g.size; for(const u of units) if(!g.has(u)) for(const v of g) if((u.mem&&u.mem===v.mem)||u.tabs.some(t=>v.tabs.includes(t))){ g.add(u); break; } } return units.filter(u=>g.has(u)); }
  /* ---- making the glue look at the memory again, without running the program ---- */
  // Which imported function does the program call when it wants more memory? Ask a throw-away body once: its malloc is refused, and we note who came to ask.
  // (Browsers refuse to build a big module at once on the main thread, so everything is built the slow way, before the pause.)
  async function findResizer(U,mname){
    if(U.resizer!==undefined||typeof mname!=='string') return; U.resizer=null; const S=st.get(U.mem), keepM=S.m, keepT=U.tabs.map(t=>st.get(t).t), heap=keepM.buffer.byteLength; let top=null, probeM, probeT, imp;
    const inside=f=>{ S.m=probeM; U.tabs.forEach((t,i)=>{ st.get(t).t=probeT[i]; }); try{ return f(); } finally{ S.m=keepM; S.mode=''; S.probe=null; U.tabs.forEach((t,i)=>{ st.get(t).t=keepT[i]; }); } };
    try{ const pages=Math.max(U.info.mem.min,1), max=S.max===undefined?U.info.mem.max:S.max; probeM=new O.Memory(max===undefined?{initial:pages}:{initial:pages,maximum:max});
      probeT=U.tabs.map((t,i)=>{ const r=st.get(t), d={initial:keepT[i].length,element:r.ext?'externref':'anyfunc'}; if(r.max!==undefined) d.maximum=r.max; return new O.Table(d); });
      imp=inside(()=>importsNow(U)); for(const m in imp) if(m!=='moult') for(const n in imp[m]){ const f=imp[m][n]; if(typeof f==='function'&&!st.has(f)) imp[m][n]=function(...a){ const was=top; top={f,a}; try{ return f.apply(this,a); } finally{ top=was; } }; }
      const D=await O.instantiate.call(W,U.mod,imp); if(depth||S.m!==keepM){ U.resizer=undefined; return; }
      inside(()=>{ S.mode='deny'; S.probe=()=>{ if(top) U.resizer=top; }; depth++; try{ D.exports[mname](heap+(1<<20)); }catch(e){} finally{ depth--; } });
    }catch(e){} }
  function refresh(U,deadBuf,poke){
    const S=st.get(U.mem); S.asked=0;
    if(U.resizer){ S.mode='pretend'; try{ U.resizer.f(S.m.buffer.byteLength+1,...U.resizer.a.slice(1)); }catch(e){} finally{ S.mode=''; } }
    if(!S.asked||poke) refreshBindgen(U,deadBuf,poke);
    return S.asked>0; }
  // wasm-bindgen glue renews a view only if it looks detached. Let the dead buffer look detached while we call two harmless functions of the glue itself.
  function refreshBindgen(U,deadBuf,poke){
    const S=st.get(U.mem), f=[]; for(const [,n,v] of U.vals) if(typeof v==='function'){ if(/wbindgen_throw/.test(n)) f.push([v,[0,0]]); else if(/wbindgen_(string|number)_get/.test(n)) f.push([v,[1024,0]]); } if(poke) f.push([poke,[]]); if(!f.length) return;
    const TA=Object.getPrototypeOf(Uint8Array.prototype), AB=ArrayBuffer.prototype, len=Object.getOwnPropertyDescriptor(TA,'byteLength'), buf=Object.getOwnPropertyDescriptor(TA,'buffer').get, det=Object.getOwnPropertyDescriptor(AB,'detached');
    const cell=new Uint8Array(S.m.buffer,1024,16), was=cell.slice(); S.mode='pretend';
    try{ Object.defineProperty(TA,'byteLength',{...len,get(){ return buf.call(this)===deadBuf?0:len.get.call(this); }}); if(det) Object.defineProperty(AB,'detached',{...det,get(){ return this===deadBuf||det.get.call(this); }});
      for(const [g,a] of f) try{ g(...a); }catch(e){} }
    finally{ Object.defineProperty(TA,'byteLength',len); if(det) Object.defineProperty(AB,'detached',det); S.mode=''; cell.set(was); } }

  /* ---- the proof that nobody holds a view ----
     JavaScript cannot be asked "who has a view of this memory?". But every view keeps the memory's buffer object alive, and nothing of ours does,
     once the program has moved. So: move first, let go of the old body, make the engine collect garbage, and look. All in ONE task, so no other code can run in between.
       buffer gone  -> no view existed. No write can be lost, and the old memory is already free. The move is final.
       buffer there -> somebody may hold a view. Go back to the old body. Nobody saw the new one.
     The old body hangs only on its own buffer (a WeakMap entry lives as long as its key). So it can be brought back exactly when it is needed,
     and when it can no longer be brought back, that is the proof that nobody needs it. */
  const bodies=new WeakMap(); const herd=[]; // groups of useless objects, older groups first. Group 1 dies: one clean-up is over. Then group 2 is let go; it dies: a second whole clean-up is over. (Old ones, because a young object also dies in a small clean-up that skips old memory.)
  const fill=()=>{ while(herd.length<10) herd.push(Array.from({length:40},()=>new ArrayBuffer(8))); }; fill();
  function pick(o){
    let U=o.unit||units.find(u=>u.mem&&!u.info.memImport)||units.find(u=>u.mem); if(!U) throw new Refuse('no movable wasm program is loaded');
    if(depth) throw new Refuse('the program is in the middle of a call; try again after it returns');
    const G=group(U); for(const u of G) if(u.pinned) throw new Refuse(u.pinned);
    let mal=o.malloc,fre=o.free,align=false;
    if(!mal) for(const u of G){ const n=u.fn; if(n.malloc&&n.free){ mal='malloc'; fre='free'; U=u; break; } if(n.__wbindgen_malloc&&n.__wbindgen_free){ mal='__wbindgen_malloc'; fre='__wbindgen_free'; align=true; U=u; break; } }
    else { const nm=f=>{ const r=raw(f); for(const u of G) for(const k in u.fn) if(u.fn[k]===r){ U=u; return k; } return null; }; const a=nm(mal),b=nm(fre); if(a&&b){ mal=a; fre=b; } }
    if(U.info.mem.max!==undefined&&U.info.mem.max===U.info.mem.min) throw new Refuse('its memory has a fixed size'); // such a program may give up for good when malloc fails
    if(!mal) throw new Refuse('tell me its malloc and free: shed({malloc, free})');
    const call=(f,...a)=>{ depth++; try{ return (typeof f==='string'?U.fn[f]:raw(f))(...a); } finally{ depth--; } };
    return {U,G,mname:mal,malloc:align?n=>call(mal,n,8):n=>call(mal,n),free:align?(p,n)=>call(fre,p,n,8):p=>call(fre,p)}; }
  const giveBack=(P,got)=>{ let e0=null; for(let i=0;i<got.length;i+=2) try{ P.free(got[i],got[i+1]); }catch(e){ e0=e0||e; } return e0; };
  /* The new body can be made before the pause: making it does not touch the old one. Module by module, with a rest in between. */
  function* bodyMaker(P){
    const {U,G}=P, S=st.get(U.mem), oldM=S.m, size=oldM.buffer.byteLength, max=S.max===undefined?U.info.mem.max:S.max;
    const tabs=[...new Set(G.flatMap(u=>u.tabs))], lens=tabs.map(t=>st.get(t).t.length), oldT=tabs.map(t=>st.get(t).t), oldI=G.map(u=>[u.inst,u.fn]);
    const m=new O.Memory(max===undefined?{initial:size/WPAGE}:{initial:size/WPAGE,maximum:max});
    const newT=tabs.map((t,i)=>{ const r=st.get(t), d={initial:lens[i],element:r.ext?'externref':'anyfunc'}; if(r.max!==undefined) d.maximum=r.max; return new O.Table(d); }), newI=[];
    const b={P,G,size,m,tabs,newT,newI,
      enter(){ S.m=m; tabs.forEach((t,i)=>{ st.get(t).t=newT[i]; }); newI.forEach((x,i)=>{ [G[i].inst,G[i].fn]=x; }); },
      back(){ S.m=oldM; tabs.forEach((t,i)=>{ st.get(t).t=oldT[i]; }); G.forEach((u,i)=>{ [u.inst,u.fn]=oldI[i]; }); },
      fits:P2=>P2.U===U&&S.m===oldM&&oldM.buffer.byteLength===size&&units.filter(u=>G.includes(u)).length===group(U).length&&tabs.every((t,i)=>st.get(t).t.length===lens[i])};
    for(const u of G){ b.enter(); let imp; try{ imp=importsNow(u); } finally{ b.back(); } yield {mod:u.mod,imp,take:inst=>newI.push([inst,fns(inst.exports)])}; }
    return b; }
  // Puts the body in the box and returns nothing: a returned value would stay in a hidden slot of the waiting function, and keep the old body alive.
  async function makeBody(P,box){ let g=bodyMaker(P), todo=null; box.worst=0; const t=()=>{ const t0=now(), x=g.next(); todo=x.done?null:x.value; if(x.done) box.body=x.value; box.worst=Math.max(box.worst,now()-t0); };
    for(;;){ if(depth) return; t(); if(!todo) break; todo.take(await O.instantiate.call(W,todo.mod,todo.imp)); todo=null; await tick(); } g=null; }
  // Step 1 of the task. Leaves the program in the new body; every way back to the old one is stored under the old buffer only.
  function moveOver(o,box){
    const t0=now(), P=pick(o), {U,G}=P, S=st.get(U.mem); 
    const oldM=S.m, size=oldM.buffer.byteLength, got=[], deny=x=>{ S.mode=x?'deny':''; for(const u of G){ const g=u.inst.exports.moult_deny; if(g) g.value=x; } }; let body=box.body; box.body=null; if(!body||!body.fits(P)) return {moved:false,reason:'the program changed while its new body was being made',again:true,pause:now()-t0};
    let borrowed=true;
    try{
      if(o.harvest!==false){ deny(1);
        // Rust's malloc crashes on purpose when it gets nothing. That is a clean "no", but its hidden stack pointer must be put back.
        const all=G.flatMap(u=>u.info.globals.map(g=>u.inst.exports['moult_g'+g])), old=all.map(g=>g.value); S.said=false;
        const refused=()=>{ let y=S.said; S.said=false; for(const u of G){ const g=u.inst.exports.moult_deny; if(g&&g.value===2){ y=true; g.value=1; } } if(y) all.forEach((g,i)=>{ g.value=old[i]; }); return y; };
        try{ harvest(P.malloc,{pages:()=>oldM.buffer.byteLength/WPAGE,refused},o.sizes||SIZES,got); } finally{ deny(0); } }
      const th=now(), runs=liveRuns(size,got), gain=junk(oldM.buffer,got); let hb=0; for(let i=1;i<got.length;i+=2) hb+=got[i];
      if(gain<(o.minGain||0)) return {moved:false,reason:'not worth it',heap:size,gain,pause:now()-t0};
      const {tabs,back}=body, was=tabs.map(slots), olds=G.map(u=>[u.inst,u.fn]), tb=now(); let kept,refreshed,tc;
      try{
        const newM=body.m, swap=new Map(); body.enter();
        G.forEach((u,j)=>{ const [old,ofn]=olds[j];
          for(const g of u.info.globals) u.inst.exports['moult_g'+g].value=old.exports['moult_g'+g].value;
          for(const k in ofn) swap.set(ofn[k],u.fn[k]);
          u.tabs.forEach((t,ti)=>{ const i=tabs.indexOf(t), nt=st.get(t).t; for(const n of u.fills[ti]) if(!swap.has(was[i][n])) swap.set(was[i][n],nt.get(n)); }); });
        tabs.forEach((t,i)=>{ const r=st.get(t); was[i].forEach((v,n)=>{ const w=!r.ext&&swap.has(v)?swap.get(v):v; if(r.t.get(n)!==w) r.t.set(n,w); }); });
        for(const u of G) for(const g of u.info.globals){ const e=u.inst.exports['moult_g'+g]; if(typeof e.value==='function'&&swap.has(e.value)) e.value=swap.get(e.value); }
        kept=moveMemory(oldM.buffer,newM.buffer,Math.max(...G.map(u=>u.info.dataTop)),runs);
        if(o.onBuilt) o.onBuilt(oldM.buffer,newM.buffer,runs);
        const e=giveBack(P,got); if(e) throw e; // the new body gets its free memory back; the old one keeps it borrowed until we know which of them lives on
        tc=now(); refreshed=refresh(U,oldM.buffer,o.poke);
      }catch(e){ const N=S.m.buffer; back(); refresh(U,N); throw e; } // nothing happened
      bodies.set(oldM.buffer,{back,got,witnesses:box.strong}); box.strong=null; borrowed=false;
      return {moved:null,heap:size,kept,returned:size-kept,gain,harvested:hb,blocks:got.length/2,modules:G.length,ms:{harvest:th-t0,body:tb-th,copy:tc-tb,refresh:now()-tc},viewsRefreshed:refreshed};
    } finally{ if(borrowed) giveBack(P,got); }
  }
  // An engine counts big memories as pressure and cleans up at once, though nobody ever touches their pages.
  function provoke(i){ const h=[]; for(let k=0;k<=i%4;k++) for(let n=16384;n>=1024;n>>=1) try{ h.push(new O.Memory({initial:n})); break; }catch(e){} if(i>5) try{ h.push(new ArrayBuffer(1<<30)); for(let k=0;k<20;k++) h.push(new Array(100000).fill(k+0.5)); }catch(e){} return h.length; }
  // Some engines (Safari's) also believe any old number left on the stack that looks like an address. Write over that part of the stack.
  function scrub(n){ let a=n+.5,b=a+1,c=b+1,d=c+1,e=d+1,f=e+1,g=f+1,h=g+1; if(n) a+=scrub(n-1); return a+b+c+d+e+f+g+h; }
  // Step 2. true: the old body is gone. false: two whole clean-ups went by and it is still there, or time is up.
  function gone(box,limit){ const t0=now(); let one=false; herd.shift(); for(let i=0;i<40;i++){ provoke(i); if(box.wit[i].deref()===undefined) return true;
      if(!one){ if(box.c1[i].deref()===undefined){ one=true; herd.shift(); } } else if(box.c2[i].deref()===undefined){ box.sure=true; return false; } if(now()-t0>limit) return false; } return false; }
  // Step 3, only if it is not gone.
  function goBack(o,ref){ const B=ref.deref(); if(!B) return false; const P=pick(o), old=bodies.get(B), N=st.get(P.U.mem).m.buffer; old.back(); giveBack(P,old.got); refresh(P.U,N,o.poke); bodies.delete(B); return true; }
  const tick=ms=>new Promise(r=>{ setTimeout(r,ms||0); });
  // Before the pause: one clean-up, so that the packages' own "object was dropped" callbacks have run and more memory is free.
  const popCanary=()=>new WeakRef(herd.shift()[0]);
  async function cleanFirst(limit){ const t0=now(), c=popCanary(); fill(); let i=0; do{ await tick(); provoke(i++); await tick(2); }while(c.deref()&&now()-t0<limit); await tick(); }
  const weak=U=>new WeakRef(st.get(U.mem).m.buffer);
  async function shed(o={}){
    const t0=now(), box={body:null,wit:null,c1:null,c2:null,sure:false}; let ref,r;
    for(let turn=1;;turn++){ const U=pick(o).U; if(o.clean!==false) await cleanFirst(300); box.body=null; { const P=pick(o); await findResizer(P.U,P.mname); } if(!depth) await makeBody(pick(o),box); ref=weak(U);
      box.strong=Array.from({length:40},()=>({})); box.wit=box.strong.map(w=>new WeakRef(w)); // Witnesses: they live exactly as long as the old buffer. Looking at a WeakRef keeps its object alive until the task ends, so during the proof we never look at the buffer itself, only at a fresh witness each time.
      box.c1=herd[0].map(c=>new WeakRef(c)); box.c2=herd[1].map(c=>new WeakRef(c));
      await tick(); await tick(); // a WeakRef made in this task would keep the buffer alive until the task ends
      
    // ---- one task from here ----
    if(depth){ if(turn<20) continue; throw new Refuse('the program is always in the middle of a call'); }
    const t1=now(); r=moveOver(o,box); scrub(40); if(r.moved===null){ const t2=now(); const g=gone(box,o.limit||1000); r.ms.proof=now()-t2;
      r.moved=g||!goBack(o,ref); if(r.moved) for(const u of pick(o).G) u.sheds++; else r.reason=box.sure?'JavaScript still holds a view of the memory':'the engine did not collect garbage in time'; fill(); }
    r.pause=now()-t1; r.prepared=box.worst; r.total=now()-t0; r.tries=turn; if(r.moved||turn>=(o.tries||3)||!(r.again||r.reason&&!/worth/.test(r.reason))) return r; await tick(30); } }

  /* by itself: when the program was not called for a while, something changed since last time, and the gain is worth the pause */
  function auto(o={}){
    const every=o.every||500, idle=o.idle||1000, minGain=o.minGain||(32<<20); let last=calls, since=now(), tried=-1, wait=0, busy=false, off=false;
    const look=async()=>{ if(off||busy) return; if(calls!==last||depth){ last=calls; since=now(); return; }
      if(now()-since<Math.max(idle,wait)||calls===tried) return; let big=false; for(const u of units) if(u.mem&&st.get(u.mem).m.buffer.byteLength>=minGain) big=true; if(!big) return;
      busy=true; let r; try{ r=await shed({tries:2,...o,minGain}); }catch(e){ r={moved:false,reason:e.message}; } busy=false;
      const held=!r.moved&&/view/.test(r.reason||''); wait=r.moved||r.reason==='not worth it'?0:Math.min(60000,Math.max(idle,wait)*2); if(!held) { last=calls; tried=r.moved||r.reason==='not worth it'?calls:-1; } else { last=calls; since=now(); }
      if(o.report) o.report(r); };
    const h=setInterval(look,every); if(h.unref) h.unref(); return ()=>{ off=true; clearInterval(h); }; }
  return { units, shed, auto, busy:()=>depth>0, why:m=>refused.get(m)||null, uninstall(){ for(const k in O) if(O[k]) W[k]=O[k]; } };
}
return {install,rewrite,harvest,liveRuns,junk,moveMemory,Refuse};
});
