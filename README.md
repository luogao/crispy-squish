[![脆皮捏捏 · Squish Club。点击封面开始游戏。](media/squish-club.png)](https://luogao.github.io/crispy-squish/)

**[开始捏捏 ↗](https://luogao.github.io/crispy-squish/)**　·　[网页源码](src/)　·　[微信小游戏源码](src/wechat/)　·　[微信小游戏开发指南](#在微信开发者工具试玩)

挑一只草莓兔兔、布丁小熊或抹茶团子猫。指尖轻敲能听见清脆的壳声，按住就会捏开一小片。露出的软芯还能继续揉，松手后，压过的地方会留下指印。

## 从脆壳捏到软芯

![草莓兔兔的实机画面，从完整粉色外壳、局部开裂，到露出带指印的香草色软芯。](media/squeeze.webp)

- **长按玩具**，等第一片壳碎开，再挪到别处捏。戴上耳机会听到碎壳声跟着指尖左右移动。
- **拖动空白处**，可以把玩具翻到背面或底部，接着捏还完整的脆壳。
- **点「再来一只」**，换回同款完好的玩具。电脑用鼠标或键盘，手机用手指就能玩。

轻点会听见薄壳的敲击声，按在同一处会先出现细裂纹，再有壳片落下。换一处继续按可以开新的裂口，按在露出的软芯上可以揉捏。松手后，玩具保留被压扁的轮廓和局部指印。再按同一处，压痕会继续加深。换一处捏，两处压痕都留下。

在空白处用一根手指拖动，可以任意方向旋转玩具，翻到底面也能继续捏。点舞台右下角「翻面」可以直接看另一面。键盘用 Tab 聚焦玩具，按住空格或回车揉捏，用四个方向键翻转。声音和震动可分别开关，浏览器会记住选择。支持网页震动的触屏设备会在轻敲时短震一下，碎壳时双震，滑揉时给出较轻的脉冲。iPhone Safari 上的碎裂反馈由近耳声音、局部裂纹和指尖光圈呈现。系统启用「减少动态效果」时，光圈关闭，震动默认关闭。游乐台右上角可放大，Esc 可退出放大。

## 在本地运行

网页和微信小游戏共用 Galacean Engine 1.6.14、三款 Blender 模型和同一套捏压手感。使用 Node.js 22.12 或更高版本，运行以下命令启动本地网页。

```sh
git clone https://github.com/luogao/crispy-squish.git
cd crispy-squish
npm ci
npm run dev
```

`main` 是默认分支。GitHub Actions 运行 `npm run build` 构建网页，并将产物部署到 GitHub Pages。

## 在微信开发者工具试玩

在工程目录运行 `npm run build:wechat`，即可生成可导入的 `dist/wechatgame/`。

首次使用时，在微信开发者工具的「设置 → 安全设置」开启服务端口，再到源码目录运行 `npm run wechat:doctor` 检查连接和登录状态。自定义安装目录可通过 `WECHAT_DEVTOOLS_CLI` 指定 CLI 文件路径。

有小游戏或测试号 AppID 时，设置 `WECHAT_APPID` 后运行 `npm run wechat:open`，即可构建并请求官方 CLI 打开工程。本机开发者工具 2.02.2609250 的 CLI 会对游客工程返回「不存在此 AppID（code 10）」。游客试玩可以从工具的项目列表打开已导入的 `crispy-squish`，首次使用按以下步骤导入。

1. 打开微信开发者工具，选择「小游戏 → 导入」，选中含有 `game.js` 和 `project.config.json` 的 `dist/wechatgame/` 目录。下载的 ZIP 需先解压。
2. 本地试玩可选游客模式，后端服务选「不使用云服务」，点击编译。三款玩具分别在首次选中时载入。
3. 底部糖果托盘可换款、翻面、换一只新玩具，以及开关声震。长按模型捏碎脆壳，拖动空白处可翻到底面。玩具切换时，桌面、名牌和按键跟随口味换色。

需要在手机微信里试玩时，先在微信开发者工具登录有权限的账号，用 `WECHAT_APPID` 指定小游戏或测试号的 AppID，再运行 `npm run wechat:preview`。预览码会按官方 CLI 返回的图片格式保存为 `dist/wechat-preview-qr.jpg` 或 `dist/wechat-preview-qr.png`。打开终端显示的文件，用微信扫码即可体验。正式上架使用项目自己的小游戏 AppID。日常重构建会保留已导入工程的身份和本地设置。

## 运行与修改

| 命令 | 产物或用途 |
| --- | --- |
| `npm run dev` | 本地网页开发 |
| `npm run build` | 生成 `dist/index.html`，包含模型、图片、音效和引擎的完整网页游乐场 |
| `npm run build:mini-preview` | 生成 `dist/mini-play.html`，双击可离线试玩与小游戏相同的糖果托盘和手势 |
| `npm run build:wechat` | 可直接导入开发者工具的小游戏工程，运行代码在主包，三款模型各一个分包 |
| `npm test` | 以上三个构建均完成后，串行检查玩法、移动端、声震和微信入口 |

- `tools/make-toys.py` 在 Blender 里生成三款造型。每款的团子表面被分成 54 块具有独立枢轴的薄壳，内层是独立的完整软芯。执行 `blender -b --python-exit-code 1 -P tools/make-toys.py -- --thumb-dir public/thumbs` 可同时重建模型和缩略图。
- `src/plastic.js` 根据软芯三角网格的体积估算指尖排开的填料，再把这部分体积分配到周围。滑揉时，更多填料挤向手指前进的一侧。网格顶点和表面法线一起更新，松手即定型。这个移动端近似模型借鉴了虚拟黏土中的塑性与体积保持思路。[Virtual Clay for Direct Hand Manipulation](https://diglib.eg.org/items/d6d86bbf-ed24-4653-b4b1-cc1e76a9446b)
- `src/engine-renderer.js` 使用 Galacean 的相机、灯光、网格和材质绘制两个版本。Three.js 处理 GLB 解析、变形几何和射线拾取。`src/engine-shaders.js` 读取同一份网格数据，在凹陷处着色，将裂纹固定在外壳上。
- `src/wechat/` 处理微信触控、前后台、震动和分包文件读取。糖果控件由离屏 Canvas 绘制，与三维画面合成。可用微信 Web Audio 时从指尖落点生成左右声像，其余设备用相同音色生成的本地 WAV。
- 网页缩略图在 `public/thumbs`，微信用的 PNG 在 `src/wechat/thumbs`。更新模型外观后应一起更新。
- `src/sound.js` 用 Web Audio 合成敲壳、碎裂、揉芯、滑揉和松手声。落点决定左右声像，裂开的壳片伴有不规则的碎屑尾音。软芯静止时保持安静，实际滑动才会继续发出摩擦声。
- 首次安装测试浏览器可运行 `npx playwright-core install chromium`。微信入口回归使用独立 Worker、真实 WebGL 和宿主接口模拟，手机扬声器、振动强度及持续帧率需另做真机验收。

## 实物参考

真实试捏会先用指尖敲壳，捏碎后再揉捏柔软的内芯。这个动作顺序决定了网页的力度、音效与形变设计。[新榜实物试捏报道，36氪转载](https://www.36kr.com/p/4072171709322117)

实物的脆壳碎裂后无法自行复原，因此游戏保留裂口，只有换一只才会重新得到完整的壳。[中央社对脆皮捏捏玩法的介绍](https://www.cna.com.tw/news/ahel/202612035003.aspx)
