import {afterAll,describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {prisma} from '../../prisma';
import {lockPersonalDataWrites} from './destructiveWrite';
import {storeBackupReceipt,consumeBackupReceipt,tryAcquireResetLock,releaseResetLock} from './resetRedis';
const ids=[randomUUID(),randomUUID()];
afterAll(async()=>{await prisma.portfolio.deleteMany({where:{id:{in:ids}}});});
function gate(){let resolve!:()=>void;const promise=new Promise<void>(r=>{resolve=r;});return{promise,resolve};}
describe('destructive transaction boundary',()=>{
 it('blocks normal writes while allowing SELECT and serializes another destructive transaction',async()=>{
  const entered=gate(),release=gate();
  const locked=prisma.$transaction(async tx=>{await lockPersonalDataWrites(tx);entered.resolve();await release.promise;},{timeout:15000});
  await entered.promise;
  let writeFinished=false,secondEntered=false;
  const now=new Date();
  const write=prisma.portfolio.create({data:{id:ids[0],name:'Lock fixture',createdAt:now,updatedAt:now}}).then(()=>{writeFinished=true;});
  const second=prisma.$transaction(async tx=>{await lockPersonalDataWrites(tx);secondEntered=true;},{timeout:15000});
  try{
   await prisma.portfolio.count();
   await new Promise(r=>setTimeout(r,50));expect(writeFinished).toBe(false);expect(secondEntered).toBe(false);
  }finally{release.resolve();await Promise.all([locked,write,second]);}
  expect(writeFinished).toBe(true);expect(secondEntered).toBe(true);
 });
 it('times out before deleting data when an earlier ordinary writer holds a conflicting table lock',async()=>{
  const entered=gate(),release=gate(),now=new Date();
  const writer=prisma.$transaction(async tx=>{await tx.portfolio.create({data:{id:ids[1],name:'Preserved fixture',createdAt:now,updatedAt:now}});entered.resolve();await release.promise;},{timeout:15000});
  await entered.promise;
  try{
   const destructive=prisma.$transaction(async tx=>{await lockPersonalDataWrites(tx);await tx.portfolio.deleteMany({where:{id:{in:ids}}});},{timeout:12000});
   await expect(destructive).rejects.toMatchObject({code:'P2010',meta:expect.objectContaining({code:'55P03'})});
  }finally{release.resolve();await writer;}
  expect(await prisma.portfolio.count({where:{id:{in:ids}}})).toBe(2);
 },15000);
 it('consumes a backup receipt once and cannot release another reset owners lock',async()=>{
  const receipt=randomUUID(),owner=randomUUID(),other=randomUUID();
  await storeBackupReceipt(receipt);expect((await Promise.all([consumeBackupReceipt(receipt),consumeBackupReceipt(receipt)])).sort()).toEqual([false,true]);
  expect(await tryAcquireResetLock(owner,10)).toBe(true);
  try{await releaseResetLock(other);expect(await tryAcquireResetLock(other,10)).toBe(false);}finally{await releaseResetLock(owner);}
 });
});
