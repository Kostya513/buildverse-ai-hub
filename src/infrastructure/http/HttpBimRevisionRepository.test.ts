import { describe, expect, it, vi } from "vitest";
import { HttpBimRevisionRepository, BimRevisionApiError } from "./HttpBimRevisionRepository";
import type { BimModel } from "@/domain/bim/BimModel";

describe("HttpBimRevisionRepository", () => {
  it("lists models for the selected project using the authenticated server session", async () => {
    const models = [{ id: "model-1", projectId: "project-1" }] as BimModel[];
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ models }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    const repository = new HttpBimRevisionRepository({ fetcher });

    await expect(repository.listModels("browser-owner-is-not-sent", "project-1")).resolves.toEqual(models);

    expect(fetcher).toHaveBeenCalledOnce();
    const [url, init] = fetcher.mock.calls[0];
    expect(String(url)).toBe("/api/v1/bim/models?projectId=project-1");
    expect(init?.credentials).toBe("include");
    expect(init?.cache).toBe("no-store");
    expect(init?.headers).toMatchObject({ Accept: "application/json" });
    expect(String(url)).not.toContain("owner");
  });

  it("preserves server authorization failures instead of returning an empty model list", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
      message: "Project access denied",
      code: "PROJECT_FORBIDDEN",
    }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    }));
    const repository = new HttpBimRevisionRepository({ fetcher });

    await expect(repository.listModels("user-1", "project-1")).rejects.toMatchObject({
      name: "BimRevisionApiError",
      status: 403,
      code: "PROJECT_FORBIDDEN",
      message: "Project access denied",
    } satisfies Partial<BimRevisionApiError>);
  });
});
