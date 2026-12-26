import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import type { PurchaseOrderDeliveryProvider } from "@/application/ports/PurchaseOrderDispatchWorker";
import { createPostgresBimSqlPool } from "@/infrastructure/bim/createPostgresBimSqlPool";
import { readPostgresDatabaseConfig } from "./PostgresDatabaseConfig";
import { startBuildverseProductionPurchaseOrderDispatchWorker } from "./startBuildverseProductionPurchaseOrderDispatchWorker";

export interface BuildversePurchaseOrderDispatchProviderModule {
  createBuildversePurchaseOrderDeliveryProviders(input: {
    env: Readonly<Record<string,string|undefined>>;
  }): Promise<readonly PurchaseOrderDeliveryProvider[]> | readonly PurchaseOrderDeliveryProvider[];
}
export const readBuildversePurchaseOrderDispatchWorkerRuntimeConfig = (
  env: Record<string,string|undefined>,
) => {
  if(env.NODE_ENV!=="production")throw new Error("NODE_ENV=production is required by the purchase order worker runtime");
  const providerModulePath=env.BUILDVERSE_PURCHASE_ORDER_DISPATCH_PROVIDER_MODULE?.trim();
  if(!providerModulePath||!isAbsolute(providerModulePath)){
    throw new Error("BUILDVERSE_PURCHASE_ORDER_DISPATCH_PROVIDER_MODULE must be an absolute path to the trusted provider module");
  }
  return {providerModulePath:resolve(providerModulePath),database:readPostgresDatabaseConfig(env)};
};
const loadProviderModule=async(path:string):Promise<BuildversePurchaseOrderDispatchProviderModule>=>{
  const loaded=await import(pathToFileURL(path).href) as Partial<BuildversePurchaseOrderDispatchProviderModule>;
  if(typeof loaded.createBuildversePurchaseOrderDeliveryProviders!=="function"){
    throw new Error("Purchase order provider module must export createBuildversePurchaseOrderDeliveryProviders");
  }
  return loaded as BuildversePurchaseOrderDispatchProviderModule;
};

/** Starts an isolated process with TLS PostgreSQL and deployment-owned protocol adapters. */
export const startBuildverseProductionPurchaseOrderDispatchWorkerRuntime=async(
  env:Record<string,string|undefined>,
):Promise<{close():Promise<void>} >=>{
  const config=readBuildversePurchaseOrderDispatchWorkerRuntimeConfig(env);
  const providerModule=await loadProviderModule(config.providerModulePath);
  const providers=await providerModule.createBuildversePurchaseOrderDeliveryProviders({env});
  if(!Array.isArray(providers))throw new Error("Purchase order provider factory must return an array");
  const database=postgres(config.database.connectionString,{
    max:config.database.maxConnections,idle_timeout:config.database.idleTimeoutSeconds,
    connect_timeout:config.database.connectTimeoutSeconds,ssl:"require",onnotice:()=>undefined,
  });
  let databaseClosed=false;
  const closeDatabase=async()=>{
    if(databaseClosed)return;
    databaseClosed=true;
    await database.end({timeout:10});
  };
  try{
    await database.unsafe("SELECT 1");
    return await startBuildverseProductionPurchaseOrderDispatchWorker({
      pool:createPostgresBimSqlPool(database),providers,closeDatabase,
    });
  }catch(error){
    if(!databaseClosed){
      try{await closeDatabase();}
      catch(closeError){
        const combined=new Error("Purchase order worker runtime startup and database cleanup both failed");
        Object.assign(combined,{errors:[error,closeError]});
        throw combined;
      }
    }
    throw error;
  }
};
