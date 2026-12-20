import { useNavigate } from "react-router-dom";

export type AppTabId = "sessions" | "resorts" | "trails" | "records";

interface Props {
  active: AppTabId;
}

const TABS: { id: AppTabId; label: string; path: string }[] = [
  { id: "sessions", label: "Sessions", path: "/" },
  { id: "resorts", label: "Resorts", path: "/resorts" },
  { id: "trails", label: "Trails", path: "/trails" },
  { id: "records", label: "Record", path: "/records" },
];

export function AppTabs({ active }: Props) {
  const navigate = useNavigate();

  return (
    <nav className="app-tabs" aria-label="Main sections">
      {TABS.map((tab) => {
        const isActive = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            className={`app-tab${isActive ? " active" : ""}`}
            aria-current={isActive ? "page" : undefined}
            onClick={() => {
              if (!isActive) navigate(tab.path);
            }}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}
