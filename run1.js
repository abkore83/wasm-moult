/* child: node --expose-gc run1.js <program> <steps> <mode: plain|installed|shed> -> one JSON line */
const [,,name,steps,mode]=process.argv, fs=require('fs'), crypto=require('crypto');
const M=mode==='plain'?null:require('./lib.js').install(); console.error=()=>{}; const log=console.log; console.log=()=>{}; console.warn=()=>{};
const rss=()=>+fs.readFileSync('/proc/self/status','utf8').match(/VmRSS:\s+(\d+)/)[1]/1024;
const rest=async()=>{ for(let i=0;i<4;i++){ gc(); await new Promise(r=>setTimeout(r,40)); } };
(async()=>{ const {W}=require('./workloads.js'); const p=await W[name](), h=crypto.createHash('sha256'), out={name,mode,sheds:0,same:0};
  const one=async(o={})=>{ let eq=true; const r=await M.shed({...p.opt,...o,onBuilt:(a,b,runs)=>{ eq=true; for(const [x,y] of runs) if(Buffer.compare(Buffer.from(a,x,y-x),Buffer.from(b,x,y-x))) eq=false; }}); out.sheds++; if(eq) out.same++; if(r.moved) out.moved=(out.moved||0)+1; else { out.why=out.why||{}; out.why[r.reason]=(out.why[r.reason]||0)+1; } return r; };
  const n=+steps; const t0=performance.now();
  for(let i=0;i<n;i++){ h.update(JSON.stringify(p.step(i))||''); if(mode==='shed'&&i%7===3) await one(); }
  out.stepMs=performance.now()-t0; await rest(); out.rss0=rss();
  p.spike(); await rest(); out.rssPeak=rss(); p.drop(); await rest(); out.rssAfterFree=rss();
  if(mode==='shed'){ out.report=await one(); await rest(); out.rssAfterShedBeforeUse=rss(); }
  for(let i=n;i<n+20;i++) h.update(JSON.stringify(p.step(i))||''); await rest(); out.rssEnd=rss();
  out.hash=h.digest('hex').slice(0,16); log(JSON.stringify(out)); process.exit(0);
})().catch(e=>{ log(JSON.stringify({name,mode,error:String(e.stack).slice(0,400)})); process.exit(1); });
