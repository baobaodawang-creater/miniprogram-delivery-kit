# 常见问题

## 微信开发者工具导入失败

确认导入路径指向生成的小程序项目目录，例如 `workspace/my-demo`，而不是 kit 根目录。目录内应存在 `app.json` 和 `project.config.json`。

## appid 不正确

练手项目可以使用 `touristappid`。真实预览和上传必须使用客户小程序后台的 AppID，并确认 `.env` 或 CLI 参数没有覆盖错。

先跑：

```bash
npm run pipeline:inspect -- --project ./workspace/<project-name>
```

重点看 `project AppID equals CI AppID`，这里不一致时先修配置，不要去改业务代码。

## private key 不存在

只有 `preview` 和 `upload` 需要上传密钥。把微信公众平台下载的代码上传密钥保存为 `secrets/private.key`，不要提交到 Git。

## IP 白名单导致上传失败

微信后台可能限制上传 IP。让客户在小程序后台配置当前出口 IP，或由客户授权的网络环境执行上传。

GitHub-hosted runners 通常不适合直接上传到开启 IP 白名单的小程序账号。要做 GitHub Actions，需要固定出口、自托管 runner，或客户确认的上传环境。

## project.config.json 路径错误

确认 `MP_PROJECT_PATH` 指向项目目录，且该目录下有 `project.config.json`。可以用 `npm run mp:dry -- --project ./workspace/my-demo` 检查。

## preview 成功但 upload 失败

检查开发者权限、robot 编号、版本号格式、IP 白名单和小程序后台状态。`preview` 能生成二维码不代表一定有上传开发版本权限。

管道状态应写成：

```text
preview QR generated · upload blocked by <权限/IP白名单/密钥/版本号>
```

不要写成“代码没好”。

## 开发者权限不足

客户需要在微信公众平台把你的微信加入项目成员，并授予开发者权限。仅体验者权限不能上传开发版本。

## 客户后台看不到开发版本

确认上传使用的是客户真实 AppID，不是 `touristappid`；确认上传没有失败；确认登录的是同一个小程序后台主体。

## 「玄学故障」总入口：先确认在跟哪个开发者工具实例说话

症状五花八门，根因是同一个 —— 遇到下列任意一条，**先跑 `npm run devtools:guard`**，
别急着查配置：

- 云开发控制台报 `41002 appid missing`，清缓存/重开/`cli close` 全不管用
- 模拟器 `Error: simulator launch failed`，页面路径空白
- `cli` 打印 `✔ Using AppID: <正确appid>`，但 GUI 里仍然认不出
- `spawnSync .../cli ETIMEDOUT`
- `~/Library/Application Support/微信开发者工具/` 下冒出多个 profile 目录，
  基础库 `.wxvpkg` 各存各的

**根因**：`/Applications` 下装了不止一个开发者工具且同时在跑，
或者 `.app` 带 `com.apple.quarantine` 被 macOS 用 App Translocation
从 `/private/var/folders/.../` 只读运行。前者让 CLI 和 GUI 落在不同实例上，
后者让 CLI 按 `/Applications` 路径永远找不到 IDE 服务。

于是形成一个极难察觉的局面：**CLI 报告一切正常，GUI 一切不正常，两边都没撒谎。**

`project:enter` 已经把这一闸放在所有检查的最前面，正常走管道会自动拦下。
单独排查用 `npm run devtools:guard -- --project <项目路径>`。

**装/升级开发者工具的规矩**（照做就不会再撞）：
0. **版本钉死在实测过的版本，升级弹窗别点**。RC `2.02.2607171` 实测同时引发
   自动化协议挂死、游客态 islogin 误报 true、packOptions.ignore 改后不重扫、41002
   连环假错。`devtools:guard` 已含版本白名单硬闸，非白名单版本直接 BLOCK；
   要换版本先改 `scripts/devtools-guard.mjs` 里的默认名单，或设
   `MP_DEVTOOLS_PINNED_VERSIONS=2.02.xxxxxxx,...`，再动机器。
   回退命令：`brew reinstall --cask --force wechatwebdevtools`
1. 先 `pkill -f wechatwebdevtools` 退干净
2. 覆盖安装到同一路径 `/Applications/wechatwebdevtools.app`，**不要两个 .app 并存**
3. 装完立刻 `xattr -dr com.apple.quarantine /Applications/wechatwebdevtools.app`
4. 重开后 `cli islogin` 确认能通

## 对照实验纪律：一次只换一个变量

「换个项目试试，成功了」这种对照，若同时换了 AppID 和项目路径，**什么都证明不了**。
真实踩过的一次：41002 排错时拿「同机同账号、换另一个项目（另一 AppID + 另一路径）成功」
当证据，下了「问题在客户 AppID」的错误结论，连问客户的话术都写好了——补做「同 AppID
复制到另一路径」的对照后才发现根因是路径级本地状态，错误话术没有发出。

规矩：任何排错对照必须**单变量**。怀疑 AppID → 同路径换 AppID；怀疑路径/本地状态 →
同 AppID 换路径。两组都做完才准下结论、才准去麻烦客户。

## 证据文件被打进上传包

`project:enter`、`mp:*` 和 `mp:*:devtools` 的报告、二维码、原生回执都写到目标项目自己的
`docs/evidence/<version>/` 下，而不是 kit 根目录，这样多个项目之间不会串读。

如果项目的 `miniprogramRoot` 是子目录（例如 `miniprogram/`），`docs/` 本来就在包外；
如果小程序就在项目根目录，需要在 `project.config.json` 的 `packOptions.ignore` 里加：

```json
{ "type": "folder", "value": "docs" }
```

`npm run new` 生成的模板已经带这一条。`pipeline:inspect` 估包体时会按 `packOptions.ignore`
扣除被忽略的文件，可以用它确认证据目录没有算进包体。
