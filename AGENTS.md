# 脆皮捏捏开发指南

网页版和微信小游戏共用 `main` 分支。修改玩法时从共享代码入手，让两端捏同一只玩具时得到相同的结果。安装依赖使用 Node.js 22.12+ 和 `npm ci`。

协作用中文。提交前核对暂存内容并运行与改动相关的检查；推送、删除远端分支或修改发布设置须有用户明确授权。交付时说明验证发生在浏览器、微信开发者工具还是真机。

## 代码入口

| 要改什么 | 从哪里看 |
| --- | --- |
| 捏压、碎壳、永久形变、翻转 | [舞台与拾取](src/stage.js)、[塑性形变](src/plastic.js)、[旋转](src/rotation.js) |
| 3D 画面 | [渲染器](src/engine-renderer.js)、[着色器](src/engine-shaders.js)。Galacean 负责绘制，Three.js 负责模型解析、几何和拾取。 |
| 网页界面和输入 | [网页入口](src/main.js)、[样式](src/style.css)。`npm run dev` 启动本地网页。 |
| 微信触控、控件和声震 | [小游戏入口](src/wechat/game.js)、[手势与前后台](src/wechat/controller.js)、[游戏内控件](src/wechat/hud.js)、[声震反馈](src/wechat/feedback.js) |
| 玩具和美术资源 | [Blender 生成脚本](tools/make-toys.py)、[GLB 模型](public/models/)。改造型时同步更新[网页缩略图](public/thumbs/)和[微信缩略图](src/wechat/thumbs/)。 |

## 手感与交互

- 长按完整外壳会使壳片脱落，按露出的软芯会留下指印。松手后压痕保留，同一处可继续压深。翻到底面再转回来，压痕仍在原来的位置。
- 单指拖动空白处可向任意方向翻转。按住微信底部控件时，手势由控件处理；触摸取消或切后台时结束当前捏压，停止声震反馈。

## 验证改动

按改动范围选测试。下表命令从仓库根目录运行，首次运行浏览器测试前用 `npx playwright-core install chromium` 安装 Chromium。

| 改动范围 | 验证命令 |
| --- | --- |
| 形变与旋转计算 | `node --test --test-concurrency=1 tests/plastic.test.mjs tests/rotation.test.mjs` |
| 网页实际捏压和翻面 | `npm run build` 后运行 `node --test --test-concurrency=1 tests/shape.test.mjs tests/turn.test.mjs` |
| 微信触控、反馈与发布包 | `npm run build:wechat` 后运行 `node --test --test-concurrency=1 tests/wechat-controls.test.mjs tests/wechat-play.test.mjs` |
| 微信开发者工具 CLI | `node --test tests/wechat-cli.test.mjs` |

需要完整回归时，依次运行 `npm run build`、`npm run build:mini-preview`、`npm run build:wechat`，最后运行 `npm test`。浏览器测试会读取这些构建产物。改 ASMR 或震动时，在真机微信上确认第一次触摸的声音、碎壳时的震感，以及切后台后能否静音。

## 预览与发布

- 推送到 `main` 会触发 [Pages 工作流](.github/workflows/pages.yml)，发布 `dist/index.html` 和 `media/`。如需核验发布，打开[在线试玩](https://luogao.github.io/crispy-squish/)捏一次玩具。
- 微信开发者工具导入 `npm run build:wechat` 生成的 `dist/wechatgame/`。修改微信功能时编辑 `src/wechat/` 或对应的共享模块，再重新构建。日常重建会复用已有的项目配置，保留本机的 `dist/wechatgame/project.config.json`。
- 手机预览先用 `npm run wechat:doctor` 检查连接。真实 AppID 通过本机环境变量 `WECHAT_APPID` 指定，`npm run wechat:preview` 生成扫码图片。将预览码、含 AppID 的工程配置和登录凭据留在本机，提交源码时保持 `dist/` 被忽略。详细步骤见 [README 的微信试玩说明](README.md#在微信开发者工具试玩)。
