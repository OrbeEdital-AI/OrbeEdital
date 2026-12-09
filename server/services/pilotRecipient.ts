import { createHash } from "node:crypto";

const PILOT_DIGEST = "1e961293f90b2bdf7658c2e075b7cea0093f2ae8d3b38d78c65f3b0287959ae0";
export const isPilotEmail = (email: string) =>
  createHash("sha256").update(email.trim().toLowerCase()).digest("hex") === PILOT_DIGEST;
