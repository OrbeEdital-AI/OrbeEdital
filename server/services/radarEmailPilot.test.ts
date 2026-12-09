import { afterEach, describe, expect, it, vi } from "vitest";
import { eligibleRound, isPilotEmail, itemEvidence, messageFor, officialLink, profileTerms, proposalWindow, roundKey, runRadarEmailPilot } from "./radarEmailPilot";
const complete=[{source:"compras.gov.br",status:"completed"},{source:"pncp",status:"completed"}];
const now=new Date("2026-12-09T12:00:00Z");
afterEach(()=>vi.unstubAllEnvs());
describe("Radar Profissional: piloto",()=>{
 it("blocks every recipient except the one approved",()=>{
   expect(isPilotEmail("BUSSINESSSTORE20@gmail.com")).toBe(true);
   for (const other of ["cliente@exemplo.com","bussinessstore20+piloto@gmail.com","bussinessstore20@gmail.com.evil.com"]) expect(isPilotEmail(other)).toBe(false);
 });
 it("requires proof in a single item, not generic words or an embedded substring",()=>{
   const terms=profileTerms(["Amplificador de Voz","Equipamentos de tecnologia"]);
   expect(terms).toEqual(["amplificador voz"]);
   expect(itemEvidence({description:"Equipamentos de áudio e tecnologia",itemNumber:"4"},terms)).toBeNull();
   expect(itemEvidence({description:"Pré-amplificador de volume e microfone de voz",itemNumber:"4"},terms)).toBeNull();
   expect(itemEvidence({description:"Amplificador de voz portátil 15 W",itemNumber:"4"},terms)?.itemNumber).toBe("4");
 });
 it("matches the actual profile's plural and avoids changing the PNCP wall time",()=>{
   const terms=profileTerms(["Cabines Acústica"]);
   expect(itemEvidence({description:"Cabine Acústica material: MDF laminado",itemNumber:"1"},terms)?.itemNumber).toBe("1");
   expect(proposalWindow("2026-12-08T09:00:00","2026-12-21T09:00:00",now,true)?.toISOString()).toBe("2026-12-21T12:00:00.000Z");
   expect(proposalWindow(null,"2026-12-21T09:00:00",now,true)).toBeNull();
   expect(proposalWindow("2026-12-08T09:00:00","2026-12-09T08:59:00",now,true)).toBeNull();
   expect(proposalWindow("2026-12-08T09:00:00","2026-12-21T09:00:00",now,false)).toBeNull();
 });
 it("blocks partial, failed and missing primary collections",()=>{
   expect(eligibleRound(complete)).toBe(true);
   expect(eligibleRound([{source:"compras.gov.br",status:"completed"}])).toBe(false);
   for(const status of ["partial","failed","running"]) expect(eligibleRound([{...complete[0]},{source:"pncp",status}])).toBe(false);
   expect(eligibleRound([{...complete[0]},{...complete[1],partial:true}])).toBe(false);
 });
 it("cannot send in preview and is off by default",async()=>{
   vi.stubEnv("ORBE_RADAR_EMAIL_PILOT_MODE","send");
   vi.stubEnv("ORBE_RADAR_EMAIL_PILOT_USER_ID","b49fce75-7203-4d67-bd31-15c2cc6495d6");
   vi.stubEnv("VERCEL_ENV","preview");
   expect(await runRadarEmailPilot(complete,now)).toEqual({status:"disabled"});
   vi.stubEnv("VERCEL_ENV","production");
   expect(await runRadarEmailPilot([],now)).toEqual({status:"partial_collection"});
   vi.stubEnv("ORBE_RADAR_EMAIL_PILOT_MODE","");
   expect(await runRadarEmailPilot(complete,now)).toEqual({status:"disabled"});
 });
 it("renders official, complete links, item evidence, escaped HTML and Brasilia time",()=>{
   const control="28576080000147-1-000227/2026";
   const url=officialLink(control)!;
   expect(officialLink("https://fake.test")).toBeNull();
   expect(url).toBe("https://pncp.gov.br/app/editais/28576080000147/2026/227");
   const result=messageFor([{control,url,title:"Compra <script>",agency:null,municipality:"Barra do Piraí",state:"RJ",deadline:new Date("2026-12-17T10:00:00Z"),evidence:{itemNumber:"4",term:"amplificador voz",description:"Amplificador de voz portátil"}}],now,true);
   expect(result.text).toContain("07:00 (Brasília)");
   expect(result.text).toContain("Item 4: Amplificador de voz portátil");
   expect(result.html).toContain("Compra &lt;script&gt;");
   expect(result.html).toContain(url);
   expect(result.subject).toContain("1 oportunidade compatível");
   expect(result.html).toContain("Prazo para propostas");
   expect(result.html).toContain("Consultar edital no PNCP");
   expect(result.html).toContain('name="viewport"');
   expect(result.text).toContain(url);
 });
 it("sorts urgent notices first and includes notices with later deadlines in a round summary",()=>{
   const a="28576080000147-1-000227/2026",b="28576080000147-1-000228/2026";
   const base={agency:null,municipality:null,state:null,evidence:{itemNumber:"1",term:"cabine acustica",description:"Cabine acústica"}};
   const result=messageFor([{...base,control:a,url:officialLink(a)!,title:"Prazo mais longo",deadline:new Date("2026-12-15T12:00:00Z")},
      {...base,control:b,url:officialLink(b)!,title:"Prazo urgente",deadline:new Date("2026-12-10T10:00:00Z")}],now,true);
   expect(result.subject).toContain("2 oportunidades compatíveis");
   expect(result.text.indexOf("Prazo urgente")).toBeLessThan(result.text.indexOf("Prazo mais longo"));
   expect(result.html.match(/ENCERRA EM ATÉ 24 HORAS/g)).toHaveLength(1);
   expect(roundKey(new Date("2026-12-09T18:00:00Z"))).toBe("2026-12-09T15");
   expect(roundKey(new Date("2026-12-09T18:03:00Z"))).toBe("2026-12-09T15");
   expect(roundKey(new Date("2026-12-10T00:00:00Z"))).toBe("2026-12-09T21");
 });
});
