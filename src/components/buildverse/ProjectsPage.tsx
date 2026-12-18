import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Building2, MapPin, Plus, Search, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/useAuth";
import { useAppStore } from "@/store/useAppStore";
import { LocalProjectRepository } from "@/infrastructure/local/LocalProjectRepository";
import type { Project, ProjectType } from "@/domain/projects/Project";

const repository = new LocalProjectRepository();
const projectTypes: { value: ProjectType; label: string }[] = [
  { value: "private_house", label: "Частный дом" }, { value: "residential", label: "Жилой объект" },
  { value: "commercial", label: "Коммерческий объект" }, { value: "industrial", label: "Промышленный объект" },
  { value: "infrastructure", label: "Инфраструктура" }, { value: "other", label: "Другой объект" },
];
const typeLabels = Object.fromEntries(projectTypes.map((item) => [item.value, item.label]));
const statusLabels: Record<Project["status"], string> = { draft: "Черновик", active: "Активный", on_hold: "Приостановлен", completed: "Завершён", archived: "Архив" };
const stageLabels: Record<Project["lifecycleStage"], string> = {
  idea: "Идея", site_selection: "Выбор участка", concept: "Концепция", design: "Проектирование",
  documentation: "Документация", construction: "Строительство", commissioning: "Ввод в эксплуатацию", operation: "Эксплуатация",
};

