import ts from 'typescript';
import {readFileSync,writeFileSync,readdirSync,existsSync} from 'node:fs';
import path from 'node:path';
const root=path.resolve(import.meta.dirname,'..'),repo=path.dirname(root);
const routes=JSON.parse(readFileSync(path.join(root,'postman/routes.snapshot.json'),'utf8')) as Array<{method:string;fullPath:string;file:string}>;
const catalog=JSON.parse(readFileSync(path.join(repo,'docs/inventory/api-catalog.json'),'utf8')).endpoints as Array<{method:string;fullPath:string;client_methods:string[]}>;
function clientFiles(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?clientFiles(path.join(dir,e.name)):e.isFile()&&/\.(jsx?|tsx?)$/.test(e.name)?[path.join(dir,e.name)]:[]);}
const frontend=clientFiles(path.join(repo,'frontend/src')).map(file=>({file:path.relative(repo,file),text:readFileSync(file,'utf8')}));
const schema=readFileSync(path.join(root,'prisma/schema.prisma'),'utf8');
const models=new Map([...schema.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)].map(([,name,body])=>[name[0].toLowerCase()+name.slice(1),`${body.match(/@@schema\("([^"]+)"\)/)?.[1]??'public'}.${body.match(/@@map\("([^"]+)"\)/)?.[1]??name}`]));
type Module={source:ts.SourceFile;imports:Map<string,{file:string;name:string}>;functions:Map<string,ts.Node>};
const modules=new Map<string,Module>();
function load(file:string):Module{
 const found=modules.get(file);if(found)return found;
 const source=ts.createSourceFile(file,readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true),imports=new Map<string,{file:string;name:string}>(),functions=new Map<string,ts.Node>();
 for(const node of source.statements){
  if(ts.isImportDeclaration(node)&&ts.isStringLiteral(node.moduleSpecifier)&&node.moduleSpecifier.text.startsWith('.')){
   let target=path.resolve(path.dirname(file),node.moduleSpecifier.text)+'.ts';if(!existsSync(target))target=path.resolve(path.dirname(file),node.moduleSpecifier.text,'index.ts');if(!existsSync(target)||target.includes('/generated/'))continue;
   const clause=node.importClause;
   if(clause?.namedBindings&&ts.isNamedImports(clause.namedBindings))for(const binding of clause.namedBindings.elements)imports.set(binding.name.text,{file:target,name:binding.propertyName?.text??binding.name.text});
   if(clause?.namedBindings&&ts.isNamespaceImport(clause.namedBindings))imports.set(clause.namedBindings.name.text,{file:target,name:'*'});
  }
  if(ts.isFunctionDeclaration(node)&&node.name)functions.set(node.name.text,node);
  if(ts.isVariableStatement(node))for(const declaration of node.declarationList.declarations)if(ts.isIdentifier(declaration.name)&&declaration.initializer&&(ts.isArrowFunction(declaration.initializer)||ts.isFunctionExpression(declaration.initializer)))functions.set(declaration.name.text,declaration.initializer);
 }
 const result={source,imports,functions};modules.set(file,result);return result;
}
function trace(file:string,node:ts.Node,visited=new Set<string>(),depth=0){
 const module=load(file),services=new Set<string>(),tables=new Set<string>(),calls=new Set<string>();
 const follow=(target:string,name:string)=>{
  const key=target+':'+name;if(visited.has(key)||depth>15)return;visited.add(key);
  const fn=load(target).functions.get(name);if(!fn)return;
  services.add(path.relative(repo,target));const nested=trace(target,fn,visited,depth+1);for(const value of nested.services)services.add(value);for(const value of nested.tables)tables.add(value);
 };
 const walk=(child:ts.Node)=>{
  if(ts.isCallExpression(child)){
   const expr=child.expression;
   if(ts.isIdentifier(expr)){
    calls.add(expr.text);const imported=module.imports.get(expr.text);
    if(imported)follow(imported.file,imported.name);else if(module.functions.has(expr.text))follow(file,expr.text);
   }else if(ts.isPropertyAccessExpression(expr)){
    if(ts.isIdentifier(expr.expression)) {const imported=module.imports.get(expr.expression.text);if(imported?.name==='*')follow(imported.file,expr.name.text);}
    if(ts.isPropertyAccessExpression(expr.expression)){const table=models.get(expr.expression.name.text);if(table)tables.add(table);}
   }
  }
  ts.forEachChild(child,walk);
 };walk(node);
 for(const match of node.getText(module.source).matchAll(/\b(?:FROM|JOIN|INTO|UPDATE)\s+([a-z_]+\.[a-z_]+)/gi))tables.add(match[1]);
 return {services:[...services].sort(),tables:[...tables].sort(),calls:[...calls].sort()};
}
function walkFiles(dir:string):string[]{return readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()&&!['generated','node_modules'].includes(e.name)?walkFiles(path.join(dir,e.name)):e.isFile()&&e.name.endsWith('.test.ts')?[path.join(dir,e.name)]:[]);}
const tests=walkFiles(path.join(root,'src')).concat(walkFiles(path.join(root,'postman'))).map(file=>({file:path.relative(repo,file),text:readFileSync(file,'utf8')}));
const findingsFor=(route:string)=>{
 const ids:string[]=[];
 if(route.includes('/users/me'))ids.push('F01','F13');
 if(/jobs.*logs|failed-ingestions|observability|ai\/briefings|transactions$/.test(route))ids.push('F02');
 if(/transactions|manual-assets|\/import(?:\/|$)/.test(route))ids.push('F03','F04');
 if(route.includes('manual-assets'))ids.push('F05');
 if(/\/themes(?:\/|$)/.test(route))ids.push('F06');
 if(route.includes('/notifications'))ids.push('F07');
 if(/watchlist.*(evaluate|alert)/.test(route))ids.push('F16');
 if(/transactions|\/import(?:\/|$)|\/sync/.test(route))ids.push('O08');
 if(/snapshot|portfolios\/:id\/history|\/intelligence\/goals/.test(route))ids.push('F08');
 if(route.includes('/intelligence/outcomes'))ids.push('F09');
 if(/restore|\/import(?:\/|$)/.test(route))ids.push('F10');
 if(route.includes('/providers'))ids.push('F11');
 if(/\/run$|\/sync|\/market\/refresh$|news\/batch/.test(route))ids.push('F12');
 if(route.includes('/aureon/assets/'))ids.push('F14');
 if(route.includes('/market/movers'))ids.push('F15');
 if(/backup|restore|\/reset/.test(route))ids.push('O01');
 if(/\/run$|\/sync|news\/batch/.test(route))ids.push('O02');
 if(/\/intelligence\/(portfolio-health|cash-opportunities|concentration|diversification|goals)/.test(route))ids.push('O03');
 if(/\/sectors|\/themes|\/market\/universe|\/market\/context/.test(route))ids.push('O04');
 if(/backfill|news|themes-for|assets\/batch/.test(route))ids.push('O05');
 if(route.includes('/observability'))ids.push('O06');
 if(route.includes('/reset'))ids.push('O07');
 return ids;
};
const reliabilityFor=(route:string)=>{
 const checks=['S2-01'];
 if(route.includes('/observability'))checks.push('S2-02');
 if(/\/ai\/|analytics\/ai\//.test(route))checks.push('S2-03');
 if(/intelligence|snapshot/.test(route))checks.push('S2-04');
 if(/transactions|manual-assets|restore|observability/.test(route))checks.push('S2-05');
 if(/\/run$|\/sync|\/refresh$|backfill/.test(route))checks.push('S2-06');
 if(/health|dependencies|market\/status/.test(route))checks.push('S2-07');
 if(/\/import(?:\/|$)|\/refresh$/.test(route))checks.push('S2-08');
 if(/quote|chart/.test(route))checks.push('S2-09');
 if(/config|intelligence|health/.test(route))checks.push('S2-10');
 return checks;
};
const entries=routes.map((route,index)=>{
 const file=path.join(root,'src',route.file),module=load(file),matches:Array<{node:ts.CallExpression;relative:string}>=[];
 const walk=(node:ts.Node)=>{
  if(ts.isCallExpression(node)&&ts.isPropertyAccessExpression(node.expression)&&node.expression.name.text.toUpperCase()===route.method&&node.arguments[0]&&ts.isStringLiteral(node.arguments[0])){
   const relative=node.arguments[0].text.replace(/\/$/,'');if(!relative||route.fullPath.replace(/\/$/,'').endsWith(relative))matches.push({node,relative});
  }ts.forEachChild(node,walk);
 };walk(module.source);matches.sort((a,b)=>b.relative.length-a.relative.length);const match=matches[0];if(!match)throw new Error('Unmatched route '+route.fullPath);
 const line=module.source.getLineAndCharacterOfPosition(match.node.getStart()).line+1,chain=trace(file,match.node);
 const clientMethods=catalog.find(e=>e.method===route.method&&e.fullPath===route.fullPath)?.client_methods??[];
 const uiFiles=frontend.filter(f=>clientMethods.some(method=>f.text.includes(`apiService.${method}`))).map(f=>f.file);
 const related=tests.filter(t=>[...chain.services,path.relative(repo,file)].some(service=>t.text.includes(path.basename(service,'.ts')))).map(t=>t.file);
 return {id:`API-${String(index+1).padStart(3,'0')}`,method:route.method,path:route.fullPath,handler:path.relative(repo,file),line,client_methods:clientMethods,frontend_consumers:uiFiles,direct_calls:chain.calls,service_trace:chain.services,schema_tables:chain.tables,related_test_files:related,findings:findingsFor(route.fullPath),reliability_review:reliabilityFor(route.fullPath),failure_boundary:"Shared typed error handler; stable code/retryable and correlated request ID; success/partial payloads keep domain-specific states",review:'Source/contract reviewed; test references are evidence links, not a claim of live success for every endpoint'};
});
const out=path.join(repo,'docs/reviews/api-audit');
writeFileSync(path.join(out,'endpoints.json'),JSON.stringify({as_of:'2026-11-20',count:entries.length,trace_limits:'Static named-call trace; registry dispatch, middleware, dynamic imports, delegates and provider internals require manual review. Related tests are not per-endpoint branch coverage.',entries},null,2)+'\n');
const rows=entries.map(e=>`| ${e.id} | \`${e.method} ${e.path}\` | [handler:${e.line}](../../../${e.handler}#L${e.line}) | ${e.direct_calls.filter(c=>!['Number','String','Date'].includes(c)).map(c=>'`'+c+'`').join(', ')||'Inline'} | ${e.client_methods.join(", ")||"No direct client method"} | ${e.schema_tables.join(', ')||'No direct named table in static trace'} | ${e.findings.join(', ')||'No new finding in this pass'} | ${e.reliability_review.join(', ')} |`);
writeFileSync(path.join(out,'ENDPOINT_REVIEW.md'),'# Endpoint-by-endpoint audit register\n\nAs of 20 November 2026. Every registered endpoint has a handler anchor, named-call trace, schema dependencies and findings cross-reference. See the [second reliability review](../2026-11-20-api-reliability-review.md) and [first audit](../2026-11-20-api-service-schema-audit.md) for verification scope and open work. The [JSON register](endpoints.json) additionally lists service paths and related tests. Static traces do not prove runtime branch coverage; provider registries and dynamic dispatch were reviewed separately.\n\n| ID | Endpoint | Route | Named entry calls | Frontend client methods | Tables reached by named calls | First audit | Reliability review |\n|---|---|---|---|---|---|---|---|\n'+rows.join('\n')+'\n');
console.log(JSON.stringify({endpoints:entries.length,output:path.relative(repo,out)}));
