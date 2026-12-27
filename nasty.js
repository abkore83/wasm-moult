const fs=require('fs'), log=console.log; console.log=console.error=console.warn=()=>{};
const O={Memory:WebAssembly.Memory,Instance:WebAssembly.Instance}; const L=require('./lib.js'), M=L.install(), {W,N}=require('./workloads.js');
const checks=[],notes=[],rivals=[],shatter=[]; const T=(n,c,x='')=>checks.push([n,!!c,String(x)]); const mb=x=>+(x/1048576).toFixed(1);
const gcw=async()=>{ for(let i=0;i<4;i++){ gc(); await new Promise(r=>setTimeout(r,30)); } }; const err=f=>{ try{ f(); return null; }catch(e){ return e; } };
(async()=>{
  { const SQL=await require(N+'sql.js')(); const o={malloc:SQL._malloc,free:SQL._free,unit:M.units[0]}; const db=new SQL.Database(); let p0; db.create_function('f',x=>{ p0=p0||M.shed(o).then(()=>null,e=>({name:e.name,message:e.message})); return x+1; });
    const v=db.exec('select f(41)')[0].values[0][0], e=await p0; T('asked in the middle of a call: refuses, the call finishes',v===42&&(e===null||e.name==='MoultRefused'),e&&e.message);
    const st=db.prepare('select f(1)'); const r=await M.shed(o); st.step(); T('JS function registered before a move is still called after it',r.moved&&st.get()[0]===2);
    let x; try{ db.run('selec'); }catch(q){ x={message:q.message}; } T('errors still work after a move',/syntax/.test(x&&x.message));
    const u=M.units[0], keep=u.info.globals; let e2=null; u.info.globals=[999]; try{ await M.shed(o); }catch(q){ e2={message:q.message}; } u.info.globals=keep; T('move fails half way: old program untouched, next move works',e2&&db.exec('select f(1)')[0].values[0][0]===2&&(await M.shed(o)).moved,e2&&e2.message.slice(0,60));
    { const box={}; const mk=()=>{ db.create_function('bad',()=>{ box.e=new Error('kept'); return 1; }); db.exec('select bad()'); }; mk(); const a=await M.shed(o); box.e=null; const b=await M.shed(o); notes.push('A kept JavaScript error made inside a call: moved '+a.moved+'; after it was dropped: '+b.moved); }
    const h0=u.mem.buffer.byteLength; let mv=0; for(let i=0;i<60;i++) mv+=(await M.shed(o)).moved; T('60 moves in a row: heap does not creep',u.mem.buffer.byteLength===h0&&db.exec('select f(3)')[0].values[0][0]===4&&mv>50,mv+' final, '+mb(h0)+' MB'); }
  { const b=new Uint8Array([0,0x61,0x73,0x6d,1,0,0,0,5,4,1,3,1,2]); const e=err(()=>L.rewrite(b)); T('threads: refused, still runs as before',e&&/threads/.test(e.message)&&!!new WebAssembly.Instance(new WebAssembly.Module(b),{}).exports,e&&e.message); }
  for(const every of [0,1000,100,30,10]){ const {LuaFactory}=require(N+'wasmoon'); const n0=M.units.length; const l=await new LuaFactory().createEngine(); const unit=M.units[n0];
    l.doStringSync(`big={} for i=1,1500000 do big[i]={i} end keep={} if ${every}>0 then for i=1,1500000,${Math.max(1,every)} do keep[#keep+1]=big[i] end end big=nil collectgarbage() collectgarbage()`);
    const r=await M.shed({unit}); shatter.push({'kept 1 in':every||'none','heap MB':mb(r.heap),'still held MB':mb(r.kept),'given back':Math.round(100*r.returned/r.heap)+'%'}); }
  { // by itself
    const {LuaFactory}=require(N+'wasmoon'); const n0=M.units.length, l=await new LuaFactory().createEngine(), unit=M.units[n0], got=[]; const stop=M.auto({unit,every:100,idle:400,report:r=>got.push(r)}); l.doStringSync('big={} for i=1,1000000 do big[i]={i} end big=nil collectgarbage() collectgarbage()'); for(let i=0;i<10;i++){ l.doStringSync('return 1'); await new Promise(r=>setTimeout(r,60)); } const early=got.length; await new Promise(r=>setTimeout(r,3500)); stop();
    T('auto: waits while the program is used, moves once when idle, then stays quiet',early===0&&got.filter(r=>r.moved).length===1&&got.length<=3,got.map(r=>r.moved?'moved':r.reason).join(', ')); }
  log(JSON.stringify({checks,rivals,shatter,notes})); process.exit(0);
})().catch(e=>{ log(JSON.stringify({checks:[...checks,['nasty.js finished',false,String(e.stack).slice(0,500)]],rivals,shatter,notes})); process.exit(0); });
