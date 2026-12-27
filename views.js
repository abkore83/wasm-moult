/* node --expose-gc views.js : a write through a view that JavaScript still holds must never be lost. gc() is only used to measure, never by the library. */
const log=console.log; console.log=console.error=console.warn=()=>{}; const L=require('./lib.js'), M=L.install(), {W,N}=require('./workloads.js');
const checks=[]; const T=(n,c,x='')=>checks.push([n,!!c,String(x)]); const mb=x=>+(x/1048576).toFixed(1), tick=ms=>new Promise(r=>setTimeout(r,ms||0));
(async()=>{
  const SQL=await require(N+'sql.js')(), unit=M.units[0], o={malloc:SQL._malloc,free:SQL._free,unit}, db=new SQL.Database(); Object.defineProperty(SQL,'HEAPU8',{get:()=>new Uint8Array(unit.mem.buffer)}); db.run('create table t(a);insert into t values(1),(2),(3)');
  { // held view, raw pointer
    const p=SQL._malloc(1024); let v=SQL.HEAPU8.subarray(p,p+1024); v[0]=7; const r=await M.shed(o); v[0]=99; v[1]=5;
    T('view held by JS: move is taken back and the write arrives',!r.moved&&/view/.test(r.reason)&&SQL.HEAPU8[p]===99&&v.length===1024,r.reason+`, heap[p]=${SQL.HEAPU8[p]}`);
    v=null; const r2=await M.shed(o); T('view dropped: the same move now becomes final',r2.moved&&SQL.HEAPU8[p]===99&&SQL.HEAPU8[p+1]===5,r2.moved||r2.reason);
SQL._free(p); }
  { // program keeps being used: random calls at random moments
    let s=5; const r=n=>(s=(s*48271)%2147483647)%n; let live=true, sum=0, want=0, res=[]; const p=SQL._malloc(64); let holder=null; const bg=(async()=>{ for(let i=0;i<60;i++) res.push(await M.shed(o)); live=false; })();
    let k=0; while(live){ await tick(r(60)); if(r(4)===0) holder=r(2)?SQL.HEAPU8.subarray(p,p+64):null; const x=r(100); db.run('insert into t values('+x+')'); want+=x; if(holder){ holder[k%64]=k&255; if(SQL.HEAPU8[p+k%64]!==(k&255)) want=NaN; } k++; }
    const got=db.exec('select sum(a) from t')[0].values[0][0]-6; T('60 moves under random use and randomly held views: nothing lost',got===want,`${k} rounds of use, ${res.filter(x=>x.moved).length} final, ${res.filter(x=>!x.moved).length} taken back`); }
  { // malloc that throws half way
    db.exec('select length(hex(randomblob(60000000)))'); const u0=M.units.length; const base=(await M.shed({...o,sizes:[65536]})).kept; db.exec('select length(hex(randomblob(60000000)))'); let n=0,e; try{ await M.shed({...o,sizes:[65536],malloc:s=>{ if(++n>400) throw new Error('abort'); return SQL._malloc(s); }}); }catch(x){ e=x.message; } const r=await M.shed({...o,sizes:[65536]});
    T('malloc throws half way through: every borrowed block is given back',e==='abort'&&Math.abs(r.kept-base)<2e6,`kept ${mb(r.kept)} MB after the failure, ${mb(base)} MB in the control`); }
  { // a real package that keeps a view for its whole life
    const n0=M.units.length, Q=await require(N+'quickjs-emscripten').getQuickJS(), vm=Q.newContext(), m=vm.runtime.module, unit=M.units[n0]; const names=()=>{ const h=vm.unwrapResult(vm.evalCode('({a:1,b:2,c:3})')); const l=vm.unwrapResult(vm.getOwnPropertyNames(h)); const a=[...l].map(x=>vm.getString(x)).join(); return a; };
    const a=names(); const r=await M.shed({malloc:m._malloc,free:m._free,unit}); let b; try{ b=names(); }catch(x){ b='broken: '+String(x).slice(0,60); } T('quickjs-emscripten keeps a view for ever: Moult steps back, the package still works',a==='a,b,c'&&b===a&&!r.moved,r.reason); }
  { const n0=M.units.length, py=await require(N+'pyodide').loadPyodide({indexURL:N+'pyodide/'}), unit=M.units[n0], opt={unit,limit:8000}; let b=py.runPython('ba=bytearray(b"abcdefgh"); ba').getBuffer('u8'); const r=await M.shed(opt); b.data[0]=90; T('Pyodide getBuffer() held over a move: the write arrives',py.runPython('ba[0]')===90&&!r.moved,r.reason);
    b.release(); b=null; let r2; for(let i=0;i<3;i++){ r2=await M.shed(opt); if(r2.moved) break; } T('Pyodide: after release() the move becomes final',r2.moved&&py.runPython('bytes(ba)').toString()!=='',r2.moved||r2.reason);
    const p=py.runPythonAsync(`import asyncio
acc=[]
async def w(i):
    for k in range(5):
        await asyncio.sleep(0.05); acc.append(i*k)
    return i
sum(await asyncio.gather(*[w(i) for i in range(20)]))`); let k=0; const more=(async()=>{ for(let i=0;i<4;i++){ await M.shed({...opt,tries:1}); k++; } })(); const v=await p; await more; T('Pyodide asleep in asyncio during moves',v===190,`${k} attempts`); }
  log(JSON.stringify({checks})); process.exit(0);
})().catch(e=>{ log(JSON.stringify({checks:[...checks,['views.js finished',false,String(e.stack).slice(0,600)]]})); process.exit(0); });
