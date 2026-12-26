import { useState } from "react";
import type { Dispatch } from "react";
import type { WorkspaceState } from "../types/model";
import type { WorkspaceAction } from "../state/reducer";
import { clearVersions, formatTime, listVersions, removeVersion } from "../io/versions";
import type { CardVersion } from "../io/versions";
import { toast } from "../ui/toast";
import { Help, Icon } from "./ui";

interface Props {
  workspace: WorkspaceState;
  dispatch: Dispatch<WorkspaceAction>;
}

export function VersionsPanel({ dispatch }: Props) {
  const [versions, setVersions] = useState<CardVersion[]>(listVersions);
  const [filter, setFilter] = useState("");

  const refresh = () => setVersions(listVersions());

  const restore = (v: CardVersion) => {
    if (!confirm(`回到「${v.name}」这个版本？当前未保存的改动会被覆盖。`)) return;
    dispatch({ type: "REPLACE", workspace: v.workspace });
    toast(`已回到：${v.name}`, "ok");
  };

  const del = (v: CardVersion) => {
    if (!confirm(`删除版本「${v.name}」？删了就不能恢复了。`)) return;
    removeVersion(v.id);
    refresh();
    toast("已删除这个版本", "info");
  };

  const wipe = () => {
    if (!confirm("清空全部版本记录？")) return;
    clearVersions();
    refresh();
    toast("已清空", "info");
  };

  const names = Array.from(new Set(versions.map(v => v.cardName)));
  const shown = filter ? versions.filter(v => v.cardName === filter) : versions;

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            版本历史
            <Help title="怎么工作的">
              每次点「导出」，都会先让你给这次导出起个名字，然后把**整张卡存一份快照**在这个浏览器里。
              <br />
              <br />
              以后想回到某个版本：点「回到这个版本」就会把工作区整套替换回去（当前未保存的改动会被覆盖，先导出一次留底再回溯更稳）。
              <br />
              <br />
              快照只存在你自己的浏览器里（localStorage），最多 30 份，清浏览器数据会一起没。要长期保存就用「导出工程文件」。
            </Help>
          </div>
          <p className="panel-desc">每次导出自动存一份；可以载入回溯，也可以删掉。</p>
        </div>

        <div className="panel-actions">
          {versions.length > 0 && (
            <button className="btn sm ghost" onClick={wipe}>
              清空全部
            </button>
          )}
        </div>
      </div>

      {versions.length === 0 && (
        <p className="empty-inline">
          还没有版本记录。导出一张卡（侧栏底部的「导出…」按钮）就会自动存一份，并把这次导出名字记下来。
        </p>
      )}

      {names.length > 1 && (
        <div className="tpl-row">
          <button className={`btn sm ${filter === "" ? "primary" : ""}`} onClick={() => setFilter("")}>
            全部（{versions.length}）
          </button>
          {names.map(n => (
            <button
              key={n}
              className={`btn sm ${filter === n ? "primary" : ""}`}
              onClick={() => setFilter(n)}
            >
              {n}（{versions.filter(v => v.cardName === n).length}）
            </button>
          ))}
        </div>
      )}

      <div className="diag-list">
        {shown.map(v => (
          <div key={v.id} className="ver-item">
            <div className="ver-main">
              <span className="ver-name">{v.name}</span>
              <span className="ver-meta">
                {v.cardName} · {formatTime(v.savedAt)}
              </span>
            </div>
            <div className="ver-actions">
              <button className="btn sm primary" onClick={() => restore(v)}>
                回到这个版本
              </button>
              <button className="icon-btn danger" title="删除" onClick={() => del(v)}>
                <Icon name="trash" size={15} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