const ProjectsPage = ({ onNavigate }: { onNavigate: (id: string) => void }) => {
  const { user } = useAuth();
  const setActiveProject = useAppStore((state) => state.setActiveProject);
  const activeProjectId = useAppStore((state) => state.activeProject.id);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [type, setType] = useState<ProjectType>("private_house");
  const [city, setCity] = useState("");
  const [area, setArea] = useState("");

  const loadProjects = useCallback(async () => {
    setLoading(true);
    try { setProjects(await repository.list(user.id)); }
    catch { toast.error("Не удалось загрузить локальные проекты"); }
    finally { setLoading(false); }
  }, [user.id]);
  useEffect(() => { void loadProjects(); }, [loadProjects]);

  const filtered = useMemo(() => projects.filter((project) => {
    const term = query.trim().toLocaleLowerCase();
    const matchesQuery = !term || [project.name, project.code, project.location.city].some((value) => value?.toLocaleLowerCase().includes(term));
    const matchesFilter = filter === "all" || (filter === "draft" && project.status === "draft") ||
      (filter === "active" && ["active", "on_hold"].includes(project.status)) || (filter === "completed" && project.status === "completed");
    return matchesQuery && matchesFilter;
  }), [projects, query, filter]);

  const createProject = async () => {
    if (!name.trim()) { toast.error("Укажите название проекта"); return; }
    const parsedArea = area.trim() ? Number(area) : null;
    if (parsedArea !== null && (!Number.isFinite(parsedArea) || parsedArea <= 0)) { toast.error("Площадь должна быть положительным числом"); return; }
    setSaving(true);
    try {
      const project = await repository.create({ ownerId: user.id, name, type, areaSqm: parsedArea, location: city.trim() ? { city: city.trim() } : {} });
      setProjects((current) => [project, ...current]);
      setName(""); setCity(""); setArea(""); setType("private_house"); setDialogOpen(false);
      toast.success("Проект создан и сохранён локально");
    } catch (error) { toast.error(error instanceof Error ? error.message : "Не удалось создать проект"); }
    finally { setSaving(false); }
  };

  const openProject = (project: Project) => { setActiveProject({ id: project.id, data: { ...project } }); onNavigate("chat"); };
  const archiveProject = async (project: Project) => {
    try {
      await repository.archive(user.id, project.id);
      if (activeProjectId === project.id) setActiveProject(null);
      await loadProjects();
      toast.success("Проект перемещён в архив");
    } catch { toast.error("Не удалось архивировать проект"); }
  };

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs text-amber-200">Локальное рабочее пространство. Проекты сохраняются в этом браузере и пока не синхронизируются между устройствами.</div>
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1"><Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" /><Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Найти проект по названию, коду или городу" className="pl-9 bg-white/5 border-white/10 text-foreground" /></div>
        <Button onClick={() => setDialogOpen(true)} className="bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30"><Plus className="h-4 w-4 mr-2" /> Новый проект</Button>
      </div>
      <div className="flex gap-2 flex-wrap">{[["all", "Все"], ["active", "Активные"], ["draft", "Черновики"], ["completed", "Завершённые"]].map(([value, label]) => <button key={value} onClick={() => setFilter(value)} className={`rounded-lg px-3 py-1.5 text-xs ${filter === value ? "bg-primary/20 text-primary border border-primary/30" : "glass-card text-muted-foreground"}`}>{label}</button>)}</div>
      {loading ? <div className="glass-card rounded-xl p-8 text-center text-sm text-muted-foreground">Загружаем проекты…</div> : filtered.length === 0 ? (
        <div className="glass-card rounded-2xl p-8 text-center space-y-3"><Building2 className="h-9 w-9 mx-auto text-muted-foreground/60" /><h3 className="text-sm font-semibold text-foreground">{projects.length ? "Проекты не найдены" : "Ваше пространство пока пусто"}</h3><p className="text-xs text-muted-foreground">{projects.length ? "Измените поисковый запрос или фильтр." : "Создайте первый проект — он станет основой для документов, BIM-модели, сметы и работы СтройМакса."}</p>{!projects.length && <Button onClick={() => setDialogOpen(true)} variant="outline" size="sm"><Plus className="h-4 w-4 mr-2" /> Создать первый проект</Button>}</div>
      ) : <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">{filtered.map((project) => (
        <article key={project.id} className={`glass-card rounded-xl p-4 space-y-3 border ${activeProjectId === project.id ? "border-primary/50" : "border-white/10"}`}>
          <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><Building2 className="h-4 w-4 text-primary shrink-0" /><h3 className="text-sm font-bold text-foreground truncate">{project.name}</h3></div><p className="mt-1 text-[11px] text-muted-foreground">{project.code} · {typeLabels[project.type]}</p></div><span className="text-[10px] rounded-full px-2 py-1 bg-white/10 text-muted-foreground whitespace-nowrap">{statusLabels[project.status]}</span></div>
          <div className="flex items-center justify-between gap-3 text-xs"><span className="text-muted-foreground">Этап: <span className="text-foreground">{stageLabels[project.lifecycleStage]}</span></span>{project.areaSqm && <span className="text-foreground">{project.areaSqm.toLocaleString("ru-RU")} м²</span>}</div>
          {project.location.city && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><MapPin className="h-3.5 w-3.5" />{project.location.city}</p>}
          <div className="flex gap-2"><Button size="sm" className="flex-1 bg-primary/20 hover:bg-primary/30 text-primary border border-primary/30" onClick={() => openProject(project)}><Sparkles className="h-3.5 w-3.5 mr-1.5" /> Работать с проектом</Button><Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => void archiveProject(project)} aria-label="Архивировать проект"><Archive className="h-4 w-4" /></Button></div>
        </article>
      ))}</div>}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>Создать строительный проект</DialogTitle><DialogDescription>Задайте основные сведения. Остальные параметры можно будет дополнить позже.</DialogDescription></DialogHeader>
        <div className="space-y-3"><div className="space-y-1.5"><Label>Название проекта *</Label><Input autoFocus value={name} onChange={(event) => setName(event.target.value)} placeholder="Например, Загородный дом" /></div>
          <div className="space-y-1.5"><Label>Тип объекта</Label><select value={type} onChange={(event) => setType(event.target.value as ProjectType)} className="w-full h-10 rounded-md border border-input bg-background px-3 text-sm text-foreground">{projectTypes.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></div>
          <div className="space-y-1.5"><Label>Город (необязательно)</Label><Input value={city} onChange={(event) => setCity(event.target.value)} placeholder="Город или населённый пункт" /></div>
          <div className="space-y-1.5"><Label>Площадь, м² (необязательно)</Label><Input type="number" min="0" step="0.1" value={area} onChange={(event) => setArea(event.target.value)} placeholder="Например, 180" /></div>
          <div className="flex justify-end gap-2 pt-2"><Button variant="ghost" onClick={() => setDialogOpen(false)}>Отмена</Button><Button onClick={() => void createProject()} disabled={saving}>{saving ? "Создание…" : "Создать проект"}</Button></div>
        </div></DialogContent></Dialog>
    </div>
  );
};
export default ProjectsPage;
