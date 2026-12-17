# 故障排查

回到[Windows 部署教程](windows-setup.md)。先找到**失败的步骤和错误码**，再做对应处理。不要反复重跑真实同步、删除正常词汇、清空词本或修改工作流来绕过检查。

<a id="terminal"></a>
## 命令找不到、终端与执行策略

| 现象 | 检查与处理 |
|---|---|
| `git` 无法识别 | 安装 Git for Windows，确认允许从命令行使用；关闭所有旧终端再开 |
| `gh` 无法识别 | 安装的是 **GitHub CLI**，不是只安装 Git、GitHub Desktop 或浏览器；重开窗口后 `gh --version` |
| `node`、`npm`、`npx` 无法识别 | 安装 Node.js 22，保留 npm 和 PATH 选项；重开窗口后依次检查版本 |
| `npm.ps1` / `npx.ps1` 无法加载，因为系统禁止脚本 | 使用教程的 `npm.cmd` / `npx.cmd`，不需要永久放宽执行策略 |
| `pwsh` 无法识别 | 它是另装的 PowerShell 7；新手导入使用 `powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\import-maimemo-oauth.ps1`，无需安装 7 |
| `Set-Location`、`$HOME` 在 CMD 中报错 | 在开始菜单打开 **Windows PowerShell**，按教程重新进入克隆文件夹，不要混用不同终端的语法 |
| 找不到 `scripts\import-maimemo-oauth.ps1` | 执行 `Get-Location` 和 `Test-Path .\scripts\import-maimemo-oauth.ps1`；应在克隆的项目根文件夹，Test-Path 为 True |
| `not a git repository` / 没有 origin | 当前可能是 ZIP 解压目录或路径不对；用 Git 克隆自己的 Fork，不能靠新建空 `.git` 修复 |
| 组策略禁止脚本 | 单次 Bypass 不能越过组策略；联系设备管理员，不改注册表或永久关闭限制 |

在 Windows PowerShell 可运行 `Get-Command git,gh,node,npm.cmd,npx.cmd` 检查命令位置；不要在输出中附带环境变量。若已安装却找不到，先重启终端/电脑、检查安装选项，避免照抄别人的个人安装路径。

<a id="network"></a>
## GitHub 登录、下载或第三方连接失败

`failed to authenticate via web browser` 伴随 `dial tcp`、`connectex`、连接超时，通常表示**连接尚未完成**，不能据此判断授权码错误。换 CMD 不会解决同一网络连接故障。

