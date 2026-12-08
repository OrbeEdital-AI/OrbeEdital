import { describe, expect, it, vi } from "vitest";
import { searchPncp } from "./pncp";

const options = { dataInicial:"20261206",dataFinal:"20261208",codigoModalidadeContratacao:9,maxPages:1,timeoutMs:40_000,maxRetries:0,retryFastNetwork:true };
const abort = new DOMException("timed out","TimeoutError");

describe("PNCP publication scheduled network retry", () => {
  it("retries exactly the same query inside the existing time envelope", async () => {
    const fake = vi.fn().mockRejectedValueOnce(new TypeError("network error"))
      .mockResolvedValueOnce(Response.json({data:[],totalPaginas:0}));
    vi.stubGlobal("fetch",fake);
    try {
      await expect(searchPncp(options)).resolves.toHaveLength(1);
      expect(fake.mock.calls).toHaveLength(2);
      expect(fake.mock.calls[1][0].toString()).toBe(fake.mock.calls[0][0].toString());
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([abort, new Response(null,{status:429}),new Response(null,{status:403})])("does not retry a slow timeout or HTTP limit/denial (%s)", async response => {
    const fake = response instanceof Response ? vi.fn().mockResolvedValue(response) : vi.fn().mockRejectedValue(response);
    vi.stubGlobal("fetch",fake);
    try {
      await expect(searchPncp(options)).rejects.toThrow();
      expect(fake).toHaveBeenCalledTimes(1);
    } finally { vi.unstubAllGlobals(); }
  });

  it("skips the additional request when under 25 seconds remain", async () => {
    const clock=vi.spyOn(performance,"now").mockReturnValueOnce(0).mockReturnValueOnce(16_000);
    const fake=vi.fn().mockRejectedValue(new TypeError("network"));
    vi.stubGlobal("fetch",fake);
    try {
      await expect(searchPncp(options)).rejects.toMatchObject({code:"network"});
      expect(fake).toHaveBeenCalledTimes(1);
    } finally { clock.mockRestore(); vi.unstubAllGlobals(); }
  });
});
