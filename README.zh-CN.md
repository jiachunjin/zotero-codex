# Codex Reader for Zotero

[English](README.md) · **简体中文**　|　[下载插件](https://github.com/jiachunjin/zotero-codex/releases/latest) · [使用指南](GUIDE.md) · [反馈问题](https://github.com/jiachunjin/zotero-codex/issues)

在 Zotero 里一边读论文，一边问 Codex。**选中一段原文，按 ⌘L**，就能把带页码的引用加入提问框。读到回答中的关键结论，点击引用即可跳回 PDF 核对。

![左侧是 Zotero 中选中的原文和两张柱状图，右侧是 Codex 根据图表整理的准确率、延迟和可点击的页码引用。](docs/images/reader-zh.png)

*检索 16 段的准确率更高，作者为什么只选 8 段？对照图表就能看到，多出的 1 个百分点要付出 155 毫秒的额外延迟，超过了论文设定的上限。截图来自 Zotero 中实际运行的插件，论文数据为演示用例。*

## 在 macOS 上安装

需要 **Zotero 10**、网络连接和已登录的 Codex CLI。这个第三方插件使用你自己的 Codex 账号，已在 Zotero 10.0.11 上测试。

1. 打开[最新版本](https://github.com/jiachunjin/zotero-codex/releases/latest)，在 Assets 下下载 **`.xpi`** 文件，无需解压。
2. 在 Zotero 中打开 **工具 → 插件**，点齿轮，选择 **从文件安装插件**，选中刚下载的文件并确认。
3. 打开一篇 PDF，按 **⌘L** 展开侧栏。如果工具栏里没有 Codex 按钮，重新打开 PDF 标签页或重启 Zotero。

侧栏使用中文界面，默认用中文回答。希望用英文讨论时，在提问里加上「请用英文回答」即可。

## 跟着一篇论文试一试

**先引用原文。** 选中一段文字按 ⌘L，可以连续添加多段，再按 Enter 发送。点击回答里的 `[2]` 这类编号会跳回对应选段，点击 `[p.1]` 会打开 PDF 的第 1 页。

![选中的原文出现在提问框上方，引用卡片带有编号、页码和移除按钮。](docs/images/selection-zh.png)

**再问图表。** 打开右上角的「图表」，点击「＋ 当前页」附上这一页的图像，也可以在输入框按 ⌘V 粘贴截图。试着问一句「图 1 里哪组数据支持我选中的结论？请列出计算过程，并标明页码。」

| 核对计算过程 | 接着上次的讨论 |
| --- | --- |
| ![侧栏用公式展示中位延迟从 190 毫秒升至 345 毫秒时的相对增幅。](docs/images/equation.png) | ![同一篇论文的三条历史对话，可以分别命名和打开。](docs/images/history.png) |
| 回答随生成逐步显示，支持 KaTeX 公式、表格和代码块。 | 点左上角 **☰** 找回这篇论文的对话。点铅笔改标题，点 **＋** 新建对话。 |

## 哪些内容会发给 Codex？

**默认情况下，即使只选了一句话，插件也会发送这篇 PDF 中可提取的全文。** 选段用于标明你关心的部分。请求还可能包含文题、相关页图、粘贴的图片、手动引用和近期对话。请只发送允许交给 Codex 处理的材料。

- **缩小发送范围。** 点击「整篇论文」切换成「仅手动引用」，关闭「图表」即可排除 PDF 页图。如果还要排除已粘贴的图片和先前的对话，请移除图片并新建对话。
- **历史记录保存在本机。** 每个 PDF 附件的对话分别以明文保存在 Zotero 配置目录的 `codex-reader/history/` 下。历史记录不保存图片文件。自动拟题会额外发送一小段问答，可在历史列表底部关闭。
- **留意工具权限。** Codex 可联网搜索并调用本机已配置的工具。请核对权限请求，重要结论请点击页码回到原文确认。

## 常用操作

| 操作 | 快捷键或入口 |
| --- | --- |
| 加入选段，没有新选段时开关侧栏 | ⌘L |
| 直接开关侧栏，忽略当前选段 | ⇧⌘L |
| 发送 / 换行 | Enter / Shift + Enter |
| 粘贴图片 | 在提问框按 ⌘V |
| 放大 / 缩小 / 恢复默认 | 焦点在侧栏时按 ⌘+ / ⌘− / ⌘0 |
| 调整宽度 | 拖动侧栏左边缘 |
| 选择模型、推理强度和 Fast 模式 | 提问框下方 |

<details>
<summary><strong>登录、更新与故障排查</strong></summary>

插件会查找 ChatGPT.app 内置的 Codex CLI 和常用安装位置。如果单独安装了 CLI，可在终端运行 `codex login status` 检查登录状态，按需执行 `codex login`。

使用 1.9.1 或更早本地版本的用户，需要手动安装一次 1.9.2 或更新版本，原有对话会保留。此后 Zotero 可根据插件更新设置，通过[更新清单](https://github.com/jiachunjin/zotero-codex/releases/latest/download/updates.json)检查新版本。

更多细节见[使用指南](GUIDE.md)。[反馈问题](https://github.com/jiachunjin/zotero-codex/issues)前，请移除私人文献、聊天内容和登录信息。

</details>

<details>
<summary><strong>构建、测试与发布</strong></summary>

使用 Python 3.9+ 和 Node.js 22+，无需安装 npm 包。以下测试不需要 Codex 登录，也不会发送论文。

```sh
node test.cjs
python3 test_release.py
python3 build.py --release
```

构建产物为 `dist/Codex-Reader-<版本>.xpi` 和 `dist/updates.json`。运行 `python3 build.py` 可只在当前目录生成安装包。阅读器选区、页面和窗口依赖 Zotero 内部接口，升级 Zotero 大版本时需要在实际阅读器中复测。

### 维护与发布

主分支和拉取请求会触发测试与构建。发布时修改 `plugin/manifest.json` 的 `version`，使用递增的三段数字版本。提交到 main 后再推送与版本一致的标签。

```sh
git push origin main
version=$(python3 -c 'import json; print(json.load(open("plugin/manifest.json"))["version"])')
git tag "v$version"
git push origin "v$version"
```

[GitHub Actions](.github/workflows/release.yml) 验证版本并发布 XPI 和含 SHA-256 校验值的更新清单。请勿覆盖已发布的标签或替换附件。自行分发分支版本前，请更换插件 ID 和更新地址，并同步修改构建、测试和发布配置，避免接收本仓库的更新。

### 内置组件

离线打包 [markdown-it 14.3.4](vendor/markdown-it.LICENSE) 和 [KaTeX 0.16.47](vendor/katex.LICENSE)（含排版样式和 20 个 WOFF2 字体文件），均为 MIT 许可，许可证随源码和插件一起提供。运行时无需安装 npm 包。

</details>
