import express from "express";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { makeRadarUnsubscribeToken, radarEmailUnsubscribePath as path, readRadarUnsubscribeToken, registerRadarEmailUnsubscribe } from "./radarEmailPreferences";

const key = "test-only-key-with-at-least-32-characters";
const id = "611cc213-423d-4581-989e-d14bfc64b60d";
const other = "611cc213-423d-4581-989e-d14bfc64b60f";
describe("cancelar e-mails do Radar", () => {
  it("valida somente o destinatário e a assinatura corretos", () => {
    const token = makeRadarUnsubscribeToken(id,key)!;
    expect(readRadarUnsubscribeToken(token,key)).toBe(id);
    expect(readRadarUnsubscribeToken(token.replace(id,other),key)).toBeNull();
    expect(readRadarUnsubscribeToken(token,key + "2")).toBeNull();
    expect(readRadarUnsubscribeToken(token, "")).toBeNull();
    expect(readRadarUnsubscribeToken(["x"],key)).toBeNull();
  });
  it("GET não cancela, e POST autenticado salva só após confirmação", async () => {
    const app = express();
    app.use(express.urlencoded({extended:false}));
    const save = vi.fn(async () => true);
    registerRadarEmailUnsubscribe(app,{ verify: token => readRadarUnsubscribeToken(token,key),save });
    const server = app.listen(0,"127.0.0.1");
    await once(server,"listening");
    try {
      const a=server.address();
      if (!a || typeof a === "string") throw new Error("not listening");
      const url=`http://127.0.0.1:${a.port}${path}`;
      const token=makeRadarUnsubscribeToken(id,key)!;
      const page=await fetch(url+"?t="+token);
      expect(page.status).toBe(200);
      expect(page.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await page.text()).toContain("Cancelar inscrição");
      expect(save).not.toHaveBeenCalled();
      const invalid=await fetch(url,{method:"POST",body:new URLSearchParams({token,confirm:"0"})});
      expect(invalid.status).toEqual(400);
      expect(save).not.toHaveBeenCalled();
      const tampered=await fetch(url,{method:"POST",body:new URLSearchParams({token:token.replace(id,other),confirm:"1"})});
      expect(tampered.status).toEqual(400);
      expect(save).not.toHaveBeenCalled();
      const valid=await fetch(url,{method:"POST",body:new URLSearchParams({token,confirm:"1"})});
      expect(valid.status).toEqual(200);
      expect(await valid.text()).toContain("Inscrição cancelada");
      expect(save.mock.calls).toEqual([[id]]);
    } finally { server.close(); }
  });
});
