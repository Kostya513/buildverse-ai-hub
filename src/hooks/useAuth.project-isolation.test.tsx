import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAppStore } from "@/store/useAppStore";
import { AuthProvider, useAuth } from "./useAuth";

const SessionProbe = () => {
  const { user, signIn } = useAuth();
  return (
    <div>
      <span>{user?.id ?? "signed-out"}</span>
      <button onClick={() => void signIn("new@example.test", "valid-password")}>Sign in as new account</button>
    </div>
  );
};

const sessionResponse = (userId: string) => new Response(JSON.stringify({
  authenticated: true,
  userId,
  csrfToken: "csrf",
  expiresAt: "2030-01-01T00:00:00.000Z",
}), { status: 200, headers: { "Content-Type": "application/json" } });

describe("AuthProvider project context isolation", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    useAppStore.getState().clearAuth();
  });

  it("clears a persisted project selection before restoring an authenticated account", async () => {
    act(() => {
      useAppStore.getState().setActiveProject({ id: "project-from-previous-account", data: { name: "Previous account" } });
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(sessionResponse("restored-account")));

    render(<AuthProvider><SessionProbe /></AuthProvider>);

    expect(await screen.findByText("restored-account")).toBeInTheDocument();
    await waitFor(() => expect(useAppStore.getState().activeProject.id).toBeNull());
  });

  it("clears the previous account project when signing in as another account", async () => {
    act(() => {
      useAppStore.getState().setActiveProject({ id: "old-account-project", data: { name: "Old project" } });
    });
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(sessionResponse("old-account"))
      .mockResolvedValueOnce(sessionResponse("new-account")));

    render(<AuthProvider><SessionProbe /></AuthProvider>);
    expect(await screen.findByText("old-account")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Sign in as new account" }));

    expect(await screen.findByText("new-account")).toBeInTheDocument();
    await waitFor(() => expect(useAppStore.getState().activeProject.id).toBeNull());
  });
});
