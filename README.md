# Codex Reader for Zotero

在 Zotero 里边读论文，边和 Codex 对话。选中 PDF 里的句子，按 **⌘L** 加入带页码的引用，回答中点击页码即可回到原文。

[下载安装包](https://github.com/jiachunjin/zotero-codex/releases/latest) · [使用指南](GUIDE.md) · [反馈问题](https://github.com/jiachunjin/zotero-codex/issues)

这是独立开发的第三方插件，面向 **macOS 和 Zotero 10**。已测试 Zotero 10.0.11。需要可用的 Codex 登录和网络连接，插件不包含账号或模型额度。

## 安装与更新

1. 在 [Releases](https://github.com/jiachunjin/zotero-codex/releases/latest) 的 Assets 下下载文件名以 `.xpi` 结尾的安装包，无需解压。
2. 打开 Zotero → 工具 → 插件，点击齿轮 → 从文件安装插件，选择刚下载的文件并确认。
3. 插件优先查找 ChatGPT.app 内置的 Codex，再查找 Homebrew 的 Codex。若本机已有 CLI，可运行 `codex login status` 检查登录状态，按需执行 `codex login`。
4. 打开 PDF，按 ⌘L。若工具栏未显示 Codex，重新打开 PDF 标签页或重启 Zotero。

**从 1.9.1 或更早的本地版升级**，请手动安装一次 1.9.2 或更新版本。插件 ID 和历史目录保持不变。此后 Zotero 可通过 [更新清单](https://github.com/jiachunjin/zotero-codex/releases/latest/download/updates.json) 检查新版本，是否自动安装取决于 Zotero 的插件更新设置。

## 第一次提问

分别选中论文的训练目标和消融实验，选好每段后按一次 ⌘L。在输入框里问「哪项实验最能支持这个训练目标？请给出原文页码。」引用卡片可在发送前移除。

| 操作 | 快捷键或入口 |
| --- | --- |
| 加入选段，未选文字时切换侧栏 | ⌘L |
| 只切换侧栏 | ⇧⌘L |
| 粘贴图片 | ⌘V |
| 发送、换行 | Enter、Shift + Enter |
| 缩放侧栏、恢复默认 | 在侧栏内按 ⌘+、⌘−、⌘0 |
| 调整宽度 | 拖动侧栏左边缘 |
| 查看或重命名本篇对话 | 左上角 ☰，点击铅笔编辑 |
| 选择模型、推理强度和 Fast | 输入框下方 |

支持流式回答、Markdown 表格、KaTeX 公式、图表与截图、按附件保存历史对话。详见[使用指南](GUIDE.md)。

## 数据和权限

- **发送前请确认论文可交给 Codex 处理。** 默认发送当前论文可提取的全文、相关页图、提问、引用、粘贴的图片及近期对话。切换至「仅手动引用」并关闭「图表」可缩小范围。要排除旧对话，请点击 ＋ 新建聊天。
- 对话历史以明文保存在本机 Zotero 配置目录的 `codex-reader/history/` 下，按附件区分。自动拟题默认开启，会额外发送一小段问答并消耗模型额度，可在历史列表关闭。
- 插件调用本机 Codex，可联网搜索并使用已配置的工具。请核对权限请求。反馈问题时请移除未公开论文、私人聊天内容和登录信息。

## 本地构建

使用 Python 3.9+ 和 Node.js 22+，无需安装 npm 包。以下测试不需要 Codex 登录，也不会发送论文。

```sh
node test.cjs
python3 test_release.py
python3 build.py --release
```

构建产物为 `dist/Codex-Reader-<版本>.xpi` 和 `dist/updates.json`。运行 `python3 build.py` 可只在当前目录生成安装包。阅读器选区、页面和窗口依赖 Zotero 内部接口，升级 Zotero 大版本时需要在实际阅读器中复测。

## 维护与发布

主分支和拉取请求会触发测试与构建。发布时修改 `plugin/manifest.json` 的 `version`，使用递增的三段数字版本。提交到 main 后再推送与版本一致的标签。

```sh
git push origin main
version=$(python3 -c 'import json; print(json.load(open("plugin/manifest.json"))["version"])')
git tag "v$version"
git push origin "v$version"
```

[GitHub Actions](.github/workflows/release.yml) 验证版本并发布 XPI 和含 SHA-256 校验值的更新清单。请勿覆盖已发布的标签或替换附件。自行分发分支版本前，请更换插件 ID 和更新地址，并同步修改构建、测试和发布配置，避免接收本仓库的更新。

## 内置组件

离线打包 markdown-it 14.3.4 和 KaTeX 0.16.47（含排版样式和 20 个 WOFF2 字体文件），均为 MIT 许可，许可证随源码和插件一起提供。运行时无需安装 npm 包。
