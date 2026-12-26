import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import type { ChangeEvent } from "react";
import JSZip from "jszip";
import "./App.css";
import {
  extractCharacterJsonFromPng,
  fileToArrayBuffer,
  fileToDataUrl,
  fileToText,
} from "./parsers/png";
import { mergeLorebookJson, parseCharacterJson } from "./parsers/normalize";
import {
  buildAllCharacterCardVariants,
  buildCharacterCardJson,
  buildLorebookExport,
  buildRikkaJson,
  downloadJson,
  validateCardExport,
  validateRikkaExport,
} from "./exporters/rikkahub";
import { emptyWorkspace, type WorkspaceState } from "./types/model";
import { workspaceReducer } from "./state/reducer";
import { IdentityPanel } from "./components/IdentityPanel";
import { GreetingPanel } from "./components/GreetingPanel";
import { SystemPromptPanel } from "./components/SystemPromptPanel";
import { PresetMessagesPanel } from "./components/PresetMessagesPanel";
import { RegexPanel } from "./components/RegexPanel";
import { LorebookPanel } from "./components/LorebookPanel";
import { ToolboxPanel } from "./components/ToolboxPanel";
import { DiagnosticsPanel } from "./components/DiagnosticsPanel";
import { StatsPanel } from "./components/StatsPanel";
import { AiChatPanel } from "./components/AiChatPanel";
import { ChecklistPanel } from "./components/ChecklistPanel";
import { Toaster } from "./components/Toaster";
import { toast } from "./ui/toast";
import { clearRecent, listRecent, pushRecent, removeRecent, timeAgo } from "./io/recent";
import type { RecentCard } from "./io/recent";
import { defaultVersionName, saveVersion } from "./io/versions";
import { VersionsPanel } from "./components/VersionsPanel";
import { AiOrb } from "./components/AiOrb";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { AiSettingsPanel } from "./components/AiSettingsPanel";
import { loadSettings, saveSettings } from "./ai/settings";
import { buildProject, isProjectText, readProject } from "./io/project";
import type { AiSettings } from "./ai/settings";
import { Icon, type IconName } from "./components/ui";

type TabId =
  | "identity"
  | "greeting"
  | "system"
  | "lorebook"
  | "diagnose"
  | "stats"
  | "chat"
  | "checklist"
  | "versions"
  | "preset"
  | "regex"
  | "toolbox"
  | "ai";

type Theme = "light" | "dark";

const NAV: { id: TabId; label: string; icon: IconName; group: "edit" | "adv" }[] = [
  { id: "identity", label: "角色信息", icon: "user", group: "edit" },
  { id: "greeting", label: "开场白", icon: "chat", group: "edit" },
  { id: "system", label: "角色设定", icon: "doc", group: "edit" },
  { id: "lorebook", label: "世界书", icon: "book", group: "edit" },
  { id: "diagnose", label: "诊断优化", icon: "pulse", group: "edit" },
  { id: "stats", label: "统计", icon: "chart", group: "edit" },
  { id: "chat", label: "AI 助手", icon: "assistant", group: "edit" },
  { id: "preset", label: "预设消息", icon: "layers", group: "adv" },
  { id: "regex", label: "替换规则", icon: "code", group: "adv" },
  { id: "toolbox", label: "批量工具", icon: "wrench", group: "adv" },
  { id: "checklist", label: "清单执行", icon: "check", group: "adv" },
  { id: "versions", label: "版本历史", icon: "layers", group: "adv" },
  { id: "ai", label: "AI 设置", icon: "plug", group: "adv" },
];

