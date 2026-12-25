import {execSync} from 'node:child_process';import fs from 'node:fs';import path from 'node:path';
const excl=['pi-browser','pi-double-paste','pi-firefox','pi-model-profiles','pi-response-style'];
const files=execSync("git ls-files extensions",{encoding:'utf8'}).split('\n').filter(f=>/\.(ts|mjs|js|tsx)$/.test(f)&&!excl.some(e=>f.startsWith('extensions/'+e+'/')));
const set=new Set(files);const edges=[];const ext={};
const re=/(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|require\(\s*['"]([^'"]+)['"]\s*\)/g;
function res(from,s){const b=path.normalize(path.join(path.dirname(from),s));for(const c of [b,b.replace(/\.js$/,'.ts'),b+'.ts',b+'.js',b+'.mjs',b+'/index.ts',b+'/index.js'])if(set.has(c))return c;return 'UNRES:'+b}
for(const f of files){const t=fs.readFileSync(f,'utf8');let m;re.lastIndex=0;while((m=re.exec(t))){const s=m[1]||m[2]||m[3]||m[4];const line=t.slice(0,m.index).split('\n').length;const typeOnly=/^(import|export)\s+type\s/.test(m[0]);if(s.startsWith('.')){edges.push({f,t:res(f,s),line,typeOnly})}else{(ext[s.split('/').slice(0,s.startsWith('@')?2:1).join('/')]??=[]).push(f+':'+line)}}}
const adj={};for(const e of edges)(adj[e.f]??=new Set()).add(e.t);
// tarjan
let idx=0;const st=[],on=new Set(),ix={},lo={},sccs=[];
function sc(v){ix[v]=lo[v]=idx++;st.push(v);on.add(v);for(const w of adj[v]??[]){if(!(w in ix)){sc(w);lo[v]=Math.min(lo[v],lo[w])}else if(on.has(w))lo[v]=Math.min(lo[v],ix[w])}if(lo[v]===ix[v]){const c=[];let w;do{w=st.pop();on.delete(w);c.push(w)}while(w!==v);if(c.length>1)sccs.push(c)}}
for(const f of files)if(!(f in ix))sc(f);
const pkg=f=>f.split('/').slice(0,2).join('/');
const mode=process.argv[2];
if(mode==='sum'){console.log('files',files.length,'edges',edges.length,'unres',edges.filter(e=>e.t.startsWith('UNRES')).map(e=>e.f+':'+e.line+'->'+e.t));
console.log('SCCs');for(const c of sccs){console.log(' -',c.join(' | '));for(const e of edges)if(c.includes(e.f)&&c.includes(e.t))console.log('    ',e.f+':'+e.line,'->',e.t,e.typeOnly?'(type)':'')}
console.log('cross-pkg');for(const e of edges)if(pkg(e.f)!==pkg(e.t))console.log(' ',e.f+':'+e.line,'->',e.t);
console.log('ext');for(const [k,v] of Object.entries(ext))console.log(' ',k,v.length,[...new Set(v.map(x=>pkg(x)))].join(','));}
if(mode==='folders'){const fe={};for(const e of edges){if(e.t.startsWith('UNRES'))continue;const a=path.dirname(e.f),b=path.dirname(e.t);if(a!==b)(fe[a+' -> '+b]??=[]).push(e.f+':'+e.line)}for(const[k,v]of Object.entries(fe))console.log(k,v.length,v.slice(0,3).join(' '))}
if(mode==='ext'){const k=process.argv[3];for(const x of ext[k]??[])if(!/\/test\//.test(x))console.log(x)}
