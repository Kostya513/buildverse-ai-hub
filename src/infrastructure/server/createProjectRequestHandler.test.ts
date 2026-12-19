// @vitest-environment node
import { describe,expect,it,vi } from "vitest";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
import type { ProjectRepository } from "@/application/ports/ProjectRepository";
import type { CreateProjectInput } from "@/domain/projects/Project";
import { createProjectRequestHandler } from "./createProjectRequestHandler";
const project={id:"p-1",ownerId:"session-user",code:"BV-1",name:"Дом",description:"",type:"private_house" as const,lifecycleStage:"idea" as const,status:"draft" as const,location:{},areaSqm:120,plannedStartDate:null,plannedEndDate:null,createdAt:"2026-12-19T00:00:00.000Z",updatedAt:"2026-12-19T00:00:00.000Z",revision:1};
const setup=(authenticated=true)=>{
 const authenticator:BimSessionAuthenticator={authenticate:vi.fn(async()=>authenticated?{ownerId:"session-user"}:null)};
 const projects={list:vi.fn(async()=>[project]),get:vi.fn(async()=>project),create:vi.fn(async(input:CreateProjectInput)=>({...project,...input})),update:vi.fn(async()=>project),archive:vi.fn(async()=>undefined),remove:vi.fn(async()=>undefined),search:vi.fn(async()=>[project])} as unknown as ProjectRepository;
 return{handler:createProjectRequestHandler({authenticator,projects}),authenticator,projects};
};
describe("authenticated project HTTP API",()=>{
 it("lists projects for the session identity",async()=>{const h=setup();const r=await h.handler(new Request("https://app.test/api/v1/projects"));expect(r.status).toBe(200);expect(h.projects.list).toHaveBeenCalledWith("session-user",false);});
 it("creates a project with owner derived from session, not request data",async()=>{const h=setup();const r=await h.handler(new Request("https://app.test/api/v1/projects",{method:"POST",headers:{origin:"https://app.test","x-csrf-token":"valid","content-type":"application/json"},body:JSON.stringify({name:"Дом",type:"private_house",ownerId:"attacker"})}));expect(r.status).toBe(201);expect(h.projects.create).toHaveBeenCalledWith(expect.objectContaining({ownerId:"session-user",name:"Дом"}));});
 it("rejects unauthenticated project reads and writes",async()=>{const h=setup(false);const r=await h.handler(new Request("https://app.test/api/v1/projects"));expect(r.status).toBe(401);expect(h.projects.list).not.toHaveBeenCalled();});
 it("rejects invalid project data before repository access",async()=>{const h=setup();const r=await h.handler(new Request("https://app.test/api/v1/projects",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"",type:"unknown"})}));expect(r.status).toBe(400);expect(h.projects.create).not.toHaveBeenCalled();});
 it("loads one project through the membership-scoped repository",async()=>{const h=setup();const r=await h.handler(new Request("https://app.test/api/v1/projects/p-1"));expect(r.status).toBe(200);expect(h.projects.get).toHaveBeenCalledWith("session-user","p-1");});
});
