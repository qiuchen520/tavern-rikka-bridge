# tavern-rikka-bridge 本地 MCP server

一个零依赖的 Node 脚本，把「打开卡片 / 读写字段 / 管世界书 / 体检 / 校验 / 导出 / 版本」全暴露成 MCP 工具。
外面任何支持 MCP 的客户端（Claude Desktop、Cherry Studio、Cline、Roo…）都能接上来直接操作你的卡。

需要 Node ≥ 18（不用装任何依赖）。

---

## 1. 拿到文件

从仓库里下这一个文件就行：

```
mcp/trb-mcp.mjs
```

放到任意位置，比如 `D:\tools\trb-mcp.mjs` 或者 `~/trb-mcp.mjs`。

---

## 2. 在客户端里配上

### Claude Desktop

设置 → 开发者 → 编辑配置（`claude_desktop_config.json`）：

```json
{
  "mcpServers": {
    "tavern-rikka-bridge": {
      "command": "node",
      "args": ["D:/tools/trb-mcp.mjs"]
    }
  }
}
```

Windows 路径用正斜杠 `/` 或者双反斜杠 `\\`。

### Cherry Studio / Cline / 其它

选「MCP 服务器」→「添加」→ 类型 stdio：

- 命令：`node`
- 参数：`D:/tools/trb-mcp.mjs`（一个参数，完整路径）

重启客户端，工具列表里能看到 16 个以卡片为核心的工具就通了。

---

## 3. 工具清单

| 工具 | 干什么 |
|---|---|
| `list_cards` | 列一个目录下的 `.card.json` / `.rikka.json` / `.trb-project.json` |
| `open_card` | 打开一张卡，后面所有工具都作用在它上面 |
| `card_summary` | 当前卡概览（名字、块数、世界书条目、常驻数…） |
| `read_field` | 读字段：`first_mes` / `block:description` / `block:personality` / `entry:条目名` … |
| `write_field` | 整段替换一个字段 |
| `patch_field` | 在字段里做一次「找到这段 → 换成这段」（**) |
| `list_blocks` | 列出所有设定块 |
| `list_entries` | 列出世界书条目（关键词 / 常驻 / 字数 / 前 60 字预览） |
| `set_entry` | 改条目的任意字段（名字 / keys / content / 常驻 / 优先级 / 位置） |
| `add_entry` | 新增条目 |
| `delete_entry` | 删除条目 |
| `diagnose` | 本地体检：空字段、空条目、没关键词、优先级、重复关键词、常驻过多 |
| `validate` | 导出校验：有没有截断、关键词有没有写进去、有没有串进元信息 |
| `export` | 导出成文件（默认两种格式都出；校验不过就不写） |
| `save_version` | 存一个版本快照（存到卡片旁边的 `.trb-versions/`） |
| `list_versions` / `restore_version` | 列出 / 回到某个快照 |

---

## 4. 典型对话

> 打开 D:/cards/阿灼.trb-project.json

> 帮我看一下这条卡有多少常驻条目

> 把「七国与神之心规则」那条的关键词换成更具体的

> 把 personality 里那段世界观搬到 description 去

> 体检一下，然后导出两种格式到 D:/cards/out

改完记得自己再 `export` 一次——只有 export 会真正写 `.card.json` 和 `.rikka.json`。
`write_field` / `patch_field` 这些改动先落在内存里，要持久化就调一次 `export` 或者 `save_version`。

---

## 5. 说明

- 工具里的逻辑和网页版是同一套（同样的导出结构、同样的校验规则），不会出现「网页上过、这里不过」。
- `export` 的校验和网页版一致：**只要有任意一条没过，就不写文件**，把错误列给你。
- 版本快照存在卡片旁边的 `.trb-versions/` 文件夹，文件名是 `<时间>__<你起的名字>.json`。
- 本脚本不联网，只读写你让它读写的文件。
