/* Real programs, each run as a seeded list of steps. step(i) returns a value that goes into a checksum.
   spike()/drop(): a big temporary job and its end. */
const N=__dirname+'/npm/node_modules/', fs=require('fs');
function rnd(seed){ let a=seed|0; return ()=>{ a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
const W={};
W.sqlite=async()=>{ const SQL=await require(N+'sql.js')(); const db=new SQL.Database(), r=rnd(1); db.run("attach ':memory:' as m; create table m.t(k integer primary key,v text); create temp table log(x)");
  db.create_function('js3',x=>x*3); const ins=db.prepare('insert or replace into m.t values(?,?)'), sel=db.prepare('select count(*),sum(js3(k)),max(v) from m.t where k>?'); db.run('begin');
  const cur=db.prepare('with recursive c(i) as (select 1 union all select i+1 from c) select i*i from c'); // never finished: a half-read answer stays open
  return {opt:{malloc:SQL._malloc,free:SQL._free}, step(i){ for(let j=0;j<20;j++) ins.run([r()*5000|0,'v'+(r()*1e9|0).toString(36).repeat(1+r()*40|0)]); if(i%3===0) db.run('delete from m.t where k%7='+(i%7)); db.run('insert into temp.log values('+i+')'); cur.step(); const v=sel.get([r()*5000|0]); sel.reset(); let e=''; if(i%10===0) try{ db.run('select nope'); }catch(x){ e=x.message; } return [v,cur.get(),e]; },
    spike(){ db.exec('with recursive c(i) as (select 1 union all select i+1 from c where i<150) select length(group_concat(hex(randomblob(500000)))) from c'); }, drop(){} }; };
W.lua=async()=>{ const {LuaFactory}=require(N+'wasmoon'); const l=await new LuaFactory().createEngine(); l.global.set('js',x=>x+0.5);
  l.doStringSync(`local s=12345; function r(n) s=(s*1103515245+12345)%2147483648; return s%n end
   co=coroutine.wrap(function() local i=0 while true do i=i+js(i%3) coroutine.yield(i) end end) t={}
   function step(i) for j=1,200 do local k=r(3000) t[k]={k,string.rep(tostring(r(999)),1+r(9))} if r(2)==0 then t[r(3000)]=nil end end
     local n,h=0,0 for k=0,2999 do local v=t[k] if v then n=n+1 h=(h*31+#v[2]+v[1])%1000003 end end
     local ok,e=pcall(function() if i%5==0 then error('x'..i) end end) return n..':'..h..':'..co()..':'..tostring(e) end`);
  return {opt:{},step:i=>l.doStringSync('return step('+i+')'),spike:()=>l.doStringSync('big={} for i=1,2000000 do big[i]={i} end'),drop:()=>l.doStringSync('big=nil collectgarbage() collectgarbage()')}; };
W.quickjs=async()=>{ const Q=await require(N+'quickjs-emscripten').getQuickJS(); const vm=Q.newContext(); const h=vm.newFunction('js',a=>vm.newNumber(vm.getNumber(a)+0.5)); vm.setProp(vm.global,'js',h);
  const ev=c=>{ const x=vm.unwrapResult(vm.evalCode(c)); const v=vm.dump(x); x.dispose(); return v; };
  ev(`var s=99,m=new Map(),r=n=>(s=(s*48271)%2147483647)%n; function* g(){let a=0;for(;;)yield a+=js(a%2)} var it=g();
   function step(i){for(let j=0;j<200;j++){m.set(r(3000),{a:[r(9)],s:'z'.repeat(r(60))});m.delete(r(3000))} let h=0;for(const[k,v]of m)h=(h*31+k+v.s.length+v.a[0])%1000003; let e='';try{if(i%5==0)null.x}catch(x){e=String(x)} return [m.size,h,it.next().value,e]} 0`);
  const M=vm.runtime.module; return {opt:{malloc:M._malloc,free:M._free},step:i=>ev('step('+i+')'),spike:()=>ev('var big=[];for(let i=0;i<1500000;i++)big.push({i});0'),drop:()=>ev('big=null;0')}; };
W.loro=async()=>{ const L=require(N+'loro-crdt/nodejs'); const d=new L.LoroDoc(); d.setPeerId('1'); const t=d.getText('t'), m=d.getMap('m'), r=rnd(5); let ev=0, un=d.subscribe(()=>ev++); let hold=null;
  return {opt:{},step(i){ for(let j=0;j<30;j++){ t.insert(r()*(t.length+1)|0,'w'+(r()*99|0)); if(t.length>400) t.delete(r()*300|0,40); m.set('k'+(r()*50|0),r()); } d.commit(); return [t.toString(),JSON.stringify(m.toJSON()).length,d.opCount()]; },
    spike(){ hold=new L.LoroDoc(); hold.setPeerId('2'); const x=hold.getText('x'); for(let i=0;i<250000;i++) x.insert((i*7919)%(i+1),'ab'); hold.commit(); x.free&&x.free(); }, drop(){ hold.free(); hold=null; }}; };
W.automerge=async()=>{ const A=require(N+'@automerge/automerge'); let d=A.from({l:[],n:{}},{actor:'aa'}), r=rnd(6), big;
  return {opt:{poke:()=>A.free(A.init())},step(i){ d=A.change(d,{time:0},x=>{ for(let j=0;j<8;j++){ x.l.push('i'+(r()*999|0)); x.n['k'+(r()*40|0)]=r(); } if(x.l.length>60) x.l.splice(0,30); }); return JSON.stringify(d); },
    spike(){ big=A.from({l:[]},{actor:'bb'}); big=A.change(big,{time:0},x=>{ for(let i=0;i<50000;i++) x.l.push('item'+i); }); }, drop(){ A.free(big); big=null; }}; };
W.python=async()=>{ const {loadPyodide}=require(N+'pyodide'); const py=await loadPyodide({indexURL:N+'pyodide/'}); const dir=__dirname+'/wheels/';
  const sp=py.runPython('import site;site.getsitepackages()[0]'); for(const w of fs.readdirSync(dir).filter(x=>x.endsWith('.whl'))) py.unpackArchive(new Uint8Array(fs.readFileSync(dir+w)),'wheel',{extractDir:sp});
  py.globals.set('js3',x=>x*3); await py.runPythonAsync(`import numpy as np, msgpack, random, re, json
rng=np.random.default_rng(3); random.seed(4); d={}
def g():
    a=0
    while True:
        a+=js3(a%5); yield a
it=g(); keep=np.arange(2000.)
def step(i):
    global keep
    keep=np.roll(keep,1)+rng.random(2000)
    for _ in range(300):
        d[random.randrange(3000)]=[random.random(),'q'*random.randrange(50)]
        d.pop(random.randrange(3000),None)
    e=''
    try:
        if i%5==0: np.linalg.inv(np.zeros((2,2)))
    except Exception as x: e=repr(x)
    m=rng.random((12,12))
    return json.dumps([float(keep.sum()),len(d),sum(len(v[1]) for v in d.values()),float(np.linalg.det(m)),next(it),e,len(msgpack.packb(list(d.items())))])
`); const st=py.globals.get('step'); return {opt:{},step:i=>st(i),spike:()=>py.runPython("big=[np.full(60,i) for i in range(300000)]; big2=rng.random((3000,4000)) if 0 else np.ones((3000,4000)); 0"),drop:()=>py.runPython('del big,big2; import gc; gc.collect(); 0')}; };
module.exports={W,N,rnd};
