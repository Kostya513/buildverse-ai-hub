import { Suspense, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Grid, OrbitControls } from "@react-three/drei";
import { Color, DoubleSide } from "three";
import type { BufferGeometry } from "three";
import { Box, ChevronDown, ChevronRight, Eye, EyeOff, Layers3, MousePointer2, Search } from "lucide-react";
import type { BimElement } from "@/domain/bim/BimModel";
import { buildBimSpatialTree, type BimSpatialTreeNode } from "@/domain/bim/BimSpatialTree";
import type { IfcGeometryAsset } from "@/application/ports/IfcParser";
import {
  createIfcAssetGeometries,
  disposeIfcGeometries,
  type IfcGeometryRenderMetadata,
} from "@/infrastructure/bim/IfcGeometryBuffer";

interface Viewer3DProps {
  /** Geometry extracted from the selected, validated IFC revision. */
  geometryAssets?: IfcGeometryAsset[];
  /** Element index belonging to the same IFC revision as geometryAssets. */
  elements?: BimElement[];
  modelName?: string;
}

interface SpatialTreeItemProps {
  node: BimSpatialTreeNode; depth: number; selectedGlobalId: string | null;
  visibleTypes: Record<string, boolean>; expandedIds: Set<string>;
  onSelect: (id: string) => void; onToggleVisibility: (id: string) => void;
  onToggleExpanded: (id: string) => void;
}

const SpatialTreeItem = ({ node, depth, selectedGlobalId, visibleTypes, expandedIds, onSelect, onToggleVisibility, onToggleExpanded }: SpatialTreeItemProps) => {
  const { element } = node;
  const expanded = expandedIds.has(element.globalId);
  const hasChildren = node.children.length > 0;
  const selected = selectedGlobalId === element.globalId;
  const visible = visibleTypes[element.globalId] !== false;
  return (
    <div>
      <div className={`group flex min-w-0 items-center gap-1 rounded-lg pr-1 transition ${selected ? "bg-teal-400/15 ring-1 ring-teal-400/30" : "hover:bg-white/5"}`} style={{ paddingLeft: 5 + depth * 12 }}>
        <button type="button" className="shrink-0 rounded p-1 text-slate-500 hover:bg-white/10 disabled:opacity-20" onClick={() => onToggleExpanded(element.globalId)} disabled={!hasChildren} aria-label={expanded ? "Свернуть узел" : "Развернуть узел"} aria-expanded={hasChildren ? expanded : undefined}>
          {hasChildren ? (expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />) : <span className="block h-3 w-3" />}
        </button>
        <button type="button" onClick={() => onSelect(element.globalId)} className="min-w-0 flex-1 py-2 text-left" aria-pressed={selected}>
          <span className={`block truncate text-[11px] ${selected ? "font-semibold text-teal-200" : "text-slate-200"}`}>{element.name?.trim() || element.ifcType}</span>
          <span className="block truncate text-[9px] text-slate-500">{element.ifcType} · {element.globalId.slice(0, 8)}</span>
        </button>
        <button type="button" onClick={() => onToggleVisibility(element.globalId)} className="shrink-0 rounded p-1 text-slate-500 opacity-70 hover:bg-white/10 hover:text-slate-200 group-hover:opacity-100" aria-label={visible ? "Скрыть геометрию элемента" : "Показать геометрию элемента"} aria-pressed={visible}>
          {visible ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
        </button>
      </div>
      {hasChildren && expanded && <div>{node.children.map((child) => <SpatialTreeItem key={child.element.globalId} node={child} depth={depth + 1} selectedGlobalId={selectedGlobalId} visibleTypes={visibleTypes} expandedIds={expandedIds} onSelect={onSelect} onToggleVisibility={onToggleVisibility} onToggleExpanded={onToggleExpanded} />)}</div>}
    </div>
  );
};

const filterSpatialTree = (nodes: BimSpatialTreeNode[], query: string): BimSpatialTreeNode[] => {
  if (!query) return nodes;
  const needle = query.toLocaleLowerCase();
  return nodes.flatMap((node) => {
    const children = filterSpatialTree(node.children, query);
    const ownMatch = [node.element.name, node.element.ifcType, node.element.globalId].some((value) => value?.toLocaleLowerCase().includes(needle));
    return ownMatch || children.length > 0 ? [{ ...node, children }] : [];
  });
};

interface RenderPiece {
  globalId: string;
  geometry: BufferGeometry;
  color: Color;
  opacity: number;
}

const IfcModel = ({
  pieces,
  selectedGlobalId,
  onSelect,
}: {
  pieces: RenderPiece[];
  selectedGlobalId: string | null;
  onSelect: (globalId: string) => void;
}) => (
  <group>
    {pieces.map((piece, index) => (
      <mesh
        key={`${piece.globalId}:${index}`}
        geometry={piece.geometry}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(piece.globalId);
        }}
        castShadow
        receiveShadow
      >
        <meshStandardMaterial
          color={piece.color}
          roughness={0.78}
          metalness={0.04}
          transparent={piece.opacity < 1}
          opacity={piece.opacity}
          side={DoubleSide}
          emissive={selectedGlobalId === piece.globalId ? "#0d9488" : "#000000"}
          emissiveIntensity={selectedGlobalId === piece.globalId ? 0.32 : 0}
        />
      </mesh>
    ))}
  </group>
);

