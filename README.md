[![脆皮捏捏 · Squish Club。点击封面开始游戏。](media/squish-club.png)](https://luogao.github.io/crispy-squish/)

**[开始捏捏 ↗](https://luogao.github.io/crispy-squish/)**　·　[查看源码](https://github.com/luogao/crispy-squish/tree/source)　·　[微信小游戏开发指南](https://github.com/luogao/crispy-squish/blob/source/README.md#在微信开发者工具试玩)

挑一只草莓兔兔、布丁小熊或抹茶团子猫。指尖轻敲能听见清脆的壳声，按住就会捏开一小片。露出的软芯还能继续揉，松手后，压过的地方会留下指印。

## 从脆壳捏到软芯

![草莓兔兔的实机画面，从完整粉色外壳、局部开裂，到露出带指印的香草色软芯。](media/squeeze.webp)

- **长按玩具**，等第一片壳碎开，再挪到别处捏。戴上耳机会听到碎壳声跟着指尖左右移动。
- **拖动空白处**，可以把玩具翻到背面或底部，接着捏还完整的脆壳。
- **点「再来一只」**，换回同款完好的玩具。电脑用鼠标或键盘，手机用手指就能玩。

## 在本地运行

源码包含三个 Blender 模型、Galacean 渲染、Three.js 拾取与形变，以及微信端的触控、声音和震动适配。使用 Node.js 22.12 或更高版本。

```sh
git clone --branch source https://github.com/luogao/crispy-squish.git
cd crispy-squish
npm ci
npm run dev
```

要在微信开发者工具里试玩，运行 `npm run build:wechat`，然后导入 `dist/wechatgame/`。[真机预览与构建说明](https://github.com/luogao/crispy-squish/blob/source/README.md)
