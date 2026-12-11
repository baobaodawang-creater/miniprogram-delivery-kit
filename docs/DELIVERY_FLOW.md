# 小程序交付流程

## 0. 项目前哨站

任何新问题先跑：

```bash
npm run project:enter -- --project <absolute-project-path>
```

统一执行健康检查、状态切片、只读体检、`miniprogramRoot` 解析、AppID 隔离和引擎判断。固定拆开本地代码、DevTools、AppID、预览码、开发版上传、体验版、审核、正式发布、当前卡点和下一步。不要先凭聊天记忆判断状态。

## 1. 项目画像与模板选择

在项目里建一份 `docs/DELIVERY_PROFILE.md`（格式自定，本仓库不附带模板），先定下：

- 静态/MVP、微信云开发、云托管/外部 HTTPS 后端之一
- 支付/退款、文件/OCR、多角色后台等叠加能力
- 进入客户扫码或上线链时，补一份审核发布清单

## 2. 静态 UI 演示版

替换文案、颜色和素材，先在微信开发者工具里给客户看整体页面和路径。演示数据必须标 DEMO，mock 身份禁止进入真实写路径；真实模式失败关闭。

## 3. 真实后端与数据

按所选后端接入 CloudBase 或云托管/外部 HTTPS 后端。明确唯一数据权威、权限、事务、幂等、备份和回滚；部署后回读线上代码/schema，并从真实小程序客户端验证。

## 4. 预览与开发版候选

拿到真实 AppID 和开发者权限后先运行：

```bash
npm run project:enter -- --project <project>
npm run pipeline:inspect -- --project <project>
```

把 `local code complete`、`real wx AppID configured`、`developer authorization`、`upload private key`、`DevTools login` 分开看。

## 5. 本地自动化冒烟

```bash
npm run mp:smoke -- --project <project> --route /pages/index/index
```

这一步只证明本地 DevTools 自动化能打开页面，不证明真机体验版、审核或正式发布。关键业务必须补项目专属断言（例如 `--wait-data` 等待异步数据、`--scroll-to` 定位长页面后再截图）。

## 6. 预览和上传开发版本

有匹配上传私钥时：

```bash
npm run mp:preview -- --project <project> --version 0.0.2 --desc "client-preview"
npm run mp:upload -- --project <project> --version 0.0.2 --desc "client-upload"
```

没有私钥但 DevTools 已登录时：

```bash
npm run mp:preview:devtools -- --project <project> --version 0.0.2 --desc "client-preview"
npm run mp:upload:devtools -- --project <project> --version 0.0.2 --desc "client-upload"
```

上传前确认版本号、备注、项目路径、AppID、候选包体和本次烟测证据。CLI 只到开发版，不会自动设置体验版。

## 7. 客户后台设体验版

客户或管理员在微信公众平台后台把指定开发版本设置为体验版，并添加体验成员。

## 8. 客户验收

客户按页面、流程、文案、素材、价格、商品和活动信息逐项确认。登录、支付、退款、预约、文件、角色和后台按各自的验收清单逐项验收。

## 9. 客户提交审核

客户主体在微信公众平台提交审核，补充服务类目、隐私指引、备案和资质材料。出现未知表单时先截图核对，不能随意选择。

## 10. 审核通过后发布

审核通过后由客户在后台发布。发布前再次确认版本、线上数据、客服入口、支付/退款、合法域名和主体资料。

## 11. 正式运营

发布后从正式入口验证版本、数据、角色、后台、支付、退款、文件和异常待办。后续每个新版本重新走：

```text
project:enter
-> 候选冻结与烟测
-> 预览/开发版
-> 体验版
-> 审核
-> 发布
-> 正式入口验证
```
