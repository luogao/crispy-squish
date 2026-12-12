---
name: squish-wechat-release
description: 管理《脆皮捏捏游乐场》微信小游戏版本。用户说捏捏提审、查微信审核、过审后发布时使用。仅限 crispy-squish 项目，排除公众号、GitHub Pages 和其他小程序。
---

从本技能目录的真实路径（解析软链接）向上两级找到仓库根目录。核对 package.json 中的 wechat:release。优先使用项目命令，浏览器用本机 Chrome 和 OpenCLI。不要输出 token、AppID、用户邮箱或原始页面 URL。

## 按请求选择

- “查一下”“能发吗”“为什么失败”只运行 `npm run wechat:release -- status`。返回线上、审核、开发三个版本和时间。微信登录失效时只提示用户在自己的 Chrome 扫码选「脆皮捏捏游乐场」。不要重试鉴权。
- “准备提审”先查状态，按本次已验证的游戏改动起草更新说明，运行 `npm run wechat:release -- submit X.Y.Z --notes '更新说明'` 预演。可附 `--short '15 字内短句'`。没有指定版本时，只有在没有待处理记录、审核版本和比线上更新的开发版时才用线上补丁号加一，并告知用户。如果已有新开发版，先核对是否应继续该版本，禁止自动加号重传。
- “提审”授权本次上传和送审。核对 [平台运营规范](https://developers.weixin.qq.com/miniprogram/product/index.html) 和 [审核常见拒绝情形](https://developers.weixin.qq.com/miniprogram/product/reject.html) 中适用条款，确认游戏完整可用。仅在上述授权范围内给预演命令加 `--execute`。命令内部已执行账号核对、独立构建、定向测试和状态复查。只说提审就停在审核中。
- “发布”仅操作用户授权的目标版本，不再次上传。若已授权过审后发布且尚在审，可安排一次性复查，限定同一版本、提审时间和原线上版本，最多三次，明确终止时间。已有复查计划不要重复建。任何登录、扫码、权限、拒审或版本冲突都立即停止。

## 回读和异常

- `submitted` 表示已回读审核中。`already-in-review`、`already-online` 表示无须重复执行。记录在 dist/wechat-release/版本号/release.json。若超时、阶段停在 uploading 或 submitting，只查状态，不能靠删除记录或改号重试。
- 如果上传已成功但出现新表单或需要人工确认，先检查本机记录、账号、版本、上传时间和备注。不能确认唯一目标时停下。使用已打开的同一审核页继续，核实 iframe 的域名是 game.weixin.qq.com。遇到新的法律承诺、空白账号信息、隐私变更、付费选项或管理员扫码，交给用户在官方页面处理。不能另开一轮上传。
- 正式发布前必须先运行 status。目标已上线就停止。查找本次 release.json 的 version、submittedAt 和 originalOnline。旧版可用同目录「提审记录.json」或用户已确认的本次提审记录。如果版本身份缺失或不唯一，请用户确认目标。逐项核对游戏账号、审核版本号、提交时间、原线上版本，任何不符都停止。
- 已有发布授权、审核通过且发布按钮可用时，才用 OpenCLI 在 Chrome 的版本管理操作匹配的审核行。核对确认框的版本、上线范围，遇到分阶段发布等未决选项先问用户。提交后用 status 重新核对线上版本及发布时间，未回读时不可报上线。
- 不改其他安全设置，不自动同意新声明，不操作 GitHub。汇报时区分已上传、审核中和已上线。
