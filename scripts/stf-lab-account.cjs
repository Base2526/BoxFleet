/* global document */
const {chromium}=require("playwright-core"),fs=require("node:fs/promises"),path=require("node:path");
(async()=>{
 const name=process.argv[2],dir=process.env.BOX_STF_LAB;
 if(!dir||!["boxqa","boxother"].includes(name))throw Error("Set BOX_STF_LAB and choose boxqa or boxother");
 const b=await chromium.launch({channel:"chrome"}),base="http://127.0.0.1:17101";
 try{const c=await b.newContext(),p=await c.newPage();await p.goto(base+"/auth/mock/");
 const redirect=await p.evaluate(async name=>{
   const r=await fetch("/auth/api/v1/mock",{method:"POST",headers:{accept:"application/json","content-type":"application/json","x-xsrf-token":decodeURIComponent(document.cookie.match(/XSRF-TOKEN=([^;]+)/)?.[1]||"")},body:JSON.stringify({name,email:name+"@example.test"})});const j=await r.json();if(!j.success)throw Error("lab authentication refused");return j.redirect;
 },name);if(new URL(redirect).origin!==base)throw Error("Unexpected lab origin");await p.goto(redirect);
 const id=await p.evaluate(async()=>{const r=await fetch("/api/v1/user/accessTokens?title=box-lab",{method:"POST",headers:{"x-xsrf-token":decodeURIComponent(document.cookie.match(/XSRF-TOKEN=([^;]+)/)?.[1]||"")}});const j=await r.json();if(!j.token?.id)throw Error("STF did not issue a token");return j.token.id;});
 await fs.writeFile(path.join(dir,name+".json"),JSON.stringify({token:id,cookies:await c.cookies(base)}),{mode:0o600,flag:"wx"});
 }finally{await b.close();}
})().catch(e=>{console.error(e.message);process.exitCode=1;});