export default function App() {
  const [workspace, dispatch] = useReducer(workspaceReducer, undefined, emptyWorkspace);
  const [tab, setTab] = useState<TabId>("identity");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [theme, setTheme] = useState<Theme>(readTheme);
  const [ai, setAi] = useState<AiSettings>(loadSettings);
  const [recents, setRecents] = useState<RecentCard[]>(listRecent);
  const [exportAsk, setExportAsk] = useState<{ targets: ("card" | "rikka")[] } | null>(null);
  const [verName, setVerName] = useState("");
  const dragDepth = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const empty = isEmptyWs(workspace);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem("trb.theme", theme);
    } catch {
      /* 隐私模式下 localStorage 可能不可用 */
    }
  }, [theme]);

  useEffect(() => {
    saveSettings(ai);
  }, [ai]);

  const replaceWorkspace = useCallback((ws: WorkspaceState, warns: string[]) => {
    dispatch({ type: "REPLACE", workspace: ws });
    setWarnings(warns);
    setError(null);
  }, []);

  const importFiles = useCallback(
    async (files: File[]) => {
      let ws = workspace;
      let nextTab: TabId = tab;
      let pendingAi: AiSettings | null = null;
      const warns: string[] = [];
      try {
        setError(null);
        for (const file of files) {
          const lower = file.name.toLowerCase();
          if (lower.endsWith(".png")) {
            const buf = await fileToArrayBuffer(file);
            const jsonText = extractCharacterJsonFromPng(buf);
            const dataUrl = await fileToDataUrl(file);
            const parsed = parseCharacterJson(jsonText);
            parsed.workspace.avatarDataUrl = dataUrl;
            ws = parsed.workspace;
            warns.push(...parsed.warnings);
            nextTab = "identity";
          } else {
            const text = await fileToText(file);
            if (isProjectText(text)) {
              const proj = readProject(text);
              if (proj) {
                ws = proj.workspace;
                if (proj.ai) pendingAi = proj.ai;
                nextTab = "identity";
                warns.push(
                  proj.savedAt
                    ? `已载入工程文件（保存于 ${proj.savedAt.slice(0, 10)}）`
                    : "已载入工程文件",
                );
              }
            } else if (looksLikeLorebook(text) && !isEmptyWs(ws)) {
              ws = mergeLorebookJson(text, ws).workspace;
              nextTab = "lorebook";
            } else {
              const parsed = parseCharacterJson(text);
              ws = parsed.workspace;
              warns.push(...parsed.warnings);
              nextTab = ws.sourceSpec === "lorebook" ? "lorebook" : "identity";
            }
          }
        }
        replaceWorkspace(ws, warns);
        pushRecent(ws);
        setRecents(listRecent());
        if (pendingAi) setAi(pendingAi);
        setTab(nextTab);
      } catch (e) {
        setError((e as Error).message);
      }
    },
    [workspace, tab, replaceWorkspace],
  );

  // 全窗口拖拽导入
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && e.dataTransfer.types.includes("Files");

    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault();
    };
    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      dragDepth.current -= 1;
      if (dragDepth.current <= 0) {
        dragDepth.current = 0;
        setDragging(false);
      }
    };
    const onDrop = (e: DragEvent) => {
      if (!e.dataTransfer || !e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      dragDepth.current = 0;
      setDragging(false);
      const files = Array.from(e.dataTransfer.files);
      if (files.length > 0) void importFiles(files);
    };

    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [importFiles]);

  const onPick = (e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = "";
    if (list.length > 0) void importFiles(list);
  };

  const openPicker = () => fileInputRef.current?.click();

  const safeFilename = (s: string) =>
    (s || "lorebook").replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, "_").slice(0, 60);

  // 多个 JSON 打成一个 zip 下载；只有一个文件时直接下 JSON。
  const downloadBundle = async (
    bundleName: string,
    files: { name: string; content: unknown }[],
  ) => {
    if (files.length === 1) {
      downloadJson(files[0].name, files[0].content);
      return;
    }
    const zip = new JSZip();
    for (const f of files) {
      zip.file(f.name, JSON.stringify(f.content, null, 2));
    }
    const blob = await zip.generateAsync({ type: "blob" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${bundleName}.zip`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const collectLorebookFiles = (prefix: string) =>
    workspace.lorebooks.map(lb => ({
      name: `${prefix}__${safeFilename(lb.name)}.lorebook.json`,
      content: buildLorebookExport(lb),
    }));

  /**
   * 导出（同一份源数据，两种格式）。
   * 导出前读回校验，任何一项不过就不写文件。
   */
  const askExport = (targets: ("card" | "rikka")[]) => {
    setExportAsk({ targets });
    setVerName(defaultVersionName());
  };

  const confirmExport = () => {
    if (!exportAsk) return;
    const v = saveVersion(workspace, verName);
    toast(`已存一份版本：${v.name}`, "ok");
    const targets = exportAsk.targets;
    setExportAsk(null);
    void runExport(targets);
  };

  const runExport = async (targets: ("card" | "rikka")[]) => {
    const baseName = safeFilename(workspace.characterName || "character");
    const files: { name: string; content: unknown }[] = [];
    const errors: string[] = [];

    if (targets.includes("card")) {
      const card = buildCharacterCardJson(workspace);
      const chk = validateCardExport(card, workspace);
      if (!chk.ok) errors.push(...chk.errors.map(e => `[.card.json] ${e}`));
      files.push({ name: `${baseName}.card.json`, content: card });
      files.push(...collectLorebookFiles(baseName));
    }

    if (targets.includes("rikka")) {
      const rikka = buildRikkaJson(workspace);
      const chk = validateRikkaExport(rikka, workspace);
      if (!chk.ok) errors.push(...chk.errors.map(e => `[.rikka.json] ${e}`));
      files.push({ name: `${baseName}.rikka.json`, content: rikka });
    }

    if (errors.length > 0) {
      const head = errors.slice(0, 4).join("；");
      setError(
        `导出校验没过，已中止（没写文件）：${head}${errors.length > 4 ? ` …… 共 ${errors.length} 条` : ""}`,
      );
      toast("导出校验没通过，已中止", "err");
      return;
    }

    await downloadBundle(baseName, files);
    toast(`已导出：${files.map(f => f.name).join("、")}`.slice(0, 80), "ok");
  };

  const exportAllVariants = async () => {
    const variants = buildAllCharacterCardVariants(workspace);
    const baseName = safeFilename(workspace.characterName || "character");
    const files = [
      ...variants.map(v => ({ name: v.filename, content: v.card })),
      ...collectLorebookFiles(baseName),
    ];
    await downloadBundle(`${baseName}-variants`, files);
  };

  const exportProject = () => {
    const baseName = safeFilename(workspace.characterName || "project");
    downloadJson(`${baseName}.trb-project.json`, buildProject(workspace, ai));
  };

  const exportLorebook = (idx: number) => {
    const lb = workspace.lorebooks[idx];
    if (!lb) return;
    downloadJson(`${lb.name || "lorebook"}.lorebook.json`, buildLorebookExport(lb));
  };

  const openRecent = (r: RecentCard) => {
    replaceWorkspace(r.workspace, []);
    setTab("identity");
    toast(`已载入：${r.name}`, "ok");
  };

  const resetAll = () => {
    if (!confirm("清空当前所有内容？")) return;
    replaceWorkspace(emptyWorkspace(), []);
    setTab("identity");
  };

  const altCount = workspace.characterAlternateGreetings.length;

  const badge = (id: TabId): number => {
    switch (id) {
      case "greeting":
        return (workspace.characterFirstMes.trim() ? 1 : 0) + altCount;
      case "system":
        return workspace.systemPromptBlocks.length;
      case "lorebook":
        return workspace.lorebooks.reduce((n, l) => n + l.entries.length, 0);
      case "preset":
        return workspace.presetMessages.length;
      case "regex":
        return workspace.regexEntries.length;
      default:
        return 0;
    }
  };

  const renderPanel = () => {
    switch (tab) {
      case "identity":
        return <IdentityPanel workspace={workspace} dispatch={dispatch} />;
      case "greeting":
        return <GreetingPanel workspace={workspace} dispatch={dispatch} ai={ai} />;
      case "system":
        return <SystemPromptPanel workspace={workspace} dispatch={dispatch} ai={ai} />;
      case "lorebook":
        return (
          <LorebookPanel
            workspace={workspace}
            dispatch={dispatch}
            onExport={exportLorebook}
            ai={ai}
          />
        );
      case "diagnose":
        return (
          <DiagnosticsPanel
            workspace={workspace}
            dispatch={dispatch}
            ai={ai}
            onOpenAiSettings={() => setTab("ai")}
          />
        );
      case "stats":
        return <StatsPanel workspace={workspace} dispatch={dispatch} />;
      case "checklist":
        return (
          <ChecklistPanel
            workspace={workspace}
            dispatch={dispatch}
            ai={ai}
            onOpenAiSettings={() => setTab("ai")}
          />
        );
      case "chat":
        return (
          <AiChatPanel
            workspace={workspace}
            dispatch={dispatch}
            ai={ai}
            onOpenAiSettings={() => setTab("ai")}
          />
        );
      case "versions":
        return <VersionsPanel workspace={workspace} dispatch={dispatch} />;
      case "ai":
        return <AiSettingsPanel ai={ai} setAi={setAi} />;
      case "preset":
        return <PresetMessagesPanel workspace={workspace} dispatch={dispatch} />;
      case "regex":
        return <RegexPanel workspace={workspace} dispatch={dispatch} />;
      case "toolbox":
        return <ToolboxPanel workspace={workspace} dispatch={dispatch} />;
    }
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">桥</span>
          <span className="brand-text">
            <strong>Tavern → rikkahub</strong>
            <em>角色卡桥接工具</em>
          </span>
        </div>

        <div className="topbar-right">
          <button
            className="icon-btn"
            title={theme === "dark" ? "切换到浅色" : "切换到深色"}
            onClick={() => setTheme(t => (t === "dark" ? "light" : "dark"))}
          >
            <Icon name={theme === "dark" ? "sun" : "moon"} size={17} />
          </button>
          {!empty && (
            <button className="btn sm ghost" onClick={resetAll}>
              <Icon name="trash" size={14} />
              清空
            </button>
          )}
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".png,.json,application/json,image/png"
        hidden
        onChange={onPick}
      />

      {error && (
        <div className="banner error">
          <span>导入失败：{error}</span>
          <button className="icon-btn" onClick={() => setError(null)} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {warnings.length > 0 && (
        <div className="banner info">
          <span>{warnings.join("；")}</span>
          <button className="icon-btn" onClick={() => setWarnings([])} title="关闭">
            <Icon name="x" size={14} />
          </button>
        </div>
      )}

      {empty ? (
        <Welcome
          onPickClick={openPicker}
          recents={recents}
          onOpenRecent={openRecent}
          onRemoveRecent={id => {
            removeRecent(id);
            setRecents(listRecent());
          }}
          onClearRecent={() => {
            clearRecent();
            setRecents([]);
          }}
        />
      ) : (
        <div className="shell">
          <aside className="rail">
            <div className="rail-head">
              {workspace.avatarDataUrl ? (
                <img className="rail-avatar" src={workspace.avatarDataUrl} alt="" />
              ) : (
                <div className="rail-avatar blank">{initials(workspace.characterName)}</div>
              )}
              <div className="rail-id">
                <span className="rail-name">{workspace.characterName || "未命名角色"}</span>
                <span className="rail-sub">{sourceLabel(workspace.sourceSpec)}</span>
              </div>
            </div>

            <nav className="rail-nav">
              {(["edit", "adv"] as const).map(group => (
                <div key={group} className="rail-group">
                  <span className="rail-group-label">{group === "edit" ? "编辑" : "进阶"}</span>
                  {NAV.filter(n => n.group === group).map(n => {
                    const n2 = badge(n.id);
                    return (
                      <button
                        key={n.id}
                        className={`rail-item ${tab === n.id ? "active" : ""}`}
                        onClick={() => setTab(n.id)}
                      >
                        <Icon name={n.icon} size={16} />
                        <span className="rail-item-label">{n.label}</span>
                        {n2 > 0 && <span className="rail-badge">{n2}</span>}
                      </button>
                    );
                  })}
                </div>
              ))}
            </nav>

            <div className="rail-actions">
              <button
                className="btn primary block"
                onClick={() => askExport(["card", "rikka"])}
                title="同一份数据，同时导出 .card.json 和 .rikka.json"
              >
                <Icon name="export" size={15} />
                导出（.card.json + .rikka.json）
              </button>
              <div className="export-pair">
                <button className="btn block sm" onClick={() => askExport(["card"])}>
                  只要 .card.json
                </button>
                <button className="btn block sm" onClick={() => askExport(["rikka"])}>
                  只要 .rikka.json
                </button>
              </div>
              {altCount > 0 && (
                <button className="btn block" onClick={() => void exportAllVariants()}>
                  批量导出 {altCount + 1} 个开场白版本
                </button>
              )}
              <button className="btn block" onClick={exportProject} title="存成工程文件，以后拖回来能接着改">
                导出工程文件
              </button>
              <button className="btn block ghost" onClick={openPicker}>
                <Icon name="import" size={15} />
                导入 / 追加文件
              </button>
            </div>
          </aside>

          <main className="stage">
            <ErrorBoundary key={tab}>{renderPanel()}</ErrorBoundary>
          </main>
        </div>
      )}

      {dragging && (
        <div className="drop-veil">
          <div className="drop-veil-box">松手就把它读进来</div>
        </div>
      )}

      {exportAsk && (
        <div className="modal-veil" onClick={() => setExportAsk(null)}>
          <div
            className="modal"
            style={{ width: "min(460px, 100%)" }}
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-head">
              <strong>给这次导出起个名字</strong>
              <button className="icon-btn" onClick={() => setExportAsk(null)} title="关闭">
                <Icon name="x" size={16} />
              </button>
            </div>
            <p className="note">
              这个名字会记进「版本历史」，以后想回退时找得到。名字可以随便起，比如「改了性格之后」。
            </p>
            <input
              autoFocus
              value={verName}
              onChange={e => setVerName(e.target.value)}
              onKeyDown={e => {
                if (e.key === "Enter") confirmExport();
              }}
              placeholder="版本名字"
            />
            <div className="modal-foot">
              <button className="btn ghost" onClick={() => setExportAsk(null)}>
                取消
              </button>
              <button className="btn primary" onClick={confirmExport}>
                确定并下载
              </button>
            </div>
          </div>
        </div>
      )}

      <Toaster />
      <AiOrb />
    </div>
  );
}

function Welcome({
  onPickClick,
  recents,
  onOpenRecent,
  onRemoveRecent,
  onClearRecent,
}: {
  onPickClick: () => void;
  recents: RecentCard[];
  onOpenRecent: (r: RecentCard) => void;
  onRemoveRecent: (id: string) => void;
  onClearRecent: () => void;
}) {
  return (
    <main className="welcome">
      <div className="welcome-card">
        <span className="welcome-badge">桥</span>
        <h1>把角色卡拖进来</h1>
        <p className="welcome-sub">
          支持 SillyTavern 的 PNG / JSON 角色卡、独立世界书，以及本软件导出的工程文件。
          <br />
          全部在你的浏览器里处理，不会上传到任何地方。
        </p>
        <button className="btn primary lg" onClick={onPickClick}>
          <Icon name="import" size={17} />
          选择文件
        </button>

        <div className="steps">
          <div className="step">
            <span className="step-num">1</span>
            <div>
              <strong>导入</strong>
              <p>拖进角色卡，或者点上面的按钮</p>
            </div>
          </div>
          <div className="step">
            <span className="step-num">2</span>
            <div>
              <strong>检查</strong>
              <p>看一遍名字、设定、世界书，想改就改</p>
            </div>
          </div>
          <div className="step">
            <span className="step-num">3</span>
            <div>
              <strong>导出</strong>
              <p>下载 rikkahub 能直接导入的文件</p>
            </div>
          </div>
        </div>

        {recents.length > 0 && (
          <div className="recent">
            <div className="recent-head">
              <span className="recent-title">之前导入过的卡</span>
              <span className="spacer" />
              <button className="btn sm ghost" onClick={onClearRecent}>
                清空
              </button>
            </div>
            <div className="recent-list">
              {recents.map(r => (
                <div key={r.id} className="recent-item">
                  <button className="recent-main" onClick={() => onOpenRecent(r)}>
                    {r.workspace.avatarDataUrl ? (
                      <img className="recent-avatar" src={r.workspace.avatarDataUrl} alt="" />
                    ) : (
                      <span className="recent-avatar blank">{(r.name || "?").slice(0, 1)}</span>
                    )}
                    <span className="recent-id">
                      <span className="recent-name">{r.name}</span>
                      <span className="recent-meta">
                        {sourceLabel(r.sourceSpec)} · {timeAgo(r.savedAt)}
                      </span>
                    </span>
                  </button>
                  <button
                    className="icon-btn"
                    title="从记录里删掉"
                    onClick={() => onRemoveRecent(r.id)}
                  >
                    <Icon name="x" size={13} />
                  </button>
                </div>
              ))}
            </div>
            <p className="recent-hint">记录存在你自己的浏览器里，最多 8 条。点一下就接着上次改。</p>
          </div>
        )}

      </div>
    </main>
  );
}

function isEmptyWs(ws: WorkspaceState): boolean {
  return (
    !ws.characterName.trim() &&
    !ws.characterFirstMes.trim() &&
    ws.systemPromptBlocks.length === 0 &&
    ws.lorebooks.length === 0 &&
    ws.presetMessages.length === 0 &&
    ws.regexEntries.length === 0 &&
    ws.characterAlternateGreetings.length === 0
  );
}

function looksLikeLorebook(text: string): boolean {
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return false;
    if (obj.spec === "chara_card_v2" || obj.spec === "chara_card_v3") return false;
    return "entries" in obj;
  } catch {
    return false;
  }
}

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem("trb.theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    /* ignore */
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function sourceLabel(spec: string | undefined): string {
  switch (spec) {
    case "v1":
      return "V1 角色卡";
    case "v2":
      return "V2 角色卡";
    case "v3":
      return "V3 角色卡";
    case "lorebook":
      return "独立世界书";
    default:
      return "手动创建";
  }
}

function initials(name: string): string {
  const t = name.trim();
  if (!t) return "?";
  return t.slice(0, 1).toUpperCase();
}
