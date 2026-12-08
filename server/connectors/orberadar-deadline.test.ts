import { describe,it,expect,vi } from "vitest";
import { findPublishedProposalDeadline, noticePncpControl } from "./orberadar-deadline";
import { classifyRadarRecord, verifyRadarPncp } from "../services/orberadar-official";
import type {RadarNotice} from "./orberadar-notice";
const now = new Date("2026-12-08T13:03:00Z");
const sample="Recebimento das Propostas: a partir do dia 01/12/2026 às 09:00 horas (Horário de Brasília - DF); Encerramento das Propostas: dia 08/12/2026 às 23:59 horas (Horário de Brasília - DF); Data de Início da Sessão: dia 09/12/2026 às 09:00 horas (Horário de Brasília - DF)";
const target="03507498000171-1-000161/2026";
const reference={pncpControl:target,procurementNumber:"52/2026"} as RadarNotice;
const payload = {numeroControlePNCP:target,anoCompra:2026,numeroCompra:"52",situacaoCompraNome:"Recebendo propostas",dataAberturaProposta:"2026-12-01T09:00:00",dataEncerramentoProposta:"2026-12-08T23:59:00"};
const mockRequest = (data:unknown) => vi.fn(async () => Response.json(data));

describe("published proposal evidence",()=>{
  it("disambiguates the official Aripuanã opening, cutoff and session",()=>{
    const result=findPublishedProposalDeadline(sample);
    expect(result?.deadline).toBe("2026-12-09T02:59:00.000Z");
    expect(result?.evidence).toMatch(/^Encerramento das Propostas/);
    expect(result?.evidence).not.toContain("Sessão");
  });
  it("uses Juína's explicitly labelled range end and not the time of the dispute",()=>{
    const range="RECEBIMENTO DAS PROPOSTAS DE PREÇOS: Das 20:00 horas do dia 07/12/2026 às 08:59 horas do dia 22/12/2026 DISPUTA 09h; REFERÊNCIA DE HORÁRIO: Horário de Brasília/DF";
    const record=findPublishedProposalDeadline(range);
    expect(record?.deadline).toBe("2026-12-22T11:59:00.000Z");
    expect(findPublishedProposalDeadline(record!.evidence)?.deadline).toBe(record?.deadline);
    expect(findPublishedProposalDeadline(range.replace("Brasília/DF","Mato Grosso"))).toBeNull();
  });
  it("recognizes Novo Mundo amendment cutoff and prioritizes amendment label",()=>{
    const text="Do encerramento das Propostas: Dia 22/12/2026 às 08:00 horas. (Horário de Brasília) Abertura 22/12/2026 08:30.";
    expect(findPublishedProposalDeadline(text)?.deadline).toBe("2026-12-22T11:00:00.000Z");
    expect(classifyRadarRecord({title:"Retificação de pregão",deadlineEvidence:text},"pending",now,null).automaticStatus).toBe("changed_notice");
  });
  it.each(["ABERTURA DA SESSÃO PÚBLICA: 22/12/2026 às 08h00min (Horário de Mato Grosso)",
    "Encerramento das propostas: 31/11/2026 às 09:00 horário de Brasília",
    "Encerramento das propostas: 09/12/2026 às 09:00",
    "Encerramento das propostas: 09/12/2026 às 09:00 horário de Brasília ou 10/12/2026 às 09:00",
    "Fim de propostas: 09/12/2026 às 10:00 horário de Brasília; Encerramento das propostas: 10/12/2026 às 9:00 horário de Brasília"])("abstains on an unsupported or ambiguous cutoff: %s",text=>{
      expect(findPublishedProposalDeadline(text)).toBeNull();
  });
  it("never equates a gazette deadline with live open status and ages out without manual intervention",()=>{
    const initial=classifyRadarRecord({deadlineEvidence:sample},"pending",now,null);
    expect(initial.automaticStatus).toBe("published_deadline");
    expect(initial.officialStatus).toBeUndefined();
    expect(classifyRadarRecord({deadlineEvidence:sample},"pending",new Date("2026-12-09T03:00:00Z"),null).automaticStatus).toBe("expired_deadline");
    expect(classifyRadarRecord({deadlineEvidence:sample,matches:[{}]},"pending",now,null).automaticStatus).toBe("possible_duplicate");
  });
});

describe("official cross-check",()=>{
  it("never guesses missing, conflicting or nonofficial controls",()=>{
    expect(noticePncpControl("","Link https://example.com/app/editais")).toBeNull();
    expect(noticePncpControl("",`Controle PNCP: ${target}`)).toBe(target);
    expect(noticePncpControl("",`Controle PNCP: ${target} ID PNCP: 03507498000171-1-000162/2026`)).toBeNull();
  });
  it("requires matching real control and procurement number, not just same deadline",async()=>{
    const data=await verifyRadarPncp(reference,mockRequest(payload),now);
    expect(data?.status).toBe("open");
    await expect(verifyRadarPncp(reference,mockRequest({...payload,numeroCompra:"51"}),now)).resolves.toBeNull();
    await expect(verifyRadarPncp(reference,mockRequest({...payload,situacaoCompraNome:"Divulgada no PNCP"}),now)).resolves.toBeNull();
    await expect(verifyRadarPncp(reference,mockRequest({...payload,situacaoCompraNome:"Encerrado recebimento de propostas"}),now)).resolves.toBeNull();
    expect((await verifyRadarPncp(reference,mockRequest({...payload,situacaoCompraNome:"Suspensa"}),now))?.status).toBe("not_open");
  });
});

it("distingue publicação efetiva no catálogo de mera descoberta ou duplicata",()=>{
  const now=new Date("2026-12-08T16:00:00Z");
  const opportunityId="281ed55e-da35-4409-9e9b-f87df6f9c36e";
  const payload={matches:[{}],radarPublication:{status:"published",opportunityId}};
  expect(classifyRadarRecord(payload,"pending",now,null,opportunityId).automaticStatus).toBe("published_to_catalog");
  expect(classifyRadarRecord(payload,"pending",now,null).automaticStatus).toBe("possible_duplicate");
  expect(classifyRadarRecord(payload,"pending",now,null,"a-different-id").automaticStatus).toBe("possible_duplicate");
  const existing={...payload,radarPublication:{status:"already_present",opportunityId}};
  expect(classifyRadarRecord(existing,"pending",now,null,opportunityId).automaticStatus).toBe("already_in_catalog");
  expect(classifyRadarRecord({radarPublication:{status:"unconfirmed",opportunityId}},"pending",now,null,opportunityId).automaticStatus).toBe("needs_evidence");
});
