export const licitaSystemSources = {
  "licitasystem-formoso": { label: "LicitaSystem · Formoso", slug: "prefeitura-de-formoso" },
  "licitasystem-cabeceira-grande": { label: "LicitaSystem · Cabeceira Grande", slug: "prefeitura-de-cabeceira-grande" },
  "licitasystem-convales": { label: "LicitaSystem · CONVALES", slug: "convales-noroeste-de-minas" },
} as const;
export type LicitaSystemSource = keyof typeof licitaSystemSources;
export type RadarSource = "amm-mt" | "amm-mg" | LicitaSystemSource;
export const licitaSystemSourceIds = Object.keys(licitaSystemSources) as LicitaSystemSource[];
