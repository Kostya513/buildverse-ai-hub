// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import type { BimSessionAuthenticator } from "./createBimRevisionRequestHandler";
import type { PostgresProjectMembershipService } from "./PostgresProjectMembershipService";
import { createBimProjectMembershipRequestHandler } from "./createBimProjectMembershipRequestHandler";

describe("BIM project membership HTTP handler", () => {
  const setup = (authenticated: boolean, methods = {}) => {
    const authenticator: BimSessionAuthenticator = { authenticate: vi.fn(async () => authenticated ? { ownerId: "session-user" } : null) };
    const memberships = {
      grant: vi.fn(async () => undefined),
      revoke: vi.fn(async () => undefined),
      ...methods,
    } as unknown as PostgresProjectMembershipService;
    return { handler: createBimProjectMembershipRequestHandler({ authenticator, memberships }), authenticator, memberships };
  };
  it("derives actor identity from the authenticated session and grants a project role", async () => {
    const h = setup(true);
    const response = await h.handler(new Request("https://app.test/api/v1/projects/project-1/memberships", {
      method: "POST", headers: { origin: "https://app.test", "x-csrf-token": "valid", "content-type": "application/json" },
      body: JSON.stringify({ userId: "user-2", role: "editor" }),
    }));
    expect(response.status).toBe(204);
    expect(h.authenticator.authenticate).toHaveBeenCalledWith(expect.any(Request), "write");
    expect(h.memberships.grant).toHaveBeenCalledWith({ actorUserId: "session-user", projectId: "project-1", targetUserId: "user-2", role: "editor", modelId: undefined });
  });
  it("rejects unauthenticated membership changes", async () => {
    const h = setup(false);
    const response = await h.handler(new Request("https://app.test/api/v1/projects/project-1/memberships", { method: "POST" }));
    expect(response.status).toBe(401);
    expect(h.memberships.grant).not.toHaveBeenCalled();
  });
  it("validates request roles before calling the membership service", async () => {
    const h = setup(true);
    const response = await h.handler(new Request("https://app.test/api/v1/projects/project-1/memberships", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: "user-2", role: "owner" }),
    }));
    expect(response.status).toBe(400);
    expect(h.memberships.grant).not.toHaveBeenCalled();
  });
  it("revokes membership with a model scope and session-derived actor", async () => {
    const h = setup(true);
    const response = await h.handler(new Request("https://app.test/api/v1/projects/project-1/memberships/user-2?modelId=model-1", { method: "DELETE" }));
    expect(response.status).toBe(204);
    expect(h.memberships.revoke).toHaveBeenCalledWith({ actorUserId: "session-user", projectId: "project-1", targetUserId: "user-2", modelId: "model-1" });
  });
});
