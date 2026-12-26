// Pipe-only GitHub fixture shared by the real Go client and the real Worker storage adapter.
import { createInterface } from 'node:readline';
import { createHash, randomUUID } from 'node:crypto';
import { githubStore } from '../../cloud/github.mjs';
import { driveApi } from '../../drive.mjs';
const sha = b => createHash('sha1').update(Buffer.from('blob '+b.length+'\0')).update(b).digest('hex');
const blobs=new Map(), trees=new Map(), commits=new Map();
function blob(b){const s=sha(b);blobs.set(s,b);return s;}
function save(map,value){const s=sha(Buffer.from(JSON.stringify(value)));map.set(s,value);return s;}
const initial=save(trees,[{path:'README.md',type:'blob',mode:'100644',sha:blob(Buffer.from('keep'))}]);
let head=save(commits,{tree:{sha:initial}}),isPrivate=true;
function reply(body,status=200){return Response.json(body,{status});}
function api(route,verb,b,raw=false){
 const url=new URL('https://fixture'+route),p=url.pathname;
 if(!p||p==='/')return reply({private:isPrivate,id:42,permissions:{push:true}});
 if(p==='/git/ref/heads/main')return reply({object:{sha:head}});
 if(p==='/git/refs/heads/main'){if(b.force!==false||commits.get(b.sha).parents[0]!==head)return reply({},409);head=b.sha;return reply({object:{sha:head}});}
 if(p==='/git/blobs')return reply({sha:blob(Buffer.from(b.content,b.encoding==='base64'?'base64':'utf8'))});
 if(p.startsWith('/git/blobs/')){const v=blobs.get(p.slice(11));return raw?new Response(v):reply({content:v.toString('base64')});}
 if(p==='/git/trees'){
   let a=b.base_tree?structuredClone(trees.get(b.base_tree)):[];
   for(const item of b.tree){a=a.filter(e=>e.path!==item.path);const s=item.content!==undefined?blob(Buffer.from(item.content)):item.sha;
    a.push({path:item.path,mode:item.mode,type:item.type,sha:s,size:blobs.get(s)?.length});}
   return reply({sha:save(trees,a)});
 }
 if(p.startsWith('/git/trees/'))return reply({tree:trees.get(p.slice(11)),truncated:false});
 if(p==='/git/commits')return reply({sha:save(commits,{tree:{sha:b.tree},parents:b.parents})});
 if(p.startsWith('/git/commits/'))return reply(commits.get(p.slice(13)));
 if(p==='/contents/cloudnest/db.json'){
  const root=trees.get(commits.get(url.searchParams.get('ref')).tree.sha);
  if(!root.some(x=>x.path==='README.md'))throw Error('unrelated repo data lost');
  const item=root.find(x=>x.path==='cloudnest/db.json');return reply(item||{},item?200:404);
 }
 if(p==='/contents/pc-nas.json')return reply({},404);
 throw Error(verb+' '+route);
}
globalThis.fetch=async(url,init)=>api(String(url).split('/repos/test/nas')[1],init.method,init.body&&JSON.parse(init.body),init.headers.Accept.includes('raw'));
const store=githubStore({GITHUB_REPO:'test/nas',GITHUB_TOKEN:'fixture',GITHUB_BRANCH:'main'});
for await(const line of createInterface({input:process.stdin})){
 try{
  const {route,method,body}=JSON.parse(line);let response;
  if(route.startsWith('/__web/')){
   const path=route.slice(6);const url='https://drive.test'+path;const req=new Request(url,{method,headers:{origin:'https://drive.test','content-type':'application/json'},body:body?JSON.stringify(body):undefined});
   response=await driveApi(req,store,randomUUID);
  }else if(route==='/__private'){isPrivate=body.value;response=reply({});}
  else response=api(route,method,body);
  process.stdout.write(JSON.stringify({status:response.status,body:(await response.text())})+'\n');
 }catch(e){process.stdout.write(JSON.stringify({status:500,body:String(e.stack)})+'\n');}
}
