import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, FileText, Plus, Search, RotateCcw, CheckCircle2, Clock3, FileSearch, Upload, Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useAppStore } from "@/store/useAppStore";
import { LocalDocumentRepository } from "@/infrastructure/local/LocalDocumentRepository";
import type { DocumentCategory, DocumentStatus, ProjectDocument } from "@/domain/documents/Document";
import { IndexedDbDocumentStorage } from "@/infrastructure/local/IndexedDbDocumentStorage";

const repository = new LocalDocumentRepository();
const categories: { value: DocumentCategory; label: string }[] = [
  { value: "architecture", label: "Архитектура" }, { value: "structural", label: "Конструкции" },
  { value: "mep", label: "Инженерные системы" }, { value: "survey", label: "Изыскания" },
  { value: "permit", label: "Разрешительная документация" }, { value: "estimate", label: "Сметы" },
  { value: "contract", label: "Договоры" }, { value: "schedule", label: "Графики" },
  { value: "construction", label: "Строительство" }, { value: "commissioning", label: "Ввод в эксплуатацию" },
  { value: "operation", label: "Эксплуатация" }, { value: "other", label: "Прочее" },
];
const categoryLabels = Object.fromEntries(categories.map((item) => [item.value, item.label]));
const statusLabels: Record<DocumentStatus, string> = { draft: "Черновик", in_review: "На согласовании", approved: "Утверждён", archived: "Архив" };

