# dsh-model-router

给 DSH 发往 model-router 网关的请求注入会话标识，并在输入框工具行显示**当前会话最近一次被路由到的实例与上游模型**。徽章还可以把当前会话**锁定到指定实例**。同时提供一个插件配置页，网关地址与凭据不必再手改 `cordis.patch.yml`。

徽章长这样（中性示例）：

```
router-a/release → model-a
```

位置：输入框工具行右侧、模型选择器左侧；`order` 控制它在该行里的排序。

## 它做了什么

```
DSH agent loop
  └─ GenerateOptions.sessionId = "session-…"
      └─ llm-pi-ai 构造请求头
          └─ waterfall: llm-pi-ai/request-headers   ← 本插件监听
              └─ x-deepseek-harness-session-id: session-…
              └─ x-model-router-pin: <实例名>        ← 仅当前会话已锁定时
                  └─ model-router（按会话粘性选实例）
                      └─ /api/ws 事件：snapshot / start / retry（带 8 位 session 短哈希）
                          └─ Host：sessionHash → { instName, upstreamModel, updatedAt }
                              └─ HTTP /dsh-model-router/route
                                  └─ Client：conversation.input.right 渲染徽章
```

两个边界值得知道：

- **注入只发生在 Host。** 只对 `request.baseURL` 与配置的 `baseUrl` 同源（且路径前缀匹配）的请求注入；其他 provider 不会拿到这个头。`request.sessionId` 为空或不是字符串时跳过。插件永远调用 `next()`，自身异常不会否决整条请求头链。
- **网关只回短哈希。** `start`、`retry` 与 `snapshot.requests[]` 的 `session` 字段是 `sha256(原始 sessionId)[0..4]` 的 8 位小写十六进制。客户端在浏览器里用同一算法算哈希再查询，原始 sessionId 不为这次查询离开浏览器；凭据更不会下发。没有 `session` 字段的帧一律忽略。

## 从 GitHub 安装

在 DSH 的插件页里添加仓库地址：

```
https://github.com/wuzhengmao/dsh-model-router
```

或者手工写进 profile（等价做法）：

```jsonc
{
  "dependencies": {
    "dsh-model-router": "github:wuzhengmao/dsh-model-router"
  },
  "dsh": {
    "profile": {
      "bundles": ["…", "dsh-model-router"]
    }
  }
}
```

安装后本包的 `cordis.patch.yml` 会插入一行 `id: dsh-model-router` 的 cordis 条目，配置页与徽章都由这一行驱动。

要求：

- DSH 版本支持 `configForms`、volatile Config 与 `plugins.bundle.config` 槽位（0.2.2-rc 系列及以后）。
- Node.js 22+（Host 端使用全局 `WebSocket`）。
- `@deepseek-ai/schemastery` 是 peer 依赖，DSH 已自带；它不可用时徽章仍工作，只是配置页缺席。

## 配置

### 插件页配置

DSH → 设置 → 插件 → `dsh-model-router` → 配置。字段直接写进宿主的配置层，保存即生效：

- 请求头注入**下一次请求**就按新值匹配；
- 地址、凭据、重连间隔变化时，Host 会自动重启事件连接；
- `enabled` 关闭后，已挂载的徽章会在下一次轮询时隐藏；
- `order` 是槽位排序值，保存后刷新页面生效；
- 密码是 `role("secret")` 字段：页面只显示「已设置 / 未设置」，**永远不回显明文**；清空后回退到环境变量。

### 字段

| 字段 | 默认值 | 必填 | 说明 |
|---|---|---|---|
| `enabled` | `true` | 否 | `false` 时既不注入、也不连 WS，客户端不注册徽章 |
| `baseUrl` | `http://127.0.0.1:18080` | 否 | 网关地址。按 scheme + host + port 匹配；带路径（如 `/anthropic`）时只匹配该路径及其子路径。WS 始终连该 origin 的 `/api/ws` |
| `username` | `""` | 否 | 管理面 Basic 用户名；为空时回退 `DSH_ROUTER_ROUTE_USERNAME` |
| `password` | `""` | 否 | 管理面 Basic 密码（secret）；为空时回退 `DSH_ROUTER_ROUTE_PASSWORD` |
| `order` | `25` | 否 | `conversation.input.right` 槽位里的排序值 |
| `reconnectMinMs` | `1000` | 否 | WS 重连起始间隔 |
| `reconnectMaxMs` | `30000` | 否 | WS 重连上限（指数退避封顶） |

### 等价的 patch 写法

本包自带的 `cordis.patch.yml` 只放非敏感默认值，凭据请在配置页填写：

```yaml
- insert:
    - id: dsh-model-router
      name: dsh-model-router
      config:
        enabled: true
        baseUrl: http://127.0.0.1:18080
        order: 25
```

