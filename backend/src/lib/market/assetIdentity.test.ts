import {afterAll, beforeAll, describe, expect, it} from "vitest";
import {prisma} from "../../prisma";
import {resolveAssetIdentity} from "./assetIdentity";
import {randomUUID} from "node:crypto";
const names = ['IDENTITY_TEST.NS', 'IDENTITY_TEST.BO'];
describe("research asset identity", () => {
  beforeAll(async () => { const now = new Date(); await prisma.asset.create({data: {id: randomUUID(), symbol: names[0], name: 'NSE fixture', assetClass: 'equity', createdAt: now, updatedAt: now}}); });
  afterAll(async () => { await prisma.asset.deleteMany({where: {symbol: {in: names}}}); });
  it("resolves an unambiguous display ticker to its stored exchange identity", async () => {
    expect((await resolveAssetIdentity('identity_test')).symbol).toBe(names[0]);
  });
  it("requires an exact symbol when two exchanges match", async () => {
    const now = new Date(); await prisma.asset.create({data: {id: randomUUID(), symbol: names[1], name: 'BSE fixture', assetClass: 'equity', createdAt: now, updatedAt: now}});
    await expect(resolveAssetIdentity('IDENTITY_TEST')).rejects.toThrow('Ambiguous');
    expect((await resolveAssetIdentity(names[0])).symbol).toBe(names[0]);
  });
});