const DocumentsPage = ({ onNavigate }: { onNavigate: (id: string) => void }) => {
  const { user } = useAuth();
  const activeProject = useAppStore((state) => state.activeProject);
  const [documents, setDocuments] = useState<ProjectDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<DocumentCategory>("architecture");
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [fileBusy, setFileBusy] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    if (!activeProject.id) { setDocuments([]); return; }
    setLoading(true);
    try { setDocuments(await repository.list(user.id, activeProject.id)); }
    catch { toast.error("Не удалось загрузить документы проекта"); }
    finally { setLoading(false); }
  }, [activeProject.id, user.id]);

  useEffect(() => { void loadDocuments(); }, [loadDocuments]);

  const filtered = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return documents.filter((document) => !term || [document.title, document.code, document.description, categoryLabels[document.category]].some((value) => value.toLocaleLowerCase().includes(term)));
  }, [documents, query]);

  const createDocument = async () => {
    if (!activeProject.id || !title.trim()) { toast.error("Укажите название документа"); return; }
    setSaving(true);
    try {
      const created = await repository.create({ ownerId: user.id, projectId: activeProject.id, title, description, category });
      setDocuments((current) => [created, ...current]);
      setTitle(""); setDescription(""); setCategory("architecture"); setDialogOpen(false);
      toast.success("Карточка документа создана");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Не удалось создать документ"); }
    finally { setSaving(false); }
  };

  const updateStatus = async (document: ProjectDocument, status: Exclude<DocumentStatus, "archived">) => {
    if (!activeProject.id) return;
    try {
      const updated = await repository.setStatus(user.id, activeProject.id, document.id, status, document.currentRevision);
      setDocuments((current) => current.map((item) => item.id === updated.id ? updated : item));
      toast.success(`Статус: ${statusLabels[status].toLocaleLowerCase()}`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Не удалось изменить статус"); }
  };

  const addRevision = async (document: ProjectDocument) => {
    if (!activeProject.id) return;
    const note = window.prompt("Кратко опишите изменения в новой редакции:");
    if (!note?.trim()) return;
    try {
      const updated = await repository.addRevision(user.id, activeProject.id, document.id, { changeNote: note, createdBy: user.id }, document.currentRevision);
      setDocuments((current) => current.map((item) => item.id === updated.id ? updated : item));
      toast.success(`Создана редакция №${updated.currentRevision}`);
    } catch (error) { toast.error(error instanceof Error ? error.message : "Не удалось создать редакцию"); }
  };

  const uploadRevision = async (document: ProjectDocument, file: File | undefined) => {
    if (!activeProject.id || !file) return;
    const note = window.prompt("Опишите содержимое загружаемой редакции:", "Загружен файл документа");
    if (!note?.trim()) return;
    const revisionId = crypto.randomUUID();
    let storageKey: string | null = null;
    setFileBusy(document.id);
    try {
      const storage = new IndexedDbDocumentStorage();
      const metadata = await storage.put({
        ownerId: user.id, projectId: activeProject.id, documentId: document.id,
        revisionId, file, fileName: file.name, mimeType: file.type || "application/octet-stream",
      });
      storageKey = metadata.storageKey;
      const updated = await repository.addRevision(
        user.id, activeProject.id, document.id,
        { revisionId, file: metadata, changeNote: note, createdBy: user.id },
        document.currentRevision,
      );
      setDocuments((current) => current.map((item) => item.id === updated.id ? updated : item));
      toast.success(`Файл сохранён в редакции R${updated.currentRevision}`);
    } catch (error) {
      if (storageKey) {
        try { await new IndexedDbDocumentStorage().delete(user.id, activeProject.id, storageKey); } catch { /* Preserve the original upload error. */ }
      }
      toast.error(error instanceof Error ? error.message : "Не удалось загрузить файл");
    } finally { setFileBusy(null); }
  };

  const downloadRevision = async (document: ProjectDocument, storageKey: string) => {
    if (!activeProject.id) return;
    setFileBusy(document.id);
    try {
      const stored = await new IndexedDbDocumentStorage().get(user.id, activeProject.id, storageKey);
      if (!stored) throw new Error("Файл не найден в локальном хранилище этого проекта");
      const url = URL.createObjectURL(stored.blob);
      const anchor = window.document.createElement("a");
      anchor.href = url;
      anchor.download = stored.metadata.fileName;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Не удалось скачать файл");
    } finally { setFileBusy(null); }
  };

  const archiveDocument = async (document: ProjectDocument) => {
    if (!activeProject.id) return;
    try {
      await repository.archive(user.id, activeProject.id, document.id);
      setDocuments((current) => current.filter((item) => item.id !== document.id));
      toast.success("Документ перемещён в архив");
    } catch { toast.error("Не удалось архивировать документ"); }
  };

  if (!activeProject.id) return (
    <div className="glass-card rounded-2xl p-8 text-center space-y-3">
      <FileSearch className="w-10 h-10 mx-auto text-primary/70" />
      <h2 className="text-lg font-bold text-foreground">Сначала выберите проект</h2>
      <p className="text-sm text-muted-foreground">Документы ведутся в контексте конкретного строительного объекта.</p>
      <Button onClick={() => onNavigate("projects")}>Перейти в «Мои проекты»</Button>
    </div>
  );

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-200">
        Локальный CDE-прототип · карточки и файлы редакций сохраняются в браузере (IndexedDB, лимит файла 100 МБ). Синхронизация между устройствами, серверное резервирование, антивирусная проверка, электронная подпись и юридически значимое согласование не подключены.
      </div>
      <div className="glass-card rounded-xl p-4 flex flex-col sm:flex-row sm:items-center gap-3 justify-between">
        <div><p className="text-[11px] text-muted-foreground">Активный проект</p><h2 className="text-base font-semibold text-foreground">{String(activeProject.data?.name ?? "Строительный проект")}</h2></div>
        <Button onClick={() => setDialogOpen(true)}><Plus className="w-4 h-4 mr-2" /> Добавить документ</Button>
      </div>
      <div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Поиск по названию, коду или описанию" className="pl-9 bg-white/5 border-white/10" /></div>
      {loading ? <div className="glass-card rounded-xl p-8 text-center text-sm text-muted-foreground">Загружаем реестр документов…</div> :
        filtered.length === 0 ? <div className="glass-card rounded-xl p-8 text-center space-y-2"><FileText className="w-9 h-9 mx-auto text-muted-foreground/60" /><h3 className="text-sm font-semibold text-foreground">{documents.length ? "Документы не найдены" : "Реестр документов пока пуст"}</h3><p className="text-xs text-muted-foreground">Создайте первую карточку и начните вести историю редакций проектной документации.</p></div> :
        <div className="space-y-3">{filtered.map((document) => (
          <article key={document.id} className="glass-card rounded-xl p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0"><div className="flex items-center gap-2"><FileText className="w-4 h-4 text-primary shrink-0" /><h3 className="text-sm font-semibold text-foreground truncate">{document.title}</h3></div><p className="mt-1 text-[11px] text-muted-foreground">{document.code} · {categoryLabels[document.category]}</p></div>
              <span className="rounded-full bg-white/10 px-2 py-1 text-[10px] text-muted-foreground whitespace-nowrap">{statusLabels[document.status]}</span>
            </div>
            {document.description && <p className="text-xs text-muted-foreground">{document.description}</p>}
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground"><span>Редакция: <strong className="text-foreground">R{document.currentRevision}</strong></span><span>История: {document.revisions.length} ред.</span><span>Обновлён: {new Date(document.updatedAt).toLocaleDateString("ru-RU")}</span></div>
            <div className="flex flex-wrap gap-2">
              {document.status === "draft" && <Button size="sm" variant="outline" onClick={() => void updateStatus(document, "in_review")}><Clock3 className="w-3.5 h-3.5 mr-1.5" /> На согласование</Button>}
              {document.status === "in_review" && <Button size="sm" onClick={() => void updateStatus(document, "approved")}><CheckCircle2 className="w-3.5 h-3.5 mr-1.5" /> Утвердить (демо)</Button>}
              <Button size="sm" variant="outline" onClick={() => void addRevision(document)}><RotateCcw className="w-3.5 h-3.5 mr-1.5" /> Новая редакция</Button>
              <label className="inline-flex h-9 items-center justify-center rounded-md border border-input bg-background px-3 text-xs font-medium cursor-pointer hover:bg-accent hover:text-accent-foreground">
                <Upload className="w-3.5 h-3.5 mr-1.5" /> {fileBusy === document.id ? "Обработка…" : "Загрузить файл"}
                <input type="file" className="sr-only" disabled={fileBusy !== null} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void uploadRevision(document, file); }} />
              </label>
              <Button size="sm" variant="ghost" onClick={() => void archiveDocument(document)} aria-label="Архивировать документ"><Archive className="w-3.5 h-3.5" /></Button>
            </div>
            <details className="text-xs text-muted-foreground"><summary className="cursor-pointer select-none">История редакций</summary><div className="mt-2 space-y-2">{document.revisions.slice().reverse().map((revision) => <div key={revision.id} className="border-l border-white/15 pl-3"><p className="text-foreground">R{revision.revisionNumber} · {new Date(revision.createdAt).toLocaleString("ru-RU")}</p><p>{revision.changeNote}</p>{revision.file?.storageKey && <div className="mt-1 flex flex-wrap items-center gap-2"><span>{revision.file.fileName} · {(revision.file.sizeBytes / 1024 / 1024).toFixed(2)} МБ</span><Button size="sm" variant="ghost" className="h-7 px-2" disabled={fileBusy !== null} onClick={() => void downloadRevision(document, revision.file!.storageKey!)}><Download className="w-3 h-3 mr-1" /> Скачать</Button></div>}</div>)}</div></details>
          </article>
        ))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Новая карточка документа</DialogTitle><DialogDescription>Создайте карточку документа. Файлы добавляются отдельными редакциями после создания карточки.</DialogDescription></DialogHeader>
        <div className="space-y-3"><div className="space-y-1.5"><Label>Название *</Label><Input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Например, План первого этажа" /></div>
          <div className="space-y-1.5"><Label>Категория</Label><select value={category} onChange={(event) => setCategory(event.target.value as DocumentCategory)} className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground">{categories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
          <div className="space-y-1.5"><Label>Описание</Label><Input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Назначение и состав документа" /></div>
          <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={() => setDialogOpen(false)}>Отмена</Button><Button onClick={() => void createDocument()} disabled={saving}>{saving ? "Создание…" : "Создать карточку"}</Button></div>
        </div></DialogContent></Dialog>
    </div>
  );
};
export default DocumentsPage;
