import { describe, expect, it, vi } from "vitest";
import { createBuildverseApiRequestHandler } from "./createBuildverseApiRequestHandler";

describe("createBuildverseApiRequestHandler", () => {
  it("dispatches authentication endpoints to the auth handler", async () => {
    const auth = vi.fn(async () => new Response("auth", { status: 200 }));
    const bim = vi.fn(async () => new Response("bim", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim });
    const response = await handler(new Request("https://buildverse.test/api/v1/auth/session"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("auth");
    expect(auth).toHaveBeenCalledTimes(1);
    expect(bim).not.toHaveBeenCalled();
  });

  it("dispatches BIM endpoints to the BIM handler", async () => {
    const auth = vi.fn(async () => new Response("auth", { status: 200 }));
    const bim = vi.fn(async () => new Response("bim", { status: 200 }));
    const handler = createBuildverseApiRequestHandler({ auth, bim });
    const response = await handler(new Request("https://buildverse.test/api/v1/bim/models/model-1"));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("bim");
    expect(bim).toHaveBeenCalledTimes(1);
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects unknown API paths without invoking protected handlers", async () => {
    const auth = vi.fn(async () => new Response("auth"));
    const bim = vi.fn(async () => new Response("bim"));
    const handler = createBuildverseApiRequestHandler({ auth, bim });
    const response = await handler(new Request("https://buildverse.test/api/v1/admin"));
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store, private");
    expect(auth).not.toHaveBeenCalled();
    expect(bim).not.toHaveBeenCalled();
  });
});