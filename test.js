/* cd npm && npm ci && cd .. && node test.js     (about 3 minutes) */
const {execFileSync,execSync}=require('child_process'), fs=require('fs'), path=require('path'); const L=require('./lib.js'); 
let ok=0,bad=0; const T=(n,c,x='')=>{ c?ok++:bad++; console.log((c?'ok   ':'FAIL ')+n+(x?'  '+x:'')); };
const run=(f,...a)=>JSON.parse(execFileSync('node',['--expose-gc',path.join(__dirname,f),...a.map(String)],{maxBuffer:1e8,timeout:900000,stdio:['ignore','pipe','ignore']}).toString().trim().split('\n').pop());
const files=execSync('find '+__dirname+'/npm -name "*.wasm" -size +20k').toString().trim().split('\n');
T('rewritten real .wasm files are valid',files.every(f=>WebAssembly.validate(L.rewrite(fs.readFileSync(f)).bytes)),files.length+' files');
{ let good=true,s=7; const r=n=>(s=(s*48271)%2147483647)%n;
  for(let k=0;k<300;k++){ const n=1+r(12), a=new Uint8Array(n*65536), b=new Uint8Array(n*65536); for(let j=0;j<r(30);j++){ const o=r(a.length),l=r(9000); for(let i=o;i<Math.min(a.length,o+l);i++) a[i]=r(3)?r(256):0; } if(r(2)) a[4096*r(n*16)+4095]=1;
    const top=r(b.length); for(let i=0;i<top;i+=1+r(2000)) b[i]=9; L.moveMemory(a.buffer,b.buffer,top); if(Buffer.compare(Buffer.from(a.buffer),Buffer.from(b.buffer))) good=false; }
  T('page copy equals a full copy, 300 random memories',good); }
for(const [w,n] of [['sqlite',200],['lua',120],['quickjs',80],['loro',120],['automerge',60],...(fs.existsSync(path.join(__dirname,'wheels'))?[['python',40]]:[])]){
  const a=run('run1.js',w,n,'plain'), b=run('run1.js',w,n,'shed');
  T(w+': same answers as a run that was never moved',!a.error&&!b.error&&a.hash===b.hash,`${b.sheds} moves tried, ${b.moved||0} final`+(b.why?', taken back: '+JSON.stringify(b.why):'')+(b.error||''));
  T(w+': new memory equals the old one outside borrowed blocks, every time',b.same===b.sheds&&b.sheds>5); }
const v=run('views.js'); for(const [k,c,x] of v.checks) T(k,c,x);
const n=run('nasty.js'); for(const [k,c,x] of n.checks) T(k,c,x); console.log('\nShattered heap: one small object in every so many stays alive'); console.table(n.shatter); console.log(n.notes.join('\n'));
console.log(`\n${ok} passed, ${bad} failed`); process.exit(bad?1:0);
