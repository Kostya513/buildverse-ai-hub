import { z } from "zod";
import type { ProjectRepository } from "@/application/ports/ProjectRepository";
import type { BimSessionAuthenticator } from "./bim/createBimRevisionRequestHandler";
const createSchema = z.object({
  name: z.string().trim().min(1).max(200), description: z.string().max(10000).optional(),
  type: z.enum(["private_house","residential","commercial","industrial","infrastructure","other"]),
  location: z.object({ country:z.string().max(120).optional(),region:z.string().max(160).optional(),city:z.string().max(160).optional(),address:z.string().max(500).optional(),latitude:z.number().min(-90).max(90).optional(),longitude:z.number().min(-180).max(180).optional(),cadastralNumber:z.string().max(100).optional() }).optional(),
  areaSqm: z.number().positive().max(100000000).nullable().optional(),
  plannedStartDate: z.string().date().nullable().optional(), plannedEndDate: z.string().date().nullable().optional(),
}).refine(value => !value.plannedStartDate || !value.plannedEndDate || value.plannedEndDate >= value.plannedStartDate,{message:"Project end date cannot precede start date"});
const json=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers:{"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store, private"}});
export interface ProjectRequestHandlerOptions { authenticator:BimSessionAuthenticator; projects:ProjectRepository }
export const createProjectRequestHandler=(options:ProjectRequestHandlerOptions)=>async(request:Request):Promise<Response>=>{
  const url=new URL(request.url); const path=url.pathname;
  if(path!=="/api/v1/projects"&&!path.startsWith("/api/v1/projects/")) return json({code:"PROJECT_ROUTE_NOT_FOUND"},404);
  const identity=await options.authenticator.authenticate(request,request.method==="GET"?"read":"write");
  if(!identity)return json({code:"UNAUTHENTICATED",message:"A valid session is required."},401);
  try{
    if(path==="/api/v1/projects"&&request.method==="GET"){
      const includeArchived=url.searchParams.get("includeArchived")==="true";
      return json({projects:await options.projects.list(identity.ownerId,includeArchived)});
    }
    if(path==="/api/v1/projects"&&request.method==="POST"){
      if(!request.headers.get("content-type")?.toLowerCase().includes("application/json"))return json({code:"JSON_REQUIRED"},415);
      let body:unknown;try{body=await request.json();}catch{return json({code:"INVALID_PROJECT"},400);}
      const parsed=createSchema.safeParse(body);if(!parsed.success)return json({code:"INVALID_PROJECT",message:"Project data is invalid."},400);
      const project=await options.projects.create({...parsed.data,ownerId:identity.ownerId});
      return json({project},201);
    }
    const match=path.match(/^\/api\/v1\/projects\/([^/]+)$/);
    if(match&&request.method==="GET"){
      let id:string;try{id=decodeURIComponent(match[1]);}catch{return json({code:"INVALID_PROJECT_ID"},400);}
      const project=await options.projects.get(identity.ownerId,id);
      return project?json({project}):json({code:"PROJECT_NOT_FOUND"},404);
    }
    return json({code:"METHOD_NOT_ALLOWED"},405);
  }catch(error){
    const message=error instanceof Error?error.message:"";
    if(message.startsWith("Forbidden:"))return json({code:"FORBIDDEN",message:"Project access denied."},403);
    return json({code:"PROJECT_OPERATION_FAILED",message:"Project operation could not be completed."},500);
  }
};
