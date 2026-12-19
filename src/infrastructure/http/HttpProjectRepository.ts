import type { ProjectRepository } from "@/application/ports/ProjectRepository";
import type { CreateProjectInput, Project, UpdateProjectInput } from "@/domain/projects/Project";
import { getCurrentCsrfToken } from "@/hooks/useAuth";
interface ProjectListPayload{projects:Project[]}
interface ProjectPayload{project:Project}
export class HttpProjectRepository implements ProjectRepository {
 constructor(private readonly request:typeof fetch=fetch,private readonly csrf:()=>string|null=getCurrentCsrfToken){}
 private async send<T>(path:string,method:"GET"|"POST"|"PATCH",body?:unknown):Promise<T>{
  const headers=new Headers({Accept:"application/json"});
  if(body!==undefined)headers.set("Content-Type","application/json");
  if(method!=="GET"){const token=this.csrf();if(!token)throw new Error("Сессия истекла. Повторно войдите в BUILDVERSE.");headers.set("x-csrf-token",token);}
  const response=await this.request(path,{method,credentials:"include",headers,body:body===undefined?undefined:JSON.stringify(body)});
  let payload:unknown={};try{payload=await response.json();}catch{/* handled below */}
  if(!response.ok){const message=typeof payload==="object"&&payload!==null&&"message" in payload&&typeof payload.message==="string"?payload.message:"Сервер не смог выполнить операцию с проектом.";throw new Error(message);}
  return payload as T;
 }
 async list(_ownerId:string,includeArchived=false):Promise<Project[]>{return (await this.send<ProjectListPayload>(`/api/v1/projects${includeArchived?"?includeArchived=true":""}`,"GET")).projects;}
 async get(_ownerId:string,projectId:string):Promise<Project|null>{try{return (await this.send<ProjectPayload>(`/api/v1/projects/${encodeURIComponent(projectId)}`,"GET")).project;}catch(error){if(error instanceof Error&&error.message.includes("not found"))return null;throw error;}}
 async create(input:CreateProjectInput):Promise<Project>{const {ownerId:_ownerId,...body}=input;return (await this.send<ProjectPayload>("/api/v1/projects","POST",body)).project;}
 async update(_ownerId:string,projectId:string,updates:UpdateProjectInput,expectedRevision?:number):Promise<Project>{return (await this.send<ProjectPayload>(`/api/v1/projects/${encodeURIComponent(projectId)}`,"PATCH",{...updates,expectedRevision})).project;}
 async archive(ownerId:string,projectId:string):Promise<void>{await this.update(ownerId,projectId,{status:"archived"});}
 async remove():Promise<void>{throw new Error("Удаление проектов отключено; используйте архивирование.");}
 async search(ownerId:string,query:string):Promise<Project[]>{const term=query.trim().toLocaleLowerCase();if(!term)return[];return (await this.list(ownerId,true)).filter(p=>[p.name,p.code,p.description,p.location.city,p.location.address].some(v=>v?.toLocaleLowerCase().includes(term))).slice(0,20);}
}
