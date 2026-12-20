import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, FileUp, Loader2, XCircle } from "lucide-react";
import { runIfcImportPipeline, type IfcImportProgress, type IfcImportPipelineResult } from "@/infrastructure/bim/IfcImportPipeline";
import { WorkerIfcParser } from "@/infrastructure/bim/WorkerIfcParser";
import Viewer3D from "./Viewer3D";
import { useAppStore } from "@/store/useAppStore";
import { useAuth, getCurrentCsrfToken } from "@/hooks/useAuth";
import { HttpBimRevisionRepository } from "@/infrastructure/http/HttpBimRevisionRepository";
import { persistImportedBimRevision } from "@/application/use-cases/PersistImportedBimRevision";
import { verifyPersistedBimRevision } from "@/application/use-cases/VerifyPersistedBimRevision";
import type { BimElement, BimModel, BimModelRevision } from "@/domain/bim/BimModel";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";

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
  const [savedRevisionId, setSavedRevisionId] = useState<string | null>(null);
  const [restored, setRestored] = useState<{ model: BimModel; revision: BimModelRevision; elements: BimElement[]; geometryAssets: IfcGeometryAsset[]; fileName: string; sourceBytes: Uint8Array; lastModified: number } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [saving, setSaving] = useState(false);
  const activeProject = useAppStore((state) => state.activeProject);
  const { user } = useAuth();
  const modelIdRef = useRef<string>(globalThis.crypto.randomUUID());
  const revisionIdRef = useRef<string | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);
  const createdAtRef = useRef<string | null>(null);
  const sourceFileRef = useRef<File | null>(null);
  const currentRevisionRef = useRef<string | null>(null);
  const revisionNumberRef = useRef(1);
  const [progress, setProgress] = useState<IfcImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const projectContextGenerationRef = useRef(0);

  useEffect(() => () => controllerRef.current?.abort(), []);
  useEffect(() => {
    let cancelled = false;
    projectContextGenerationRef.current += 1;
    setSaving(false);
    setBusy(false);
    setProgress(null);
    setRestoring(false);
    setError(null);
    modelIdRef.current = globalThis.crypto.randomUUID();
    revisionIdRef.current = null;
    idempotencyKeyRef.current = null;
    createdAtRef.current = null;
    currentRevisionRef.current = null;
    revisionNumberRef.current = 1;
    sourceFileRef.current = null;
    setResult(null);
    setRestored(null);
    setSavedRevisionId(null);
    if (!activeProject.id || !user?.id) return () => { cancelled = true; };
    const restore = async () => {
      setRestoring(true);
      try {
        const repository = new HttpBimRevisionRepository({ csrfToken: getCurrentCsrfToken });
        const models = await repository.listModels(user.id, activeProject.id);
        const current = models.find((model) => model.currentRevisionId && model.status !== "failed" && model.status !== "archived");
        if (!current?.currentRevisionId || cancelled) return;
        const stored = await repository.getRevision(user.id, activeProject.id, current.id, current.currentRevisionId);
        if (!stored || cancelled) return;
        const actualChecksum = await checksumSha256(stored.source.bytes);
        if (actualChecksum !== stored.source.checksum || actualChecksum !== stored.revision.sourceChecksum) {
          throw new Error("Сохранённая IFC-модель не прошла проверку контрольной суммы.");
        }
        modelIdRef.current = current.id;
        currentRevisionRef.current = stored.revision.id;
        revisionNumberRef.current = stored.revision.revisionNumber + 1;
        setRestored({
          model: stored.model,
          revision: stored.revision,
          elements: stored.elements,
          geometryAssets: stored.geometryAssets,
          fileName: stored.source.fileName,
          sourceBytes: stored.source.bytes.slice(),
          lastModified: stored.source.lastModified,
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Не удалось восстановить BIM-модель проекта.");
      } finally {
        if (!cancelled) setRestoring(false);
      }
    };
    void restore();
    return () => {
      cancelled = true;
      controllerRef.current?.abort();
    };
  }, [activeProject.id, user?.id]);

  const importFile = async (file?: File) => {
    if (!file) return;
    const operationGeneration = projectContextGenerationRef.current;
    controllerRef.current?.abort();
    sourceFileRef.current = file;
    const revisionId = globalThis.crypto.randomUUID();
    revisionIdRef.current = revisionId;
    idempotencyKeyRef.current = globalThis.crypto.randomUUID();
    createdAtRef.current = new Date().toISOString();
    const controller = new AbortController();
    controllerRef.current = controller;
    setBusy(true);
    setError(null);
    setResult(null);
    setRestored(null);
    setSavedRevisionId(null);
    setProgress({ stage: "validating_file", completed: 0, total: 4 });
    try {
      const imported = await runIfcImportPipeline(file, {
        modelRevisionId: revisionId,
        includeGeometry: true,
        signal: controller.signal,
        onProgress: (nextProgress) => {
          if (projectContextGenerationRef.current === operationGeneration) setProgress(nextProgress);
        },
      }, {
        parser: new WorkerIfcParser(),
        checksum: checksumSha256,
      });
      if (projectContextGenerationRef.current === operationGeneration) setResult(imported);
    } catch (cause) {
      if (projectContextGenerationRef.current === operationGeneration && !(cause instanceof DOMException && cause.name === "AbortError")) {
        setError(cause instanceof Error ? cause.message : "Не удалось обработать IFC-файл");
      }
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setBusy(false);
      }
    }
  };

  const saveRevision = async () => {
    if (!result || !activeProject.id || !user?.id) return;
    if (result.model.validationIssues.some((issue) => issue.severity === "error")) { setError("Сохранение заблокировано: IFC-модель содержит критические ошибки проверки."); return; }
    const operationGeneration = projectContextGenerationRef.current;
    const projectId = activeProject.id;
    const ownerId = user.id;
    const modelId = modelIdRef.current;
    const revisionNumber = revisionNumberRef.current;
    const expectedCurrentRevisionId = currentRevisionRef.current;
    setSaving(true); setError(null);
    try {
      const file = sourceFileRef.current;
      if (!file) throw new Error("Исходный IFC-файл больше недоступен. Загрузите его повторно.");
      const sourceBytes = new Uint8Array(await file.arrayBuffer());
      const revisionId = revisionIdRef.current;
      if (!revisionId) throw new Error("Идентификатор IFC-ревизии отсутствует. Загрузите файл повторно.");
      const idempotencyKey = idempotencyKeyRef.current;
      const createdAt = createdAtRef.current;
      if (!createdAt) throw new Error("Время создания ревизии отсутствует. Загрузите файл повторно.");
      if (!idempotencyKey) throw new Error("Ключ безопасного повтора отсутствует. Загрузите файл повторно.");
      const repository = new HttpBimRevisionRepository({ csrfToken: getCurrentCsrfToken });
      const committed = await persistImportedBimRevision({
        ownerId, projectId, modelId, revisionId,
        revisionNumber, sourceDocumentId: "ifc-source-" + modelId,
        sourceDocumentRevisionId: revisionId, fileName: result.fileName, fileLastModified: result.lastModified,
        sourceBytes, imported: result.model, expectedCurrentRevisionId,
        idempotencyKey, createdAt,
      }, { revisions: repository, checksum: checksumSha256 });
      const reopened = await repository.getRevision(ownerId, projectId, modelId, committed.revision.id);
      if (!reopened) {
        throw new Error("Сервер сохранил ревизию, но не вернул её при контрольном повторном чтении.");
      }
      await verifyPersistedBimRevision({
        expectedModelId: modelId,
        expectedRevisionId: committed.revision.id,
        expectedChecksum: result.model.sourceChecksum,
        expectedSourceBytes: sourceBytes,
        expectedElements: result.model.elements,
        expectedGeometryAssets: result.model.geometryAssets ?? [],
        ...reopened,
      }, checksumSha256);
      // A project/account switch may happen while the server request is in flight.
      // The write remains scoped to the captured server project, but its result must
      // never mutate the newly selected project's workspace state.
      if (projectContextGenerationRef.current === operationGeneration) {
        currentRevisionRef.current = committed.revision.id;
        revisionNumberRef.current = committed.revision.revisionNumber + 1;
        setSavedRevisionId(reopened.revision.id);
      }
    } catch (cause) {
      if (projectContextGenerationRef.current === operationGeneration) {
        setError(cause instanceof Error ? cause.message : "Не удалось сохранить BIM-ревизию на сервере.");
      }
    } finally {
      if (projectContextGenerationRef.current === operationGeneration) setSaving(false);
    }
  };

  const criticalIssues = result?.model.validationIssues.filter((issue) => issue.severity === "error") ?? [];
  const warnings = result?.model.validationIssues.filter((issue) => issue.severity === "warning") ?? [];

  return (
    <section className="flex h-full min-h-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0b1824]/90 p-3">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-slate-100">BIM · IFC Workspace</h3>
          <p className="mt-1 text-[11px] text-slate-400">
            Импорт IFC2x3, IFC4 и IFC4x3 · извлечение свойств, объёмов и 3D-геометрии
          </p>
        </div>
        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".ifc,application/x-step"
            className="sr-only"
            aria-label="Выбрать IFC-файл"
            disabled={busy || !activeProject.id}
            onChange={(event) => {
              void importFile(event.target.files?.[0]);
              event.currentTarget.value = "";
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={busy || !activeProject.id}
            className="inline-flex items-center gap-2 rounded-lg border border-teal-400/30 bg-teal-400/10 px-3 py-2 text-xs font-medium text-teal-200 transition hover:bg-teal-400/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {busy ? "Обработка…" : "Загрузить IFC"}
          </button>
          {busy && (
            <button
              type="button"
              onClick={() => controllerRef.current?.abort()}
              className="rounded-lg border border-white/10 p-2 text-slate-300 hover:bg-white/10"
              aria-label="Отменить импорт"
            >
              <XCircle className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {busy && progress && (
        <div className="rounded-lg border border-white/10 bg-[#0b1824]/80 px-3 py-2" role="status" aria-live="polite">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
            <span>{stageLabels[progress.stage]}</span>
            <span>{Math.round((progress.completed / Math.max(progress.total, 1)) * 100)}%</span>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-teal-400 transition-all" style={{ width: `${Math.min(100, progress.completed / Math.max(progress.total, 1) * 100)}%` }} />
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-400/30 bg-red-400/10 px-3 py-2 text-xs text-red-200" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {!activeProject.id && <div className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">Сначала выберите серверный проект в разделе «Мои проекты». IFC нельзя сохранить без подтверждённого проекта.</div>}
      {restoring && <div className="rounded-lg border border-white/10 bg-[#0b1824]/80 px-3 py-2 text-xs text-slate-300" role="status">Восстанавливаем BIM-модель и геометрию из серверного хранилища…</div>}
      {restored && !result && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-teal-400/20 bg-teal-400/5 px-3 py-2 text-xs text-slate-300"><CheckCircle2 className="h-4 w-4 text-teal-300" /><span>{restored.fileName}</span><span>{restored.elements.length.toLocaleString("ru-RU")} элементов</span><span>{restored.revision.ifcSchema}</span><span>Ревизия {restored.revision.revisionNumber}</span><span className="text-teal-200">Восстановлено из PostgreSQL · SHA-256 подтверждён</span><button type="button" onClick={() => void importFile(new File([restored.sourceBytes.slice().buffer], restored.fileName, { type: "application/x-step", lastModified: restored.lastModified }))} disabled={busy || restoring} className="rounded-lg border border-teal-400/30 bg-teal-400/10 px-3 py-1.5 text-xs text-teal-100 disabled:opacity-40">Подготовить следующую ревизию</button></div>}
      {result && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-white/10 bg-[#0b1824]/80 px-3 py-2 text-[10px] text-slate-300">
          <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-teal-300" />{result.fileName}</span>
          <span>{result.model.elements.length.toLocaleString("ru-RU")} элементов</span>
          <span>{(result.model.geometryAssets ?? []).length.toLocaleString("ru-RU")} геометрических объектов</span>
          <span>{result.model.headerSchema}</span>
          <span className="font-mono text-slate-500">SHA-256 {result.model.sourceChecksum.slice(0, 12)}…</span>
          {criticalIssues.length > 0 && <span className="text-red-300">{criticalIssues.length} критических ошибок · публикация заблокирована</span>}
          {warnings.length > 0 && <span className="text-amber-200">{warnings.length} предупреждений</span>}
          <span className="basis-full text-slate-500">{savedRevisionId ? "Серверная ревизия " + savedRevisionId + " сохранена и повторно прочитана с проверкой исходного IFC." : "Модель проверена локально. Сохраните ревизию в выбранный серверный проект."}</span>
          {savedRevisionId && <span className="text-teal-200">Серверное сохранение подтверждено</span>}
          {!savedRevisionId && <button type="button" onClick={() => void saveRevision()} disabled={saving || !activeProject.id || criticalIssues.length > 0} className="mt-2 rounded-lg border border-teal-400/30 bg-teal-400/10 px-3 py-2 text-xs font-medium text-teal-100 disabled:opacity-40">{saving ? "Сохраняем и проверяем…" : "Сохранить BIM-ревизию в проект"}</button>}
        </div>
      )}

      <div className="min-h-[360px] flex-1">
        <Viewer3D
          geometryAssets={result?.model.geometryAssets ?? restored?.geometryAssets ?? []}
          elements={result?.model.elements ?? restored?.elements ?? []}
          modelName={result?.fileName ?? restored?.fileName ?? "BIM Studio"}
        />
      </div>
    </section>
  );
};

export default IfcModelWorkspace;
