import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import IfcModelWorkspace from "./IfcModelWorkspace";

const mocks = vi.hoisted(() => ({
  activeProject: { id: "project-server-1", data: { name: "Проект из сервера" } },
  user: { id: "account-1", email: "member@example.test" },
  listModels: vi.fn(),
  getRevision: vi.fn(),
  runImport: vi.fn(),
}));

vi.mock("@/store/useAppStore", () => ({
  useAppStore: (selector: (state: { activeProject: typeof mocks.activeProject }) => unknown) =>
    selector({ activeProject: mocks.activeProject }),
}));

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.user }),
  getCurrentCsrfToken: () => "csrf-test-token",
}));

vi.mock("@/infrastructure/http/HttpBimRevisionRepository", () => ({
  HttpBimRevisionRepository: class {
    listModels = mocks.listModels;
    getRevision = mocks.getRevision;
  },
}));

vi.mock("@/infrastructure/bim/IfcImportPipeline", () => ({
  runIfcImportPipeline: mocks.runImport,
}));

vi.mock("@/infrastructure/bim/WorkerIfcParser", () => ({
  WorkerIfcParser: class {},
}));

vi.mock("@/application/use-cases/PersistImportedBimRevision", () => ({
  persistImportedBimRevision: vi.fn(),
}));

vi.mock("@/application/use-cases/VerifyPersistedBimRevision", () => ({
  verifyPersistedBimRevision: vi.fn(),
}));

vi.mock("./Viewer3D", () => ({ default: () => <div data-testid="bim-viewer" /> }));

vi.mock("lucide-react", () => ({
  AlertCircle: () => null,
  CheckCircle2: () => null,
  FileUp: () => null,
  Loader2: () => null,
  XCircle: () => null,
}));

describe("IfcModelWorkspace server project integration", () => {
  beforeEach(() => {
    mocks.activeProject = { id: "project-server-1", data: { name: "Проект из сервера" } };
    mocks.user = { id: "account-1", email: "member@example.test" };
    mocks.listModels.mockReset();
    mocks.getRevision.mockReset();
    mocks.runImport.mockReset();
  });

  it("loads BIM models only in the currently selected server project context", async () => {
    mocks.listModels.mockResolvedValue([]);

    render(<IfcModelWorkspace />);

    await waitFor(() => {
      expect(mocks.listModels).toHaveBeenCalledWith("account-1", "project-server-1");
    });
    expect(screen.getByTestId("bim-viewer")).toBeInTheDocument();
    expect(screen.queryByText(/Сначала выберите серверный проект/)).not.toBeInTheDocument();
  });

  it("surfaces server-side project authorization denial instead of treating it as an empty project", async () => {
    mocks.listModels.mockRejectedValue(new Error("Project access denied"));

    render(<IfcModelWorkspace />);

    expect(await screen.findByRole("alert")).toHaveTextContent("Project access denied");
    expect(mocks.listModels).toHaveBeenCalledWith("account-1", "project-server-1");
  });


  it("discards an IFC import that finishes after the selected project changes", async () => {
    let finishImport: ((value: never) => void) | undefined;
    mocks.listModels.mockResolvedValue([]);
    mocks.runImport.mockImplementation(() => new Promise((resolve) => {
      finishImport = resolve;
    }));

    const view = render(<IfcModelWorkspace />);
    const file = new File(["ISO-10303-21;"], "old-project.ifc", { type: "application/x-step" });
    fireEvent.change(screen.getByLabelText("Выбрать IFC-файл"), { target: { files: [file] } });

    await waitFor(() => expect(mocks.runImport).toHaveBeenCalledTimes(1));
    mocks.activeProject = { id: "project-server-2", data: { name: "Другой проект" } };
    view.rerender(<IfcModelWorkspace />);

    finishImport?.({} as never);
    await waitFor(() => {
      expect(screen.queryByText("old-project.ifc")).not.toBeInTheDocument();
    });
    expect(mocks.listModels).toHaveBeenCalledWith("account-1", "project-server-2");
    expect(screen.getByRole("button", { name: "Загрузить IFC" })).toBeEnabled();
    expect(screen.queryByRole("status")).not.toHaveTextContent("Проверка IFC-файла");
  });

  it("does not request server BIM data when no project is selected", async () => {
    mocks.activeProject = { id: null, data: null };

    render(<IfcModelWorkspace />);

    expect(screen.getByText(/Сначала выберите серверный проект/)).toBeInTheDocument();
    expect(mocks.listModels).not.toHaveBeenCalled();
  });
});
