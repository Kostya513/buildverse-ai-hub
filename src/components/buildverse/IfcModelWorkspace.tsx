import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FileUp, Loader2, XCircle } from "lucide-react";
import { runIfcImportPipeline, type IfcImportProgress, type IfcImportPipelineResult } from "@/infrastructure/bim/IfcImportPipeline";
import { WorkerIfcParser } from "@/infrastructure/bim/WorkerIfcParser";
import Viewer3D from "./Viewer3D";
import WorkbenchBar from "@/components/patterns/WorkbenchBar";
import StatusBadge from "@/components/patterns/StatusBadge";

const checksumSha256 = async (bytes: Uint8Array): Promise<string> => {
  if (!globalThis.crypto?.subtle) {
    throw new Error("Secure SHA-256 is unavailable. Open BUILDVERSE over HTTPS or localhost.");
  }
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer);
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, "0")).join("");
};

const stageLabels: Record<IfcImportProgress["stage"], string> = {
  validating_file: "Проверка IFC-файла",
  calculating_checksum: "Расчёт контрольной суммы",
  parsing_model: "Чтение элементов, свойств и геометрии",
  validating_model: "Проверка структуры модели",
  completed: "Импорт завершён",
};

const IfcModelWorkspace = () => {
  const [result, setResult] = useState<IfcImportPipelineResult | null>(null);
  const [progress, setProgress] = useState<IfcImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const importFile = async (file?: File) => {
    if (!file) return;
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    setResult(null);
    setProgress({ stage: "validating_file", completed: 0, total: 4 });
    try {
      const imported = await runIfcImportPipeline(file, {
        modelRevisionId: globalThis.crypto.randomUUID(),
        includeGeometry: true,
        signal: controller.signal,
        onProgress: setProgress,
      }, {
        parser: new WorkerIfcParser(),
        checksum: checksumSha256,
      });
      setResult(imported);
    } catch (cause) {
      if (!(cause instanceof DOMException && cause.name === "AbortError")) {
        setError(cause instanceof Error ? cause.message : "Не удалось обработать IFC-файл");
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  };

  const criticalIssues = result?.model.validationIssues.filter((issue) => issue.severity === "error") ?? [];
  const warnings = result?.model.validationIssues.filter((issue) => issue.severity === "warning") ?? [];

  return (
    <section className="flex h-full min-h-0 flex-col gap-2">
      <WorkbenchBar
        title="BIM · IFC Workspace"
        subtitle="Импорт IFC2x3, IFC4 и IFC4x3 · свойства, объёмы и 3D-геометрия"
        actions={
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept=".ifc,application/x-step"
              className="sr-only"
              aria-label="Выбрать IFC-файл"
              disabled={busy}
              onChange={(event) => {
                void importFile(event.target.files?.[0]);
                event.currentTarget.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={busy}
              className="btn-premium inline-flex items-center gap-2 px-3 py-2 text-xs font-medium disabled:cursor-not-allowed"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
              {busy ? "Обработка…" : "Загрузить IFC"}
            </button>
            {busy && (
              <button
                type="button"
                onClick={() => controllerRef.current?.abort()}
                className="rounded-lg border border-white/10 p-2 text-2 hover:bg-white/10 transition-colors"
                aria-label="Отменить импорт"
              >
                <XCircle className="h-4 w-4" />
              </button>
            )}
          </>
        }
      />

      {busy && progress && (
        <div className="surface-1 rounded-lg px-3 py-2" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-[11px] text-2">
            <span>{stageLabels[progress.stage]}</span>
            <span className="text-1">{Math.round((progress.completed / Math.max(progress.total, 1)) * 100)}%</span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-primary transition-all duration-300"
              style={{ width: `${Math.min(100, (progress.completed / Math.max(progress.total, 1)) * 100)}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {result && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg surface-1 px-3 py-2 text-[10px] text-2">
          <span className="inline-flex items-center gap-1 text-1">
            <CheckCircle2 className="h-3.5 w-3.5 text-primary" />
            {result.fileName}
          </span>
          <span>{result.model.elements.length.toLocaleString("ru-RU")} элементов</span>
          <span>{(result.model.geometryAssets ?? []).length.toLocaleString("ru-RU")} геом. объектов</span>
          <StatusBadge tone="info">{result.model.headerSchema}</StatusBadge>
          <span className="font-mono text-3">SHA-256 {result.model.sourceChecksum.slice(0, 12)}…</span>
          {criticalIssues.length > 0 && (
            <StatusBadge tone="error">{criticalIssues.length} критических · публикация заблокирована</StatusBadge>
          )}
          {warnings.length > 0 && (
            <StatusBadge tone="warning">{warnings.length} предупреждений</StatusBadge>
          )}
          <span className="basis-full text-3">
            Файл обработан в текущем сеансе. Для сохранения версии в проекте требуется серверное BIM-хранилище.
          </span>
        </div>
      )}

      <div className="min-h-[360px] flex-1 rounded-xl overflow-hidden border border-white/10 surface-1">
        <Viewer3D
          geometryAssets={result?.model.geometryAssets ?? []}
          elements={result?.model.elements ?? []}
          modelName={result?.fileName ?? "BIM Studio"}
        />
      </div>
    </section>
  );
};

export default IfcModelWorkspace;
