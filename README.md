# Hey Avatar · 嗨，分身

给同一个 AI 数字分身写下不同的开场白和背景资料，生成独立的来电链接。朋友打开网页后点「接听」就能对话，无需注册或安装应用。你可以随时在「我的分享」查看用量和停用链接。

第一版面向单个创建者。React 工作台、接收页和 API 由 Cloudflare Workers 托管，D1 保存分身版本、分享和通话用量，Durable Object 协调通话名额。实时数字人、语音识别、对话和合成由 Anam 提供。部署后无需让个人电脑保持开机，也无需自行部署模型。

## 在本机试一通生日来电

推荐 Node.js 24 LTS 和 npm。在仓库根目录运行以下命令。Windows PowerShell 如果限制了脚本执行，可使用 `npm.cmd` 和 `npx.cmd`。

```sh
npm ci
npm run demo
```

1. 打开 [本机工作台](http://127.0.0.1:8787/)。演示已填好「小悠」和一段生日祝福。可切换模板、改写开场白、编辑「对话设定」和「分享设置」。
2. 点击「试听开场白」检查文案，然后点击「生成分享链接」和「打开接收页」。也可以先保存草稿，之后到「我的分享」发布。
3. 点「接听」听开场白，播放示例回应，然后挂断。回到「我的分享」，点对应条目的「…」查看每通电话的时间、复制内容、停用或删除。
4. 用同一分身再发布一条自我介绍。停用生日链接，确认新链接仍能接听。

**演示只在当前电脑可用**。它使用静态封面、浏览器朗读和预设回应，不开启麦克风，不调用 Anam。朗读效果取决于系统和浏览器的中文语音支持。演示免登录，请勿用端口转发或隧道公开演示服务。关闭终端会停止预览，重新运行 `npm run demo` 可读取本机已有分享。

## 开启真实通话

### 准备 Anam 资源

在 [Anam Lab](https://lab.anam.ai/) 选择已有形象或使用获授权的照片创建形象，选择支持普通话的音色和内置语言模型。先在 Lab 检查中文发音，再取对应的 Avatar ID、Voice ID 和 LLM ID。首次登录工作台后点「新建分身」，填入这三个 ID 和表达风格。来电封面用于接听前展示，通话形象取决于 Avatar ID。第一版不提供站内照片训练、声音克隆或预生成视频。

在 Lab 创建仅供服务端使用的 API Key，需能签发会话令牌、检查并发、列出及查看会话、停止会话。配置说明见 [Anam 开发文档](https://anam.ai/docs)。**不要把 API Key 填进分身表单、前端环境变量、分享链接或版本库。**

| 变量 | 配置位置 | 用途 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Worker Secret | 设置一个长、唯一的工作台密码 |
| `SESSION_SECRET` | Worker Secret | Cookie 签名密钥，至少 32 字节。建议用密码管理器生成独立的随机长字符串 |
| `ANAM_API_KEY` | Worker Secret | 服务端访问 Anam 的密钥 |
| `BUDGET_SECONDS` | `wrangler.jsonc` 的 `vars` | 本站每期通话预算，默认 1500 秒，设为 0 将暂停新通话 |
| `PERIOD_START_DAY` | 同上 | 本站预算重置日，每月 1 至 28 日的 UTC 零点，默认 1 日 |
| `APP_ORIGIN` | 可选，放在云端 `vars` | 限制 API 域名，例如 `https://avatar.example.com`，包含协议，需与访问地址一致 |

### 部署到 Cloudflare

首次部署需有 Cloudflare 账户和可部署 Workers、D1、Durable Objects 的权限。在项目目录安装依赖后执行以下命令。

```sh
npm run build
npx wrangler login
npx wrangler d1 create hey-avatar
```

将创建命令返回的 D1 数据库 ID 写入 `wrangler.jsonc` 已有 `DB` 绑定的 `database_id`，替换全零占位值，保留迁移目录。确认 Worker 名称及账户正确，再初始化远程库、发布 Worker，并在交互提示中逐项输入密钥。

```sh
npm run db:remote
npm run deploy
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ANAM_API_KEY
```

未配齐凭证时服务拒绝登录和启动会话。**不要在云端设置 `DEMO_MODE`**。打开部署输出的 HTTPS 地址，在工作台登录、新建分身，重新生成分享链接。演示库和正式库分开，本机链接不会变成公网链接。给朋友发 `/s/…` 形式的链接或二维码即可。

如需先在本机联调真实通话，将 `.dev.vars.example` 复制为 `.dev.vars`，填入三个密钥。关闭演示进程后执行 `npm run dev`，使用独立的 `.wrangler/real-local` 数据目录。此模式会消耗实际 Anam 用量。前端代码更新后重新执行对应启动命令。

## 时长与访问规则

按 [Anam 价格表](https://anam.ai/pricing) 和 [计费说明](https://anam.ai/docs/resources/billing-and-limits)，Free 适合个人非商业试用，每月 30 分钟，同时 1 路，每通最多 3 分钟。通话期间静音和等待仍会计时。具体额度、用途限制和账期请核对当前账户。

- 工作台默认给每条链接 7 天有效期、2 次接听、单次最多 90 秒、合计 150 秒。所有持有同一链接的人共享限制。剩余可用时长不足 60 秒时不再发起通话。
- 站内预算默认 25 分钟，预留 5 分钟用于调试。只汇总本应用已结算的通话，按平台返回的毫秒时长向上取整到秒。Lab 和其他应用的用量不会自动同步，使用同一账户时请相应下调本站预算。
- 打开或刷新来电页只读取标题、封面、分身名称和可接听状态。真实模式在点击接听并取得麦克风权限后才申请限用一次、120 秒内有效的令牌。浏览器通过 Anam SDK 直接收发媒体，访客无需打开摄像头。
- 所有链接共用一个名额。等待连接、通话和核对最终时长期间，其他访客会收到占线提示。没有接通的令牌需等失效并核查后释放。供应商暂时无法返回最终状态时会继续重试，避免重复占用额度。
- 访客不用注册，转发链接也会转交接听权限。「接收人」用于对话称呼，不会核验身份。链接标题可公开看到，背景资料可能在对话里被复述，请勿填写密码、口令或不能公开的信息。
- 分身另存为新版本后，旧分享继续引用原版本。停用会拒绝新接听并尝试结束正在进行的会话。删除另会清除本站对应的分享内容和分享码，保留用量记录与共用分身。已签发的令牌存在短暂有效期。
- 本应用不保存原始音视频，向 Anam 请求关闭录制和转写留存。服务商仍可能保留运行及账单记录。上线前需在 Lab 核实实际留存状态。

## 开发与验收

| 命令 | 说明 |
| --- | --- |
| `npm run build` | 检查 TypeScript 类型并生成前端静态资源 |
| `npm test` | 在 Node.js 内存 SQLite 中检查鉴权、计费、过期和故障恢复，模拟供应商响应 |
| `npm run test:e2e` | 启动独立本机 Worker 和 D1，测试管理、分享、权限与接听流程。Windows 默认调用已安装的 Chrome，其他系统可先执行 `npx playwright install chromium` |
| `npx wrangler deploy --dry-run` | 完成构建后检查 Worker 打包与绑定，不发布 |

主要入口是 `src/web/Studio.tsx`、`src/web/Recipient.tsx` 和 `src/worker/index.ts`。会话分配及回收见 `src/worker/coordinator.ts`，Anam 请求参数见 `src/worker/anam.ts`，数据库迁移在 `migrations/`。

自动化测试不会消耗 Anam 额度。首次公开分享前，请用另一台手机打开 HTTPS 链接，验证普通话开场只说一次、能追问、能静音和挂断、能停用链接，再将工作台用量与 Lab 会话记录核对。微信内置浏览器如无法授权麦克风或播放视频，可改用系统浏览器。

## 参与讨论

欢迎在 [GitHub Issues](https://github.com/dandan1232/hey-avatar/issues) 分享你希望分身完成的任务。可以写下使用场景、你愿意提供的信息，以及你期待分身说什么或做什么。请用虚构示例代替私人资料。

## 许可证

本项目采用 [MIT 许可证](./LICENSE)。
