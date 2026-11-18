import {afterEach,describe,expect,it,vi} from "vitest";
const logs=vi.hoisted(()=>({info:vi.fn(),warn:vi.fn(),error:vi.fn()}));
vi.mock("../logger",()=>({logger:logs}));
import {marketFetch} from "./providerHttp";
afterEach(()=>{vi.clearAllMocks();vi.unstubAllGlobals();});
describe("safe outbound request diagnostics",()=>{
 it("records status and timing without tokens, headers or query strings",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("{}",{status:403})));
  await marketFetch("fixture","https://api.example.test/quote?token=NEVER_LOG_THIS",{headers:{Authorization:"Bearer NEVER_LOG_THIS"}});
  expect(logs.info).toHaveBeenCalledWith(expect.objectContaining({status:403,category:"access",endpoint:"/quote",duration_ms:expect.any(Number)}),expect.any(String));
  expect(JSON.stringify(logs.info.mock.calls)).not.toContain("NEVER_LOG_THIS");
 });
 it("sanitizes transport failures that contain credential-bearing URLs",async()=>{
  vi.stubGlobal("fetch",vi.fn().mockRejectedValue(new Error("https://api.example.test?token=NEVER_LOG_THIS")));
  await expect(marketFetch("fixture","https://api.example.test/quote?token=NEVER_LOG_THIS")).rejects.toThrow("transport unavailable");
  expect(JSON.stringify(logs.warn.mock.calls)).not.toContain("NEVER_LOG_THIS");
 });
});
