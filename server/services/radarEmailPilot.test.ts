import { afterEach, describe, expect, it, vi } from "vitest";
import { selectRadarEmailBatch, eligibleRound, isPilotEmail, itemEvidence, messageFor, officialLink, profileTerms, proposalWindow, roundKey, runRadarEmailPilot } from "./radarEmailPilot";
import { relatedFamiliesFor, relatedItemEvidence } from "./radarEmailRelated";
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

describe("suggestions beyond explicit capabilities", () => {
  const item = (description: string) => ({ description, itemNumber: "4" });
  it("requires indexed proof of a related product with a specific profile signal", () => {
    const families = relatedFamiliesFor(["Tecnologia"],["Amplificador de voz","Caixas de som portáteis"]);
    const terms = profileTerms(["Amplificador de voz","Caixas de som portáteis"]);
    const suggestion = relatedItemEvidence(item("Microfone de lapela sem fio para uso em sala de aula"),families,terms);
    expect(suggestion?.related).toEqual({label:"Áudio portátil e amplificação",basis:"Área do perfil: amplificador de voz"});
    expect(relatedItemEvidence(item("Caixas de som portáteis"),families,terms)).toBeNull();
    expect(relatedItemEvidence(item("Materiais diversos de áudio e tecnologia"),families,terms)).toBeNull();
    expect(relatedItemEvidence(item("Caixa de som portátil para alarme de viatura"),families,terms)).toBeNull();
    expect(relatedItemEvidence(item("Microfone de lapela sem fio"),relatedFamiliesFor(["Tecnologia"],[]),[])).toBeNull();
    expect(relatedItemEvidence(item("Painel acústico"),families,terms)).toBeNull();
  });
  it("can use sector signals without exact model, but never an unrelated generic sector", () => {
    const school = item("Lousa digital interativa com caneta e instalação");
    expect(relatedItemEvidence(school,relatedFamiliesFor(["Educação","Tecnologia"],[]),[])?.related.basis).toContain("educação e tecnologia");
    expect(relatedItemEvidence(school,relatedFamiliesFor(["Educação"],[]),[])).toBeNull();
    const charging = relatedFamiliesFor([],["Carros de Recarga"]);
    expect(relatedItemEvidence(item("Armário para recarga de tablets"),charging,[])).not.toBeNull();
    expect(relatedItemEvidence(item("Estação de recarga para veículos elétricos"),charging,[])).toBeNull();
    expect(relatedItemEvidence(item("Armário para recarga de tablets "+ "a".repeat(500)),charging,[])).toBeNull();
  });
  it("deduplicates across reasons and rounds, ranks exact hits first and caps suggestions at two", () => {
    const build = (n: number, related = true) => ({
      control: `28576080000147-1-${String(n).padStart(6,"0")}/2026`,title:`Edital ${n}`,agency:null,municipality:null,state:null,
      deadline:new Date(+now+n*86400000),url:"",
      evidence:{description:"Item verificável",itemNumber:"4",term:"teste"},
      ...(related?{related:{label:"Área",basis:"Motivo"}}:{}),
    });
    expect(selectRadarEmailBatch([build(1),build(2),build(2,false),build(3),build(4),build(5),build(7,false)],new Set([build(1).control])).map(x=>[x.title,Boolean(x.related)]))
      .toEqual([["Edital 2",false],["Edital 7",false],["Edital 3",true],["Edital 4",true]]);
    expect(selectRadarEmailBatch(Array.from({length:10},(_,i)=>build(i+1,false)).concat(build(20)),new Set())).toHaveLength(8);
  });
  it("labels related-only messages as suggestions, with an escaped reason and official evidence", () => {
    const control="28576080000147-1-000227/2026";
    const content=messageFor([{control,url:officialLink(control)!,title:"Aquisição de equipamentos",agency:"Órgão do exemplo",municipality:"Recife",state:"PE",
      deadline:new Date("2026-12-15T12:00:00Z"), evidence:{itemNumber:"4",description:"Microfone de lapela sem fio",term:"microfone lapela sem fio"},
      related:{label:"Áudio portátil",basis:"Área <perfil>"}}],now,true);
    expect(content.subject).toContain("1 sugestão relacionada");
    expect(content.text).toContain("Também pode interessar");
    expect(content.text).toContain("Item 4: Microfone de lapela sem fio");
    expect(content.html).toContain("Área &lt;perfil&gt;");
    expect(content.html).not.toContain("Correspondência com o perfil");
    expect(content.html).toContain(officialLink(control)!);
  });
});


it("preserva o visual anterior e mantém o cancelamento discreto no rodapé",()=>{
  const control="02391654000119-1-000619/2026";
  const url="https://orbeedital.vercel.app/api/email/radar/cancelar?t=v1.example";
  const message=messageFor([{control,url:officialLink(control)!,title:"Título oficial",agency:"Município",municipality:"São Miguel do Araguaia",state:"GO",
    deadline:new Date("2026-12-16T12:00:00Z"),evidence:{itemNumber:"2",description:"MICROFONE DE LAPELA SEM FIO",term:"microfone lapela sem fio"},
    related:{label:"Áudio portátil",basis:"Área do perfil: amplificador de voz"}}],now,true,url);
  expect(message.html).toContain("background:#f2f6fb");
  expect(message.html).toContain("Resumo de oportunidades");
  expect(message.html).toContain("Também pode interessar");
  expect(message.html).toContain("font-size:11px;line-height:16px;padding:4px 7px");
  expect(message.html.indexOf("Cancelar inscrição")).toBeGreaterThan(message.html.indexOf("Confirme o objeto completo"));
  expect(message.html).toContain(url);
  expect(message.text).toContain("Cancelar inscrição: "+url);
});