profile 自己的 `cordis.patch.yml` 也可以按 `id` 覆盖（profile 层在本 bundle 层之后应用）。

## 会话级路由锁定

点击输入框工具行里的路由徽章会打开一个下拉菜单：

- **自动**：不发送锁定头，网关按自己的策略为每条请求挑实例（默认行为）。
- **实例名**：把**当前会话**钉在网关配置里的某个实例上。选定后，该会话的每个网关请求都会带上 `x-model-router-pin: <实例名>`。

几个行为约定：

- 锁定**只对当前会话生效**，按会话短哈希存放；其他会话不受影响。
- 锁定只存在 Host 进程内存里：刷新页面仍然有效，DSH 重启（Host 进程退出）后清空，不写盘、不做跨进程同步。
- **锁定后不会自动切换。** 如果锁定的实例正在熔断或配额耗尽，网关会直接返回 `503 pinned instance unavailable: <实例名> (<原因>)`，不会退回到别的实例，直到你在下拉里改选「自动」或另一个可用实例。菜单底部也会一直注明这一点。
- 实例清单来自网关的管理接口 `GET /api/config`，由 Host 用配置页里的管理面账号密码代理拉取；浏览器不会拿到网关地址或凭据。网关没配置、凭据不对或网络不通时，下拉里仍然可以选回「自动」，并会显示一行错误说明，不会白屏。
- 徽章呈现：自动时保持原样（`实例 → 模型`）；已锁定且当前路由与锁定实例一致时带锁形图标；路由与锁定实例不一致时（通常说明锁定实例已不可用）整段显示警示色，tooltip 里会说明原因和「不会切换」的后果。

## 凭据与可见性

- 管理面凭据只存在于 Host 进程；`Authorization: Basic …` 走 Node `WebSocket` 的握手头，**不放进 URL**。
- 同源 HTTP 通道只返回 `enabled`、`order` 与 `{ instName, upstreamModel, updatedAt }`，不含网关地址、用户名或密码。
- 日志只打印状态，不打印 Authorization、用户名或密码。
- 配置页读取 secret 字段时，Host 会在序列化前剥离明文并只下发 `{ path, set }` 存在标记。

## 常见问题

| 现象 | 可能原因 |
|---|---|
| 一直显示 `—` | 网关版本过旧（事件不带 `session` 字段）；或本会话尚无请求；或哈希算法不一致 |
| 所有会话都显示 `—`，Host 没有连接日志 | `baseUrl` 不可达、凭据为空/错误、`enabled: false` |
| 只有某个 provider 的粘性生效 | `baseUrl` 带路径时只匹配该路径；检查是否写成 `/anthropic` |
| 插件页里没有配置卡片 | DSH 版本过旧，或 `@deepseek-ai/schemastery` 无法解析；徽章不受影响 |
| 浏览器端点 401 | 同源会话未认证；请通过 DSH Web UI 访问，而不是直接拿短哈希请求 |
| 重启后要等一条消息才显示路由 | 事件在内存里；重连快照只包含网关最近的请求环 |
| 锁定后请求报 `503 pinned instance unavailable: …` | 锁定的实例正在熔断或配额耗尽。这是锁定语义本身：不会退回其他实例，改选「自动」或另一个可用实例即可恢复 |
| 下拉里看不到实例 | 实例清单由 Host 用管理面凭据代理 `GET /api/config`；凭据缺失、密码错误或网关不可达时下拉会显示对应错误行，此时仍可选「自动」 |

## 开发

```bash
npm test                   # 123 个用例
node --test tests/         # 等价写法
node --test "tests/*.test.mjs"
```

`tests/index.js` 只是让 `node --test tests/` 在把目录当模块解析的 Node 版本上也能运行。

真实网关检查（会向本机网关发一条 `max_tokens: 1` 的请求；凭据从 JSON 文件读取且不打印）：

```bash
MODEL_ROUTER_CONFIG=/path/to/config.json node scripts/live-check.mjs
# 可选：MODEL_ROUTER_BASE、MODEL_ROUTER_PROBE_MODEL
```

配置文件需含 `admin_user`、`admin_password`、`auth_token` 三个键。

## 已知边界

- 只使用官方扩展点：`llm-pi-ai/request-headers` 瀑布、`conversation.input.right` 与 `plugins.bundle.config` 槽位、`webServer.register`、`connection.isTrustedRequest` / `connection.requestRejection`（按存在性探测，兼容新旧版本线）、`configForms`。不改 DSH 源码。
- Host 端只用 Node 内置模块与相对导入；Client bundle 手写，只 `require("react")`。
- 会话短哈希是 32 位截断，理论上可能碰撞；实际会话量下可忽略。
- 注入会话头后，网关的会话粘性会对 DSH 生效——这正是插件的目标，不做规避。