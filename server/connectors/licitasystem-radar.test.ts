import { describe, expect, it, vi } from "vitest";
import { collectLicitaSystem, parseLicitaSystemPage } from "./licitasystem-radar";
import { classifyRadarRecord } from "../services/orberadar-official";
const source="licitasystem-formoso" as const;
const now=new Date("2026-12-08T15:00:00Z");
const org={id:10,cnpj:"18.125.153/0001-20",uf:"MG",uri:"prefeitura-de-formoso"};
const item={id:172,organization_id:10,proccess_number:"174",notice_number:"24",year:2026,description:"Solução educacional",
  modality:"pregao",status:"publicado",publication_date:"2026-12-07T03:00:00Z",opening_date:"2026-12-22T03:00:00Z",opening_hours:"09:00:00",
  documents:[{type:"edital",url:"https://app.licitasystem.com.br/storage/biddings/172/documents/Doc-1.pdf"}]};
const html=(items:unknown[],o=org,total=items.length)=>`<div data-page="${JSON.stringify({component:"Site/Licitation",props:{organization:o,biddings:{current_page:1,total,data:items}}}).replace(/&/g,"&amp;").replace(/"/g,"&quot;")}"></div>`;
describe("LicitaSystem no Radar",()=>{
 it("lê HTML público e preserva o link do edital sem inventar prazo",()=>{
   const {notices}=parseLicitaSystemPage(html([item]),source,now);
   expect(notices).toHaveLength(1);
   expect(notices[0]).toMatchObject({source,publicationId:"172",procurementNumber:"24/2026",processNumber:"174/2026",
      sessionEvidence:"22/12/2026 às 09:00",deadlineEvidence:null,publishedProposalDeadline:null,documentUrl:item.documents[0].url});
   expect(classifyRadarRecord(notices[0],"pending",now,null).automaticStatus).toBe("needs_evidence");
 });
 it("não considera homologação ou revogação como oportunidade aberta",()=>{
   const {notices}=parseLicitaSystemPage(html([{...item,status:"revogado"}]),source,now);
   expect(classifyRadarRecord(notices[0],"pending",now,null).automaticStatus).toBe("source_closed");
 });
 it("não aceita outra entidade, página inconsistente nem muda o significado de vazio",()=>{
   expect(()=>parseLicitaSystemPage(html([item],{...org,uri:"outra"}),source,now)).toThrow("Identidade");
   expect(()=>parseLicitaSystemPage(html([],org,2),source,now)).toThrow("Identidade");
   expect(parseLicitaSystemPage(html([],org),source,now).notices).toEqual([]);
 });
 it("rejeita outro órgão e omite anexos externos",()=>{
   const {notices,failures}=parseLicitaSystemPage(html([{...item,organization_id:11},{...item,documents:[{type:"edital",url:"https://exemplo.org/doc.pdf"}]}]),source,now);
   expect(failures).toHaveLength(1);expect(notices[0].documentUrl).toBeNull();
 });
 it("marca erro do portal sem confundir com ausência de editais",async()=>{
   const request=vi.fn().mockResolvedValue(new Response(null,{status:503}));
   await expect(collectLicitaSystem(source,now,500,request)).rejects.toThrow("503");
 });
});