const Viewer3D = ({
  geometryAssets = [],
  elements = [],
  modelName,
}: Viewer3DProps) => {
  const [selectedGlobalId, setSelectedGlobalId] = useState<string | null>(null);
  const [showExplorer, setShowExplorer] = useState(true);
  const [visibleTypes, setVisibleTypes] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState("");
  const [expandedIds, setExpandedIds] = useState<Set<string>>(new Set());

  const pieces = useMemo<RenderPiece[]>(() => {
    const result: RenderPiece[] = [];
    for (const asset of geometryAssets) {
      const geometries = createIfcAssetGeometries(asset);
      geometries.forEach((geometry, index) => {
        const metadata = geometry.userData.ifc as IfcGeometryRenderMetadata | undefined;
        const sourceColor = metadata?.color;
        const color = sourceColor
          ? new Color(sourceColor.r, sourceColor.g, sourceColor.b)
          : new Color("#a8b7c5");
        result.push({
          globalId: asset.globalId,
          geometry,
          color,
          opacity: sourceColor?.a ?? 1,
        });
      });
    }
    return result;
  }, [geometryAssets]);

  useEffect(() => () => {
    disposeIfcGeometries(pieces.map((piece) => piece.geometry));
  }, [pieces]);

  const spatialTree = useMemo(() => buildBimSpatialTree(elements), [elements]);
  const filteredSpatialTree = useMemo(() => filterSpatialTree(spatialTree, searchQuery.trim()), [spatialTree, searchQuery]);
  useEffect(() => {
    const expanded = new Set<string>();
    const visit = (nodes: BimSpatialTreeNode[]) => nodes.forEach((node) => {
      if (node.children.length > 0 && (searchQuery.trim() || node.relation === "spatial")) expanded.add(node.element.globalId);
      visit(node.children);
    });
    visit(spatialTree);
    setExpandedIds(expanded);
  }, [spatialTree, searchQuery]);

  useEffect(() => {
    if (selectedGlobalId && !elements.some((element) => element.globalId === selectedGlobalId)) setSelectedGlobalId(null);
  }, [elements, selectedGlobalId]);

  const visiblePieces = useMemo(
    () => pieces.filter((piece) => visibleTypes[piece.globalId] !== false),
    [pieces, visibleTypes],
  );

  const selectedElement = elements.find((element) => element.globalId === selectedGlobalId) ?? null;
  const geometryElementIds = new Set(geometryAssets.map((asset) => asset.globalId));

  const toggleElementVisibility = (id: string) => setVisibleTypes((current) => ({ ...current, [id]: current[id] === false }));
  const toggleExpanded = (id: string) => setExpandedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  return (
    <div className="relative flex h-full min-h-[420px] w-full overflow-hidden rounded-2xl border border-white/10 bg-[#07111b]">
      <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex items-center justify-between gap-3 p-3">
        <div className="pointer-events-auto flex min-w-0 items-center gap-2 rounded-xl border border-white/10 bg-[#0b1824]/90 px-3 py-2 backdrop-blur-xl">
          <Box className="h-4 w-4 shrink-0 text-teal-300" />
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-slate-100">{modelName || "BIM Studio"}</div>
            <div className="text-[10px] text-slate-400">
              {elements.length.toLocaleString("ru-RU")} элементов · {geometryAssets.length.toLocaleString("ru-RU")} геометрических объектов
            </div>
          </div>
        </div>
        <div className="pointer-events-auto flex items-center gap-1 rounded-xl border border-white/10 bg-[#0b1824]/90 p-1 backdrop-blur-xl">
          <button
            type="button"
            onClick={() => setShowExplorer((value) => !value)}
            aria-label={showExplorer ? "Скрыть дерево модели" : "Показать дерево модели"}
            aria-pressed={showExplorer}
            className="rounded-lg p-2 text-slate-300 transition hover:bg-white/10 hover:text-white"
          >
            <Layers3 className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="relative min-w-0 flex-1">
        <Canvas
          camera={{ position: [12, 9, 12], fov: 42, near: 0.01, far: 100000 }}
          shadows
          dpr={[1, 2]}
          gl={{ antialias: true, alpha: false, logarithmicDepthBuffer: true }}
          onPointerMissed={() => setSelectedGlobalId(null)}
        >
          <color attach="background" args={["#07111b"]} />
          <ambientLight intensity={0.75} />
          <directionalLight position={[30, 45, 20]} intensity={2.1} castShadow />
          <directionalLight position={[-20, 15, -25]} intensity={0.65} />
          <Suspense fallback={null}>
            <IfcModel
              pieces={visiblePieces}
              selectedGlobalId={selectedGlobalId}
              onSelect={setSelectedGlobalId}
            />
            <Environment preset="city" />
          </Suspense>
          <Grid
            position={[0, -0.02, 0]}
            args={[200, 200]}
            cellSize={1}
            cellThickness={0.45}
            cellColor="#25404d"
            sectionSize={10}
            sectionThickness={0.8}
            sectionColor="#37616a"
            fadeDistance={120}
            fadeStrength={1.5}
            infiniteGrid
          />
          <OrbitControls makeDefault enableDamping dampingFactor={0.08} />
        </Canvas>

        {geometryAssets.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-6 pt-12">
            <div className="max-w-md rounded-2xl border border-white/10 bg-[#0b1824]/90 p-6 text-center shadow-2xl backdrop-blur-xl">
              <div className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-teal-400/10 text-teal-300">
                <Box className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-white">Модель IFC ещё не загружена</h3>
              <p className="mt-2 text-xs leading-5 text-slate-400">
                Здесь отображается геометрия выбранной версии BIM-модели. Демонстрационные объекты и вымышленные свойства не используются.
              </p>
            </div>
          </div>
        )}

        <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-white/10 bg-[#0b1824]/85 px-3 py-2 text-[10px] text-slate-400 backdrop-blur-xl">
          <MousePointer2 className="h-3 w-3" />
          Выберите элемент модели · Вращение и масштабирование мышью
        </div>
      </div>

      {showExplorer && (
        <aside className="absolute bottom-3 left-3 top-16 z-20 flex w-64 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#0b1824]/95 shadow-2xl backdrop-blur-xl md:static md:bottom-auto md:left-auto md:top-auto md:shrink-0 md:rounded-none md:border-y-0 md:border-r-0 md:border-l md:border-white/10">
          <div className="border-b border-white/10 px-3 py-3">
            <div className="flex items-center justify-between gap-2"><div className="text-xs font-semibold text-slate-100">Структура модели</div><span className="text-[10px] tabular-nums text-slate-500">{elements.length.toLocaleString("ru-RU")}</span></div>
            <div className="mt-1 text-[10px] text-slate-500">Пространственная структура IFC · GlobalId</div>
            <label className="mt-3 flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-2 py-2">
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Найти элемент или тип IFC" className="min-w-0 flex-1 bg-transparent text-[11px] text-slate-200 outline-none placeholder:text-slate-600" aria-label="Поиск по BIM-дереву" />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {filteredSpatialTree.length === 0 ? <p className="px-2 py-3 text-xs leading-5 text-slate-500">{elements.length === 0 ? "Дерево элементов появится после импорта IFC-модели." : "По вашему запросу элементы не найдены."}</p> : filteredSpatialTree.map((node) => (
              <SpatialTreeItem key={node.element.globalId} node={node} depth={0} selectedGlobalId={selectedGlobalId} visibleTypes={visibleTypes} expandedIds={expandedIds} onSelect={setSelectedGlobalId} onToggleVisibility={toggleElementVisibility} onToggleExpanded={toggleExpanded} />
            ))}
          </div>
          {selectedElement && (
            <div className="border-t border-white/10 p-3">
              <div className="mb-2 text-[11px] font-semibold text-teal-300">Свойства элемента</div>
              <div className="max-h-64 space-y-3 overflow-y-auto pr-1 text-[10px]">
                <div><div className="text-slate-500">Наименование</div><div className="break-words text-slate-200">{selectedElement.name || "Без названия"}</div></div>
                <div><div className="text-slate-500">Тип IFC / PredefinedType</div><div className="text-slate-200">{selectedElement.ifcType}{selectedElement.predefinedType ? " · " + selectedElement.predefinedType : ""}</div></div>
                <div><div className="text-slate-500">Описание</div><div className="break-words text-slate-300">{selectedElement.description || "Не задано в IFC"}</div></div>
                <div><div className="text-slate-500">GlobalId</div><div className="break-all font-mono text-slate-300">{selectedElement.globalId}</div></div>
                <div><div className="text-slate-500">Геометрия</div><div className="text-slate-200">{geometryElementIds.has(selectedElement.globalId) ? "Загружена" : "Не предоставлена"}</div></div>
                <div><div className="text-slate-500">Материалы IFC</div><div className="text-slate-200">{selectedElement.materialNames.length ? selectedElement.materialNames.join(", ") : "Не указаны"}</div></div>
                <div><div className="mb-1 text-slate-500">Наборы свойств ({selectedElement.propertySets.length})</div>
                  {selectedElement.propertySets.length ? selectedElement.propertySets.map((set, index) => (
                    <div key={index} className="mb-2 rounded-lg border border-white/10 bg-white/[0.03] p-2">
                      <div className="mb-1 font-semibold text-slate-300">{set.name}</div>
                      {set.properties.length ? set.properties.map((property, propertyIndex) => (
                        <div key={propertyIndex} className="flex justify-between gap-2 border-t border-white/5 py-1">
                          <span className="min-w-0 text-slate-500">{property.name}</span>
                          <span className="break-words text-right text-slate-200">{String(property.value)}{property.unit ? " " + property.unit : ""}</span>
                        </div>
                      )) : <div className="text-slate-500">Нет доступных значений</div>}
                    </div>
                  )) : <div className="text-slate-500">Наборы свойств не извлечены</div>}
                </div>
                <div><div className="mb-1 text-slate-500">Количественные показатели ({selectedElement.quantities.length})</div>
                  {selectedElement.quantities.length ? selectedElement.quantities.map((quantity, index) => (
                    <div key={index} className="flex justify-between gap-2 border-t border-white/5 py-1">
                      <span className="min-w-0 text-slate-500">{quantity.name}</span>
                      <span className="text-right text-slate-200">{quantity.value.toLocaleString("ru-RU")} {quantity.unit || quantity.quantityType}</span>
                    </div>
                  )) : <div className="text-slate-500">Количества не извлечены</div>}
                </div>
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};

export default Viewer3D;
