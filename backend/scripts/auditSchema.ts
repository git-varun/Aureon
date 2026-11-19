import {readFileSync} from 'node:fs';
import {prisma} from '../src/prisma';

// Read-only comparison of Prisma scalar contracts with PostgreSQL columns.
// Never reads account records, connection strings or encrypted credentials.
const source=readFileSync(new URL('../prisma/schema.prisma',import.meta.url),'utf8');
const scalarTypes=new Set(['String','Int','Boolean','DateTime','Decimal','Float','BigInt','Json','Bytes','jobstatus','taskrunstatus']);
const columns=await prisma.$queryRaw<Array<{table_schema:string;table_name:string;column_name:string;is_nullable:string;udt_name:string;character_maximum_length:number|null}>>`SELECT table_schema,table_name,column_name,is_nullable,udt_name,character_maximum_length FROM information_schema.columns WHERE table_schema IN ('ai','config','evaluation','market','news','notification','portfolio','public','recommendation','system','watchlist')`;
const actual=new Map(columns.map(c=>[`${c.table_schema}.${c.table_name}.${c.column_name}`,c]));
const issues:Array<{column:string;issue:string}>=[];let checked=0,models=0;
for(const match of source.matchAll(/model\s+(\w+)\s*\{([\s\S]*?)\n\}/g)){
 const [,name,body]=match,schema=body.match(/@@schema\("([^"]+)"\)/)?.[1]??'public',table=body.match(/@@map\("([^"]+)"\)/)?.[1]??name;models++;
 for(const line of body.split('\n')){
  const field=line.trim().match(/^(\w+)\s+(\w+)(\?)?(\[\])?\s*(.*)$/);if(!field||!scalarTypes.has(field[2]))continue;
  const [,fieldName,type,nullable,array,tags]=field,column=tags.match(/@map\("([^"]+)"\)/)?.[1]??fieldName,key=`${schema}.${table}.${column}`,row=actual.get(key);checked++;
  if(!row){issues.push({column:key,issue:'missing column'});continue;}
  if((row.is_nullable==='YES')!==!!nullable)issues.push({column:key,issue:`nullability differs (Prisma ${nullable?'nullable':'required'}, database ${row.is_nullable})`});
  const native=tags.match(/@db\.(\w+)(?:\((\d+)(?:,\s*\d+)?\))?/);
  const types:Record<string,string>={String:'text',Int:'int4',Boolean:'bool',DateTime:'timestamp',Decimal:'numeric',Float:'float8',BigInt:'int8',Json:'jsonb',Bytes:'bytea',jobstatus:'jobstatus',taskrunstatus:'taskrunstatus',Uuid:'uuid',VarChar:'varchar',Timestamp:'timestamp',Timestamptz:'timestamptz',Date:'date',DecimalNative:'numeric'};
  const expected=(array?'_':'')+(types[native?.[1]??type]??(native?.[1]==='Decimal'?'numeric':native?.[1]?.toLowerCase()));
  if(row.udt_name!==expected)issues.push({column:key,issue:`type differs (expected ${expected}, database ${row.udt_name})`});
  if(native?.[1]==='VarChar' && Number(native[2]||0)!==Number(row.character_maximum_length||0))issues.push({column:key,issue:`length differs (Prisma ${native[2]??'unbounded'}, database ${row.character_maximum_length??'unbounded'})`});
 }
}
const migrations=await prisma.$queryRaw<Array<{migration_name:string;finished:boolean;rolled_back:boolean}>>`SELECT migration_name,finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS rolled_back FROM public._prisma_migrations ORDER BY started_at`;
console.log(JSON.stringify({checked_at:new Date().toISOString(),models,scalar_columns_checked:checked,column_contract_issues:issues,migrations},null,2));
await prisma.$disconnect();
if(issues.length)process.exitCode=1;
