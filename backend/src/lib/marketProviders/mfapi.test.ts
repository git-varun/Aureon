import { describe, it, expect, vi, afterEach } from "vitest";
import { clearSchemeListCache, clearSchemeHistoryCache, getSchemeList, getSchemeHistory, searchSchemesByName } from "./mfapi";
import { ProviderError } from "../errors";

const budget=vi.hoisted(()=>({cooldown:false}));
vi.mock('./redisRateLimit',()=>({isProviderCoolingDown:async()=>budget.cooldown,setProviderCooldown:async()=>{budget.cooldown=true;}}));

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as Response;
}

describe("mfapi.ts", () => {
  afterEach(() => {
    budget.cooldown=false;
    clearSchemeListCache();
    clearSchemeHistoryCache();
    vi.unstubAllGlobals();
  });

  it("getSchemeList maps the raw list shape", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse([
          { schemeCode: 100027, schemeName: "Fund A", isinGrowth: "INF001A01001", isinDivReinvestment: null },
          { schemeCode: 100028, schemeName: "Fund B", isinGrowth: null, isinDivReinvestment: null },
        ]),
      ),
    );

    const list = await getSchemeList();
    expect(list).toEqual([
      { schemeCode: 100027, schemeName: "Fund A", isinGrowth: "INF001A01001", isinDivReinvestment: null },
      { schemeCode: 100028, schemeName: "Fund B", isinGrowth: null, isinDivReinvestment: null },
    ]);
  });

  it("shares concurrent catalog downloads and caches successful results", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse([{ schemeCode: 1, schemeName: "Direct Growth", isinGrowth: null, isinDivReinvestment: null }]));
    vi.stubGlobal("fetch", fetchMock);
    await Promise.all([getSchemeList(), getSchemeList()]);
    await getSchemeList();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain("limit=1000&offset=0");
  });

  it("rejects invalid catalogs without caching the failure", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ error: "rate limited" })).mockResolvedValueOnce(jsonResponse([]));
    vi.stubGlobal("fetch", fetchMock);
    await expect(getSchemeList()).rejects.toThrow("Invalid scheme catalog");
    await expect(getSchemeList()).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("getSchemeList throws ProviderError on a non-OK response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse([], false, 500)));
    await expect(getSchemeList()).rejects.toThrow(ProviderError);
  });

  it("getSchemeHistory parses DD-MM-YYYY dates, reverses to oldest-first, and drops non-numeric NAVs", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          meta: { scheme_code: 119551 },
          data: [
            { date: "21-08-2026", nav: "106.88210" },
            { date: "20-08-2026", nav: "N.A." },
            { date: "19-08-2026", nav: "107.16830" },
          ],
        }),
      ),
    );

    const history = await getSchemeHistory(119551);
    expect(history).toEqual([
      { date: new Date(Date.UTC(2026, 7, 19)), nav: 107.1683 },
      { date: new Date(Date.UTC(2026, 7, 21)), nav: 106.8821 },
    ]);
  });

  it("getSchemeHistory drops blank/whitespace NAV strings instead of coercing them to 0", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse({
          meta: { scheme_code: 119551 },
          data: [
            { date: "21-08-2026", nav: "106.88210" },
            { date: "20-08-2026", nav: "" },
            { date: "19-08-2026", nav: " " },
          ],
        }),
      ),
    );

    const history = await getSchemeHistory(119551);
    expect(history).toEqual([{ date: new Date(Date.UTC(2026, 7, 21)), nav: 106.8821 }]);
    expect(history.some((p) => p.nav === 0)).toBe(false);
  });

  it("searchSchemesByName returns the raw match list", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse([{ schemeCode: 108273, schemeName: "Aditya Birla Sun Life Banking & PSU Debt Fund - Regular Plan - GROWTH" }])),
    );

    const results = await searchSchemesByName("Aditya Birla Sun Life Banking");
    expect(results).toEqual([{ schemeCode: 108273, schemeName: "Aditya Birla Sun Life Banking & PSU Debt Fund - Regular Plan - GROWTH" }]);
  });

  it("searchSchemesByName throws ProviderError on fetch failure", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network down")));
    await expect(searchSchemesByName("anything")).rejects.toThrow(ProviderError);
  });
});

it('stops catalog and history retries after a real provider 429',async()=>{
 const request=vi.fn().mockResolvedValue(jsonResponse([],false,429));vi.stubGlobal('fetch',request);
 await expect(getSchemeList()).rejects.toThrow('rate limited');
 await expect(getSchemeList()).rejects.toThrow('cooldown');
 await expect(getSchemeHistory(123)).rejects.toThrow('cooldown');
 expect(request).toHaveBeenCalledTimes(1);
 budget.cooldown=false;clearSchemeListCache();clearSchemeHistoryCache();vi.unstubAllGlobals();
});
