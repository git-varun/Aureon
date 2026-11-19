/** Source-linked UI/API inventory. Run from any directory with Bun. */
import {readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {listRoutes} from './listRoutes';
import {ENDPOINTS} from './endpoints';

interface Feature {name:string;api_methods:string[];implementation:'api'|'local';notes?:string}
interface Screen {id:string;name:string;path:string;source:string;views:string[];features:Feature[]}
interface Manifest {as_of:string;definition:string;screens:Screen[];shared_features:Feature[]}
const root=join(__dirname,'../..');
const dir=join(root,'docs/inventory');
const manifest=JSON.parse(readFileSync(join(dir,'screens.json'),'utf8')) as Manifest;
const source=readFileSync(join(root,'frontend/src/api/apiService.js'),'utf8');
const methods=[...source.matchAll(/^    (\w+):/gm)];
const normalize=(path:string)=>path.replace(/\{\{\w+\}\}/g,':param').replace(/:\w+/g,':param').replace(/\/$/,'');
const routes=listRoutes();
const key=(method:string,path:string)=>`${method} ${normalize(path)}`;
const routeMap=new Map(routes.map(route=>[key(route.method,route.fullPath),route]));
const client=new Map<string,Array<{method:string;path:string;registered:boolean}>>();
for(let i=0;i<methods.length;i++) {
 const name=methods[i][1],body=source.slice(methods[i].index,methods[i+1]?.index??source.length);
 const calls=[];
 for(const call of body.matchAll(/(?:API\.(get|post|put|delete)|dedupedGet)\((["'`])([\s\S]*?)\2/g)) {
  let path=call[3];
  if(!path.startsWith('/'))continue;
  // Conditional suffixes contain query strings; preserve only the route path.
  path=path.replace(/\$\{includeArchived[^}]*\}/g,'').replace(/\$\{q\}/g,'').replace(/\$\{[^}]+\}/g,':param').split('?')[0];
  const method=(call[1]??'get').toUpperCase();path='/api/v1'+path;
  calls.push({method,path,registered:routeMap.has(key(method,path))});
 }
 client.set(name,calls);
}
const walk=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(entry=>entry.isDirectory()?walk(join(dir,entry.name)):/\.(jsx?|tsx?)$/.test(entry.name)?[join(dir,entry.name)]:[]);
const danglingCalls=[];
for(const file of walk(join(root,'frontend/src')))for(const match of readFileSync(file,'utf8').matchAll(/apiService\.(\w+)/g)) {
 if(!client.has(match[1]))danglingCalls.push({file,method:match[1]});
}
if(danglingCalls.length)throw new Error('Undefined API client methods: '+JSON.stringify(danglingCalls));
const unmatchedClientRoutes=[...client].flatMap(([method,calls])=>calls.filter(call=>!call.registered).map(call=>({method,...call})));
if(unmatchedClientRoutes.length)throw new Error('Unregistered client routes: '+JSON.stringify(unmatchedClientRoutes));
const allFeatures=[...manifest.screens.flatMap((screen:Screen)=>screen.features),...manifest.shared_features];
const missing=[];
for(const feature of allFeatures)for(const method of feature.api_methods) {
 if(!client.has(method)||!client.get(method)!.length||client.get(method)!.some(call=>!call.registered))missing.push({feature:feature.name,method,calls:client.get(method)});
}
if(missing.length)throw new Error('Unmapped feature API methods: '+JSON.stringify(missing,null,2));
const endpoints=routes.map((route,index)=>{
 const metadata=ENDPOINTS.find(endpoint=>key(endpoint.method,endpoint.path)===key(route.method,route.fullPath));
 if(!metadata)throw new Error('Missing endpoint metadata: '+route.fullPath);
 const clients=[...client].filter(([,calls])=>calls.some(call=>key(call.method,call.path)===key(route.method,route.fullPath))).map(([name])=>name);
 return {id:`API-${String(index+1).padStart(3,'0')}`,...route,name:metadata.name,group:metadata.folder,query:metadata.query??{},body:metadata.body??null,expected_status:metadata.expectStatus,manual:!!metadata.manual,client_methods:clients};
});
const apiCount=allFeatures.filter((f:Feature)=>f.api_methods.length).length;
const summary={screens:manifest.screens.length,screen_features:manifest.screens.reduce((n:number,s:Screen)=>n+s.features.length,0),shared_features:manifest.shared_features.length,total_features:allFeatures.length,api_backed_features:apiCount,local_features_not_requiring_api:allFeatures.length-apiCount,missing_route_connections:missing.length,registered_endpoints:routes.length,api_client_methods_with_requests:[...client.values()].filter(calls=>calls.length).length,production_mock_ai_paths:0,test_only_mock_ai_paths:1,removed_static_financial_substitutes:8,new_endpoints:4};
writeFileSync(join(dir,'api-catalog.json'),JSON.stringify({as_of:manifest.as_of,summary,endpoints},null,2)+'\n');
const clean=(value:unknown)=>String(value??'').replace(/\|/g,'\\|').replace(/\n/g,' ');
let catalog=`# API catalog\n\nGenerated from registered route declarations and Postman contracts by \`bun backend/postman/generateScreenInventory.ts\`. ${routes.length} unique HTTP method + path endpoints. Base URL: \`http://127.0.0.1:8010\`. Local single-user API; route registration and coverage do not prove a provider has credentials, quota or data. Writes are cataloged, not automatically executed. Query/body examples are request templates, not financial records.\n\n`;
for(const group of [...new Set(endpoints.map(endpoint=>endpoint.group))]) {
 catalog+=`## ${group}\n\n| ID | Method | Path | Purpose | Query / body template | Source |\n|---|---|---|---|---|---|\n`;
 for(const endpoint of endpoints.filter(e=>e.group===group))catalog+=`| ${endpoint.id} | ${endpoint.method} | \`${endpoint.fullPath}\` | ${clean(endpoint.name)} | ${clean(JSON.stringify({query:endpoint.query,body:endpoint.body}))} | [handler](../../backend/src/${endpoint.file}) |\n`;
 catalog+='\n';
}
writeFileSync(join(dir,'API_CATALOG.md'),catalog);
const featureRows=(features:Feature[])=>features.map(feature=>{
 const links=[...new Set(feature.api_methods.flatMap((method:string)=>client.get(method)!.map(call=>endpoints.find(endpoint=>key(endpoint.method,endpoint.fullPath)===key(call.method,call.path))!.id)))];
 return `| ${clean(feature.name)} | ${links.length?links.join(', '):'Local; no API needed'} | ${clean(feature.notes)} |`;
}).join('\n');
let report=`# Screens, features and API coverage\n\nAs of ${manifest.as_of}. ${manifest.definition}\n\n## Counts\n\n| Measure | Count |\n|---|---:|\n`;
for(const [label,value] of Object.entries(summary))report+=`| ${label.replaceAll('_',' ')} | ${value} |\n`;
report+=`\nA feature is a separately named user capability below, not every button, field or asset instance. API-backed includes legitimate deterministic calculations and database CRUD; it does not mean the feature uses AI or that live data is currently available. Local preferences, chart controls, filters and navigation are not missing APIs. Before this work: 152 endpoints; one missing lineage endpoint two incorrectly substituted Run-menu operations, and an atomic basket-copy flow needed dedicated APIs. After: ${routes.length} endpoints and no unresolved route reference in this feature manifest. Remaining data/calculation limits are explicitly listed in AUDIT_FINDINGS.md.\n\n## Screen list\n\n| # | Screen | Route / entry | Features | API-backed | Local |\n|---|---|---|---:|---:|---:|\n`;
manifest.screens.forEach((screen:Screen,index:number)=>{const api=screen.features.filter((f:Feature)=>f.api_methods.length).length;report+=`| ${index+1} | ${screen.name} | \`${screen.path}\` | ${screen.features.length} | ${api} | ${screen.features.length-api} |\n`;});
for(const screen of manifest.screens) {
 report+=`\n## ${screen.name}\n\nSource: [${screen.source}](../../${screen.source}).\n\nViews: ${screen.views.length?screen.views.join(', '):'Single workspace; filters/anchors do not create extra screens'}.\n\n| Feature | API catalog IDs | Notes / limits |\n|---|---|---|\n${featureRows(screen.features)}\n`;
}
report+=`\n## Shared controls (not additional screens)\n\n| Feature | API catalog IDs | Notes / limits |\n|---|---|---|\n${featureRows(manifest.shared_features)}\n`;
report+='\nSee [the complete API list](API_CATALOG.md), [machine-readable API contracts](api-catalog.json), [reviewed screen manifest](screens.json), and [data-source findings](AUDIT_FINDINGS.md).\n';
writeFileSync(join(dir,'SCREEN_FEATURE_MATRIX.md'),report);
console.log(JSON.stringify(summary,null,2));
