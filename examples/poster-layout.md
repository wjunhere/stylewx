# 海报式版面：四个版式原语

这篇是 `:::bleed` / `:::screen` / `:::overlap` / `:::split` + `:::col` 的最小示例，
一次排完三屏：整幅图屏、色块标题屏、图+文拼贴屏。正文始终是真文本。

::::bleed{edge="true" gap="0"}
![整幅图](https://example.com/full-bleed.jpg)
::::

:::overlap{pull="72" z="2" bg="#ffffff" pad="28px 24px"}
### 整幅图屏

图片贴到容器两侧，下面这块白底标题块向上收进 72px、压住图片下沿 —— 中间没有白缝。
:::

:::screen{tone="primary" edge="true" gap="0" min-height="420px" pad="56px 24px" eyebrow="SCREEN 02" title="一屏一色块" title-size="32px" subtitle="标题、副标题、正文都在同一块底色里，两屏可以直接接上。"}
:::

::::screen{variant="soft" tone="primary" edge="true" gap="0" pad="40px 24px"}
### 色块标题屏

色块会把正文的字色统一换成看得清的那一支（主题的段落颜色是内联在元素上的）。

:::card{title="嵌套照样能用"}
卡片自带配色，色块不会去涂它。
:::

::::

::::split{gap="0" align="stretch"}
:::col{span="6"}
![拼贴左图](https://example.com/collage-left.jpg)
:::
:::col{span="6" bg="#f1ebe2" pad="28px 22px" valign="center"}
### 图 + 文拼贴

两栏按权重分开：这里 6 : 6，改成 6 : 4 就是六四。列可以有自己的底色与内边距。
:::
::::

::::split{gap="0" align="center"}
:::col{span="7"}
![压在下面的图](https://example.com/collage-base.jpg)
:::
:::col{span="3" pull="26" z="2" bg="#17181a" pad="22px 18px" fg="#ffffff"}
**压过来 26px**

第二列向左压进第一列，`z` 决定谁在上面。
:::
::::

参数全表见 `list_components`，取舍与微信实测结论见 `docs/design/poster-layout.md §35`。

## 贴到屏幕边（`edge="screen"`）

```
:::bleed{edge="screen" gap="0"}
![满屏图](https://example.com/screen-edge.jpg)
:::
```

- `edge="true"`：贴到**正文内框**（主题 pagePadding），Android 已验；
- `edge="screen"`：贴到**屏幕边** = 主题 pagePadding + 读者端 chrome **22**（Android 标定；22px 页边距得 44，24px 得 46）；
- 两个数不要混：**44 是「贴边」的标定值**，`MAX_SAFE_BLEED = 56` 只是防误写的阀，超了会 clamp 并报诊断（§35.12）；
- **单机单次**：22 来自 Android / 小米 HyperOS / 微信 Android 客户端的一次标定，换机型或微信版本会偏，**iOS 未验**（§35.15）。
- 本地预览会左右各多出 22px：本机没有读者端那圈 chrome，属预期，不是溢出。

## 横向画廊（`:::hscroll`）

一排图能左右滑，纯 CSS。三层：滚动容器 `inline-block` + `width:100%` + `overflow-x:auto`；
轨道 `overflow:hidden` + `width:张数×item%` + `max-width` 同值 `!important`；子项 `inline-block` + `width:100/张数%`。
**必须写 `scroll` 才开**：不写 / 只有一张图 / 正文里没图 → 退化成纵向图片流，不会出滚动条。

```
:::hscroll{scroll="true" item="64" space="12" hint="左右滑动查看" radius="10px"}
![一](https://example.com/1.jpg)
![二](https://example.com/2.jpg)
![三](https://example.com/3.jpg)
![四](https://example.com/4.jpg)
:::
```

- `item`：每项占容器宽度的百分比（默认 78；张数多少都不用改常量）；
- `hint` / `hint-color`：滑动提示文案（静态字，读者端只能靠它知道这排能滑）；
- `edge`：贴到容器边缘（同 `:::bleed`）；
- **Android 已验**（小米 HyperOS / 微信 Android 客户端，单机单次，§35.10 / §35.14）：v2 的 inline-block 结构真机滑得动；v1 的 flex 轨道滑不动，已废弃。**iOS 未验**。
- `edge="screen"`：目标是**屏幕边**（= 主题页边距 + 读者端 chrome **22**，Android 标定；22px 页边距得 44，24px 得 46）。

## 一屏高度（`fill` / `min-height` / `aspect`）

```
:::screen{fill="screen" edge="true" tone="dark" eyebrow="SCREEN 04" title="一屏高度"}
:::
```

- `fill`（或 `fill="screen"`）→ `min-height:100vh` + `100dvh`；`fill="svh"` → `100svh`；
- `min-height="560px"` → 跨机型稳定的「接近一屏」（在 6.1–6.7 英寸机上约 69–96% 视口）；
- `aspect="9/16"` → 用宽度反推高度（比例可以代替固定高度）。
- **误差**：`vh` 是读者端的**布局视口** = 阅读区（屏幕扣掉状态栏与微信导航栏），所以「一屏」
  大约是你手机屏幕高度的 80% —— 这是正常现象，不是算错（Android 已验）。`fill` 屏的内容居中、
  别顶到屏底即可。详见 `§35.11`。iOS 未验。

## 竖排文字与斜切（`:::vtext` / `screen{skew,rotate}`）

```
:::screen{tone="dark" skew="-3" pad="40px 24px"}
斜切的色块
:::

:::vtext{size="30px" height="240px" align="center" tone="dark"}
竖排标题写在这
:::
```

- `:::vtext` 只靠 `writing-mode: vertical-rl` 一条：中文字默认直立（不需要 `text-orientation`）；
  英文/数字会被旋转 90°，写标题请用中文。`height` 是「一列能排多长」，必须给。
- `skew` / `rotate` 输出 `transform: skewX(Ndeg) rotate(Ndeg)`；**变换后四角会溢出原盒，
  不要用在贴边/出血块上**。
- 平台：**Android 已验**（竖排成立、斜切生效且不被裁）；**iOS 未验，差异未知**（`§35.13`）。