1. 用浏览器分别打开 [GitHub](https://github.com/)、[GitHub 设备授权页](https://github.com/login/device)、[npm](https://www.npmjs.com/) 和[墨墨账号站点](https://accounts.maimemo.com/)。确认系统时间正确。
2. 在 Windows PowerShell 只测试域名和端口，不带凭证：

   ```powershell
   Test-NetConnection github.com -Port 443
   Test-NetConnection api.github.com -Port 443
   Test-NetConnection registry.npmjs.org -Port 443
   Test-NetConnection accounts.maimemo.com -Port 443
   ```

3. `TcpTestSucceeded=True` 只说明能建立 TCP 连接，不保证 HTTPS、登录或 API 成功。检查网络、防火墙及单位网络规定；可换一个允许访问相关服务的网络，或请网络管理员检查。浏览器与终端也可能使用不同网络设置。
4. 如果你自己已使用合法的代理/网络工具，按其官方文档检查终端设置；本项目不要求统一使用某个代理、端口、IP 或“全局模式”。不要关闭 TLS 证书校验或公开完整网络环境。
5. 连接恢复后只重做失败的登录步骤；不要重建词本或更换不相关的授权。

<a id="maimemo-login"></a>
## 墨墨本机登录失败

使用教程固定的 `npx.cmd --yes --package=@maimemo/memo-api@1.3.1 memo-api auth login`。浏览器应在运行命令的同一台电脑上打开，命令窗口保持运行。

- 端口 `18884` 被占用：先关闭之前未结束的登录命令（回到对应窗口按 Ctrl+C），再尝试一次。不要终止不认识的系统进程。
- 登录超时：CLI 的登录窗口约 10 分钟有效。先确认网络正常，再重新发起一次；旧授权链接不要再用。
- 回调页面打不开：检查本机安全软件是否阻止回环地址 `127.0.0.1`，不要把回调地址改成别人提供的服务器。
- 账号不符：只在官方页面选择自己拥有目标词本的墨墨账号；不要上传别人或其他 Windows 用户的凭证。
- 客户端被拒绝：看下一节，不能直接认为是用户凭证过期。

<a id="oauth-client-rejected"></a>
## oauth_client_rejected：不是欧路授权错误

看到：

```text
target_configuration_valid=1
oauth_sync_failed=oauth_client_rejected
```

第一行只证明目标 ID 的**配置格式**通过，还没有证明墨墨授权成功或词本可以访问。

第二行来自 [verify.mjs](../scripts/maimemo-oauth/verify.mjs) 的刷新阶段：只有官方 OIDC 库返回 OAuth `invalid_client` 或 `unauthorized_client` 才映射为这个错误。此时还没有启动 .NET 同步，也没有访问欧路或写入词本。

这里的“客户端”是向墨墨申请令牌的应用身份，**不是你的欧路账号，也不是目标词本 ID**。可能涉及墨墨客户端注册/安全策略或客户端与服务端兼容性；仅凭这两行日志，无法确认具体服务端原因。重新填欧路授权、改词本名、改 ID 都不能修复客户端拒绝。

### 已核对的事实与安全的下一步

**维护仓库的实测状态（2026-11-09）：仍待墨墨确认。** 同一提交 `b66d8e2` 的四次定时运行中，11 月 6 日 OAuth 刷新和新增词条的写后 GET 校验均通过；11 月 7–9 日连续三次报 `oauth_client_rejected`，均在读取目标词本前停止，早于 PR #3 合并。脱敏日志无法区分上述两种服务端错误，也无法确认策略是否变更或个人凭证是否仍有效。[11 月 6 日成功记录](https://github.com/ShalliChan/EudicSyncToMaiMemo/actions/runs/42182875400) · [11 月 7 日](https://github.com/ShalliChan/EudicSyncToMaiMemo/actions/runs/42348866174) · [11 月 8 日](https://github.com/ShalliChan/EudicSyncToMaiMemo/actions/runs/42456839012) · [11 月 9 日](https://github.com/ShalliChan/EudicSyncToMaiMemo/actions/runs/42581004667)

- 故障提交锁定官方 `@maimemo/memo-api@1.3.1` 和 `openid-client@6.8.4`，issuer、公共 client ID 和 `discovery → refreshTokenGrant` 调用与官方 CLI 1.3.1 源码一致。没有发现应由用户修改客户端参数的证据。
- 官方[此前 Issue #4 的回复](https://github.com/maimemo/memo-api-cli/issues/4#issuecomment-6286243219)解释过一次安全策略升级，并要求更新至 1.3.1；那次是**刷新成功后的资源 GET 401**，不能据此断言本次刷新阶段的客户端拒绝已解决。
- 先确认失败记录的 **Workflow file / commit** 属于当前项目版本，而非复制粘贴改过的工作流；检查自己的 Fork 是否落后。在合并上游更新前阅读差异，不直接降低 Actions 或 .NET 版本。
- 交给维护者的最小信息：发生时间、失败的步骤、上述错误码、运行链接、代码提交版本。不要附 Token、Secret、授权链接、验证码、完整词本或原始 HTTP 响应。
- 维护者应对照[官方 OIDC 源码](https://github.com/maimemo/memo-api-cli/blob/main/src/lib/oidc.ts)和[版本信息](https://github.com/maimemo/memo-api-cli/blob/main/package.json)，向墨墨确认客户端策略。若需要官方 CLI 对照，在用户本机用教程的 `notepad list --fields id,title,status` **只读**运行一次，不加 `--verbose`，只报告是否成功和脱敏错误码。CLI 可能复用尚有效的 Access Token，因此一次 list 成功**不证明**刷新端点已恢复。
- 官方 CLI 1.3.1 自身还会优先使用已配置的固定 API Token，并将多种刷新异常统一提示为“登录已过期”。因此它的成功或“过期”提示都不能单独证明 OAuth 刷新结果；不要删除凭证或开启 verbose 强行取证，维护者需结合本项目已分类的错误码判断。
- 出现客户端拒绝时，暂停真实同步并保留现有配置，不反复授权、修改 client ID/scope、关闭安全检查或切换固定 Token 来验证。官方确认修复或给出兼容性说明后，在受影响仓库运行一次 **MaiMemo Read-only Diagnostics**。以同一次 OAuth 运行中的 `phase=refresh success=1` 和 `target_match=1 strict_target=1` 确认刷新及读取恢复。写入能力须另凭有自然新增的正式同步及写后 GET 校验确认。

### 获取一次可提交官方的错误证据

官方在 [Issue #5 的 11 月 17 日回复](https://github.com/maimemo/memo-api-cli/issues/5#issuecomment-6941126873)要求提供服务端原始错误。刷新失败时，OAuth 入口现在会先输出一行 `oauth_refresh_diagnostic=` JSON，随后仍输出原有失败分类并停止。

- `source` 标明字段来自库解析的 `response_body` 或单个 `www_authenticate` challenge；无法提取时为 `unavailable`。
- `http_status` 是库携带的 Response 的 HTTP 状态码；没有响应时为 `null`。
- `oauth_error` 原样保留白名单内的标准 OAuth 错误，包括 `invalid_client`、`unauthorized_client`、`invalid_grant`。缺失或非标准值为 `null`，对应 `oauth_error_state=unavailable/withheld`。
- `error_description` 仅原样保留完整匹配安全短句白名单的描述，如 `Client authentication failed.`。未知文本、账号、链接、凭证及多行内容整段隐藏，标记 `description_state=withheld`；缺失标记 `unavailable`。`null` 不代表服务端返回了空描述。

白名单防止未知凭证混入日志，不输出完整异常、响应正文、响应头、`cause`、`error_uri` 或堆栈。诊断覆盖 discovery 和刷新调用的失败路径；仅凭这行不能进一步确定具体请求端点。错误描述被隐藏时，向官方明确说明这一限制，结合原始错误码和 HTTP 状态继续沟通。

在审阅诊断分支代码后，可直接从分支运行现有只读工作流一次，无需先合并 main：

1. 在 GitHub Actions 打开 **MaiMemo Read-only Diagnostics**，点击 **Run workflow**。
2. 选择 `codex/oauth-error-diagnostics` 分支，保持 `difference_audit=false`，提交一次运行。该工作流使用现有 Secret，刷新后只执行资源 GET；失败时停止，成功时继续现有只读审计。
3. 打开 **Diagnose MaiMemo (GET only)** 日志，记录运行 URL、提交 SHA、错误行的 UTC 时间、`oauth_refresh_diagnostic=` 行及 `oauth_sync_failed=` 行。
4. 将这些最小信息补充到官方 Issue #5。如本次刷新成功，应报告成功并保留运行链接，成功日志不会产生原始错误信息。

也可使用 GitHub CLI 触发同一次操作：

```powershell
gh workflow run maimemo-diagnostics.yml --repo ShalliChan/EudicSyncToMaiMemo --ref codex/oauth-error-diagnostics -f difference_audit=false
```

向官方回复时可使用以下模板，所有方括号内容均从该次实际运行填写：

> 感谢此前的回复。已补充安全诊断，本次在 [UTC 时间] 运行失败。库解析到的服务端 OAuth error 为 [oauth_error]，HTTP 状态为 [http_status]，字段来源为 [source]。安全处理后的描述为 [error_description 或 description_state]。原有分类仍为 [oauth_sync_failed]。运行链接为 [URL]，提交为 [SHA]。请协助核查拒绝原因及建议的后续步骤，谢谢。

## 按错误阶段处理授权问题

| 错误/阶段 | 含义 | 下一步 |
|---|---|---|
| `credentials_missing` | 当前仓库没有可用的墨墨 OAuth Secret | 检查 Secrets 名称和所在仓库，按教程导入 |
| `credentials_invalid` | 已保存凭证形状无效 | 使用官方本机登录与导入流程，不手工拼 JSON |
| `refresh_expired_local` | CLI 记录的本地到期时间已到 | 按[重新授权步骤](maimemo-oauth.md#renew)登录、导入，再只读预检 |
| `refresh_rejected_reauthorization_required` | 刷新收到 `invalid_grant`：凭证失效、撤销等 | 重新授权并导入；不保证能从该码分辨撤销还是到期 |
| `oauth_client_rejected` | `invalid_client` / `unauthorized_client` | 按上节核查客户端，不能统一当过期处理 |
| `refresh_rotated_stop` | 服务端返回不同的 Refresh Token | 停止，联系维护者先解决安全持久化；不要继续用旧凭证重跑 |
| `refresh_failed_network_or_provider` | 发现服务/刷新发生其他异常 | 可能是网络、服务端或其他未分类拒绝；不代表必然过期。保留 Secret 和错误码，不打印原始异常 |
| `target_unauthorized` | 已刷新，但墨墨目标 GET 返回 401 | 核对墨墨授权账号、资源权限和官方兼容性；不是欧路授权 |
| `target_configuration_missing_or_invalid` | `MAIMEMO_NOTEPAD_ID` 缺失或格式不符 | 在 Repository **Variables** 设置完整 `np-` ID，排除空格、引号、截断 |
| `target_configuration_mismatch` | 同一运行的目标配置不一致 | 停止，核查是否手改工作流；所有常规入口应使用同一 Variable |
| `target_identity_or_shape_mismatch` | GET 返回 ID/名称/结构未通过核对 | 确认目标名称为 `欧路词典同步（严格）`、ID 和账号正确，不随意改 ID |
| `target_request_failed` / `target_api_rejected` | 墨墨目标请求失败或业务拒绝 | 记录脱敏错误码和阶段，停止写入；不要猜着换 API 路径 |
| 欧路读取阶段返回 401/403 或授权配置错误 | `EUDIC_AUTHORIZATION` 对欧路不可用 | 重新从欧路官方页获取自己的完整 Authorization，仅更新对应 Secret |

<a id="import"></a>
## OAuth 凭证导入停止

导入脚本有意不转发底层错误正文，以免泄露凭证。按下面顺序检查：

1. `Get-Location`、`Test-Path .\scripts\import-maimemo-oauth.ps1`，确认在正确的 Git 克隆中。
2. `git remote get-url origin` 必须是自己的 GitHub HTTPS/SSH 仓库地址。ZIP、无 origin、其他主机或带内嵌凭证的 URL 都不支持。
3. `gh --version`、`gh api user --jq .login` 检查 CLI 和当前账号；未登录才重做 GitHub 登录。自己的 Fork 页面应有 Settings，账号应有写权限。
4. 在 `Target repository:` 后确认账号/仓库名；输入必须与显示的完整名称、大小写一致，不能只回 `Y`。取消或输错会在读取墨墨凭证前停止。
5. 确认墨墨官方 CLI 登录是在同一个 Windows 用户中成功完成，没有设置自定义 `MEMO_API_CONFIG_PATH`。本导入脚本只读默认用户目录的凭证，不猜其他文件路径。
6. 网络恢复或确认步骤修正后，再导入一次，检查 `oauth_credentials_uploaded=1` 和 Repository secrets 名称是否存在。不要发送凭证文件供他人检查。

<a id="preview"></a>
## 诊断、同步和词本内容

- **绿色诊断不等于可以写入**：预览可能成功报告 `ready=0`。还要按[指标表](windows-setup.md#7-首次只读预检)检查安全条件。
- **`extra > 0`**：保留的合法历史标题，不是错误；无需删除。`current_set_equal=1` 在增量模式下表示有效源标题已全部包含，不要求 extra=0。
- **`ready=0` / `target_chapter_mode=0`**：目标正文不符合章节模式等条件。新建空本应仅以 `# 欧路词典同步` 开头；已有本保留原文，先检查原因，不清空或覆盖。
- **`target_duplicates` / `invalid_lines` 大于 0**：安全保护会阻止正式写入。先只读核查，未经确认不删历史词或放宽规则。
- **控制字符 / `notepad_invalid_char`**：保留脱敏错误码，运行只读检查。不要全局删除 `$`、数字、标点或正常短语；源数据、转换和服务端错误文本要分别判断。
- **写后 GET 校验失败或写入时连接中断**：服务端可能已处理写入。停止重试，先做只读检查；不自动覆盖、回滚或重建。
- **`would_add=0`**：没有需要新增的标题是正常结果。该次不会 POST，不能声称已验证写权限；无需反复运行来验证。
- **App 有关联短语、词形或“自编此单词”**：App 解析层与原始正文不同，不据此删减正常源标题。项目不自动生成释义，部分词需在 App 内提交。
- **`Failed to convert configuration value ... Notification:Enabled ... Boolean`**：旧工作流在没有通知 Secret 时传空字符串。本版本已为未配置通知默认传 `false`；更新项目即可，普通用户不用建通知 Secret，也不用改 YAML。
- **`***` 遮罩**：与 Secret 重合的普通数字也可能被遮住，正常现象。不关闭 Secret 遮罩、不公开凭证或正文来获取“完整日志”。

## Actions 按钮或定时记录找不到

- 在自己的 Fork 操作，先启用 Actions；手动运行按钮在所选工作流页面右侧，不在 Settings。
- `Sync Words` 已 Disabled 时先按教程启用；选择 main。项目正式同步只允许 main，其他分支运行可能被跳过（Skipped），不算成功。
- `Build and Test` 只运行自动化测试，不会同步词库。`Prepare Strict MaiMemo Notebook` 会创建词本，不是诊断。
- 自动任务已在 workflow 中配置。手动运行不会另外创建定时器；电脑不用常开。
- 定时可能延迟或因长期无仓库活动被停用，见[自动运行检查](windows-setup.md#9-确认每天自动运行)。不要以修改 cron 或连续点击 Run workflow 来处理平台排队。

## 提交问题时提供什么

建议只提供：步骤编号、Windows/Node/Git/gh 版本、工作流及步骤名、运行链接、错误码和保护指标、发生时间。不提供真实凭证、OAuth 链接、一次性码、完整 ID 或词本正文。截图先遮住个人账号路径及授权信息，保留错误文字；不需要仿照别人的日志词数。
