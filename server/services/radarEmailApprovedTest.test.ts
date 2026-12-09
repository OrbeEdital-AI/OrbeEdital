import { expect,it } from "vitest";
import { isApprovedTestRequest } from "./radarEmailApprovedTest";
it("rejects missing/wrong credentials, preview and expired test requests",()=>{
  const now=new Date("2026-12-09T18:25:00Z");
  const fake="Bearer "+"2".repeat(64);
  expect(isApprovedTestRequest("POST",undefined,now,true)).toBe(false);
  expect(isApprovedTestRequest("POST",fake,now,true)).toBe(false);
  expect(isApprovedTestRequest("GET",fake,now,true)).toBe(false);
  expect(isApprovedTestRequest("POST",fake,now,false)).toBe(false);
  expect(isApprovedTestRequest("POST",fake,new Date("2026-12-09T21:00:00Z"),true)).toBe(false);
});
