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
- **真机手感未验**（§35.10）：v1 的 flex 结构本地能滚、真机不滑，v2 已改成与一篇真机可滑文章同构；
  发布后需人拿手机预览确认，别把「本地能滚」当成「真机能滑」。
