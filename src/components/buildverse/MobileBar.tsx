import { tiles } from "./LeftLauncher";

interface MobileBarProps {
  activeId: string;
  onSelect: (id: string) => void;
}

const MobileBar = ({ activeId, onSelect }: MobileBarProps) => {
  return (
    <nav className="fixed bottom-0 left-0 right-0 z-40 glass-card lg:hidden overflow-x-auto border-t border-white/10">
      <div className="flex gap-1 p-2 min-w-max">
        {tiles.map((tile) => {
          const isActive = activeId === tile.id;
          return (
            <button
              key={tile.id}
              type="button"
              onClick={() => onSelect(tile.id)}
              className={`flex flex-col items-center gap-0.5 px-3 py-2 rounded-lg text-xs whitespace-nowrap transition-all duration-300
                ${isActive
                  ? "text-primary bg-primary/15 border border-primary/30 glass-glow"
                  : "text-muted-foreground border border-transparent hover:bg-white/5 hover:text-foreground"
                }`}
            >
              <tile.icon className="w-4 h-4" />
              <span className="text-[10px] label-caps normal-case tracking-normal">{tile.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileBar;
