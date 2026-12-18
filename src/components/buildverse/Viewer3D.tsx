import { Suspense, useEffect, useMemo, useState } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Grid, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import { Box, Layers3, MousePointer2 } from "lucide-react";
import type { BimElement } from "@/domain/bim/BimModel";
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

interface RenderPiece {
  globalId: string;
  geometry: THREE.BufferGeometry;
  color: THREE.Color;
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
          side={THREE.DoubleSide}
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

  const pieces = useMemo<RenderPiece[]>(() => {
    const result: RenderPiece[] = [];
    for (const asset of geometryAssets) {
      const geometries = createIfcAssetGeometries(asset);
      geometries.forEach((geometry, index) => {
        const metadata = geometry.userData.ifc as IfcGeometryRenderMetadata | undefined;
        const sourceColor = metadata?.color;
        const color = sourceColor
          ? new THREE.Color(sourceColor.r, sourceColor.g, sourceColor.b)
          : new THREE.Color("#a8b7c5");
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

  const elementTypes = useMemo(
    () => [...new Set(elements.map((element) => element.ifcType))].sort(),
    [elements],
  );

  const visiblePieces = useMemo(
    () => pieces.filter((piece) => visibleTypes[piece.globalId] !== false),
    [pieces, visibleTypes],
  );

  const selectedElement = elements.find((element) => element.globalId === selectedGlobalId) ?? null;
  const geometryElementIds = new Set(geometryAssets.map((asset) => asset.globalId));

  const toggleType = (type: string) => {
    const ids = elements.filter((element) => element.ifcType === type).map((element) => element.globalId);
    const shouldShow = ids.some((id) => visibleTypes[id] === false);
    setVisibleTypes((current) => {
      const next = { ...current };
      ids.forEach((id) => { next[id] = shouldShow; });
      return next;
    });
  };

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
            <div className="text-xs font-semibold text-slate-100">Структура модели</div>
            <div className="mt-1 text-[10px] text-slate-500">IFC · GlobalId</div>
          </div>
          <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
            {elementTypes.length === 0 ? (
              <p className="px-2 py-3 text-xs leading-5 text-slate-500">Дерево элементов появится после импорта IFC-модели.</p>
            ) : elementTypes.map((type) => {
              const count = elements.filter((element) => element.ifcType === type).length;
              const hidden = elements.filter((element) => element.ifcType === type)
                .every((element) => visibleTypes[element.globalId] === false);
              return (
                <div key={type} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => toggleType(type)}
                    className={`min-w-0 flex-1 rounded-lg px-2 py-2 text-left text-[11px] transition hover:bg-white/5 ${hidden ? "text-slate-500" : "text-slate-200"}`}
                  >
                    <span className="block truncate">{type}</span>
                    <span className="text-[9px] text-slate-500">{count} элементов</span>
                  </button>
                </div>
              );
            })}
          </div>
          {selectedElement && (
            <div className="border-t border-white/10 p-3">
              <div className="mb-2 text-[11px] font-semibold text-teal-300">Свойства элемента</div>
              <div className="space-y-2 text-[10px]">
                <div>
                  <div className="text-slate-500">Наименование</div>
                  <div className="break-words text-slate-200">{selectedElement.name || "Без названия"}</div>
                </div>
                <div>
                  <div className="text-slate-500">Тип IFC</div>
                  <div className="text-slate-200">{selectedElement.ifcType}</div>
                </div>
                <div>
                  <div className="text-slate-500">GlobalId</div>
                  <div className="break-all font-mono text-slate-300">{selectedElement.globalId}</div>
                </div>
                <div>
                  <div className="text-slate-500">Геометрия</div>
                  <div className="text-slate-200">{geometryElementIds.has(selectedElement.globalId) ? "Загружена" : "Не предоставлена"}</div>
                </div>
                {selectedElement.materialNames.length > 0 && (
                  <div>
                    <div className="text-slate-500">Материалы IFC</div>
                    <div className="text-slate-200">{selectedElement.materialNames.join(", ")}</div>
                  </div>
                )}
              </div>
            </div>
          )}
        </aside>
      )}
    </div>
  );
};

export default Viewer3D;
