import { useState } from "react";
import type { AiSettings } from "../ai/settings";
import { updateProvider } from "../ai/settings";
import type { AiProvider } from "../ai/types";
import { canUseProvider, chat } from "../ai/client";
import { Check, Field, Help } from "./ui";

export function AiSettingsPanel({
  ai,
  setAi,
}: {
  ai: AiSettings;
  setAi: (next: AiSettings) => void;
}) {
  const [testing, setTesting] = useState<string | null>(null);
  const [result, setResult] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const test = async (p: AiProvider) => {
    setTesting(p.id);
    setResult(r => {
      const next = { ...r };
      delete next[p.id];
      return next;
    });
    try {
      const out = await chat(p, [{ role: "user", content: "回复一个字：好" }], {
        maxTokens: 16,
        temperature: 0,
      });
      setResult(r => ({ ...r, [p.id]: { ok: true, msg: `连接正常，模型回了：${out.trim().slice(0, 20)}` } }));
    } catch (e) {
      setResult(r => ({ ...r, [p.id]: { ok: false, msg: (e as Error).message } }));
    } finally {
      setTesting(null);
    }
  };

  return (
    <div className="panel">
      <div className="panel-head">
        <div>
          <div className="panel-title">
            AI 设置
            <Help title="关于 AI 设置">
              诊断页的「AI 深度体检」和「AI 改写」要调模型，这里填接口。
              <br />
              API Key 只存在你当前浏览器里（localStorage），不会上传到别处，也不会跟着导出文件走。
              <br />
              <br />
              用的是哪家都行：OpenAI 兼容接口（含各类中转 / DeepSeek / 硅基流动等）、Claude、Gemini。
            </Help>
          </div>
          <p className="panel-desc">填一个就够用了。填完可以点「测试连接」确认。</p>
        </div>
      </div>

      {ai.providers.map(p => {
        const active = ai.activeId === p.id || (ai.activeId === null && p.enabled && canUseProvider(p));
        return (
          <div key={p.id} className={`card ${active ? "card-on" : ""}`}>
            <div className="card-head">
              <span className="card-title">{p.name}</span>
              {active && <span className="tag green">正在使用</span>}
              <span className="spacer" />
              <Check
                checked={ai.activeId === p.id}
                onChange={v => setAi({ ...ai, activeId: v ? p.id : null })}
              >
                用这个
              </Check>
            </div>

            <div className="grid-2">
              <Field label="接口地址 (baseUrl)">
                <input
                  value={p.baseUrl}
                  onChange={e => setAi(updateProvider(ai, p.id, { baseUrl: e.target.value }))}
                  placeholder="https://api.openai.com/v1"
                />
              </Field>
              <Field label="模型名">
                <input
                  value={p.model}
                  onChange={e => setAi(updateProvider(ai, p.id, { model: e.target.value }))}
                  placeholder="gpt-4o-mini"
                />
              </Field>
            </div>

            <div className="grid-2">
              <Field label="API Key" hint="只存在本机浏览器">
                <input
                  type="password"
                  value={p.apiKey}
                  onChange={e => setAi(updateProvider(ai, p.id, { apiKey: e.target.value }))}
                  placeholder="sk-..."
                />
              </Field>
              <div className="grid-2">
                <Field label="温度" hint="0~2">
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    max={2}
                    value={p.temperature}
                    onChange={e =>
                      setAi(updateProvider(ai, p.id, { temperature: Number(e.target.value) || 0 }))
                    }
                  />
                </Field>
                <Field label="输出上限" hint="留空自动">
                  <input
                    type="number"
                    value={p.maxTokens ?? ""}
                    onChange={e =>
                      setAi(
                        updateProvider(ai, p.id, {
                          maxTokens: e.target.value ? Number(e.target.value) : undefined,
                        }),
                      )
                    }
                  />
                </Field>
              </div>
            </div>

            <Field label="代理前缀" hint="只有跨域被拦时才需要，留空即可">
              <input
                value={p.proxyUrl ?? ""}
                onChange={e => setAi(updateProvider(ai, p.id, { proxyUrl: e.target.value }))}
                placeholder="https://某个支持 CORS 的代理/?url="
              />
            </Field>

            <div className="card-foot">
              <button className="btn sm" onClick={() => void test(p)} disabled={testing === p.id}>
                {testing === p.id ? "测试中…" : "测试连接"}
              </button>
              {result[p.id] && (
                <span className={`note ${result[p.id].ok ? "green" : "red"}`} style={{ flex: 1 }}>
                  {result[p.id].msg}
                </span>
              )}
            </div>
          </div>
        );
      })}

      <p className="note">
        提示：浏览器直接调用第三方接口可能被对方拒绝（CORS）。遇到这种错误就换个支持浏览器直连的中转站。
      </p>
    </div>
  );
}
