# Codex Reader for Zotero

**English** · [简体中文](README.zh-CN.md)　|　[Download the plugin](https://github.com/jiachunjin/zotero-codex/releases/latest) · [Report an issue](https://github.com/jiachunjin/zotero-codex/issues)

Read a paper and ask Codex about it in the same Zotero tab. **Select a passage and press ⌘L** to attach it to your question. Click a citation in the answer to jump back to the PDF.

![Zotero showing a highlighted passage and two charts on the left. Codex compares accuracy and latency in a table with clickable citations on the right.](docs/images/reader.png)

*Why stop at eight passages when sixteen are more accurate? In this demo, the extra percentage point of accuracy costs 155 ms and breaks the paper’s latency budget. The screenshots show Codex Reader running in Zotero with an illustrative PDF.*

## Install on macOS

You need **Zotero 10**, an internet connection and a signed-in Codex CLI. This independent plugin was tested on Zotero 10.0.11. It uses your own Codex account.

1. Download the **`.xpi`** file from [the latest release](https://github.com/jiachunjin/zotero-codex/releases/latest). Keep the file as downloaded.
2. In Zotero, open **Tools → Plugins**, click the gear icon and choose **Install Plugin From File…**. Select the `.xpi` and confirm.
3. Open a PDF and press **⌘L**. If the Codex button is missing, reopen the PDF tab or restart Zotero.

The sidebar currently uses Chinese labels and defaults to Chinese replies. Add **“Answer in English”** to your question for English responses.

## Try it on a paper

**Start with a passage.** Select text and press ⌘L. Repeat to compare multiple passages, then press Enter to send. A reference like `[1]` leads to your selection. A page citation like `[p.1]` opens that PDF page.

![A sentence selected in the PDF appears above the question as a removable reference with its page number.](docs/images/selection.png)

**Ask about a figure.** Turn on **图表** (figures) and click **＋ 当前页** (current page) to include the page image. You can also paste a screenshot with ⌘V. Try asking *“Which result in Figure 1 supports the highlighted claim? Show the calculation and cite the page. Answer in English.”*

| Check the math | Resume a conversation |
| --- | --- |
| ![A rendered equation showing how latency rose from 190 to 345 ms.](docs/images/equation.png) | ![History menu with three named conversations for the same PDF.](docs/images/history.png) |
| Answers stream into the sidebar with KaTeX equations, tables and code blocks. | Open **☰** to resume a chat for this PDF. Use the pencil to rename it or **＋** to start a new one. |

## What gets sent to Codex?

**By default, Codex receives the extractable text of the whole PDF**, even when you select just one sentence. The selection tells Codex where to focus. Requests can also include the title, relevant page images, pasted screenshots, references and recent messages. Only send material you have permission to share.

- **Limit the context.** Click **整篇论文** (whole paper) to switch to **仅手动引用** (manual references only). Turn off **图表** to exclude PDF images. Remove any pasted images and start a new chat to exclude earlier messages.
- **History stays on this device.** The plugin saves chats as plain text under `codex-reader/history/` in your Zotero profile, separately for each attachment. It does not save the image files in chat history. Automatic titles use a short extra Codex request. You can turn off **自动拟题** in the history menu.
- **Review tool requests.** Codex can search the web and use tools configured on your Mac. Check permission prompts and verify important claims against the linked pages.

## Controls

| Action | Shortcut or control |
| --- | --- |
| Attach selected text, or toggle the sidebar without a new selection | ⌘L |
| Toggle the sidebar regardless of selection | ⇧⌘L |
| Send a question / insert a line break | Enter / Shift + Enter |
| Paste an image | ⌘V in the question box |
| Zoom in / out / reset | ⌘+ / ⌘− / ⌘0 with focus in the sidebar |
| Resize the sidebar | Drag its left edge |
| Change model, reasoning effort or Fast mode | Controls below the question box |

<details>
<summary><strong>Sign-in, updates and troubleshooting</strong></summary>

The plugin checks for the CLI bundled with ChatGPT.app and common local installations. If you use a standalone CLI, run `codex login status` in Terminal and sign in with `codex login` if needed.

If you installed a local build of 1.9.1 or earlier, manually install 1.9.2 or later once. Your existing chats stay in place. Zotero can then check the [update feed](https://github.com/jiachunjin/zotero-codex/releases/latest/download/updates.json) according to your plugin update settings.

For more detail, see the [Chinese user guide](GUIDE.md). Remove private documents, messages and credentials before [reporting a problem](https://github.com/jiachunjin/zotero-codex/issues).

</details>

<details>
<summary><strong>Build, test and release</strong></summary>

Use Python 3.9+ and Node.js 22+. Tests run offline without a Codex account. No npm install is required.

```sh
node test.cjs
python3 test_release.py
python3 build.py --release
```

The build writes the XPI and `updates.json` to `dist/`. Run `python3 build.py` to build only the XPI in the current directory. The reader uses internal Zotero APIs, so test in Zotero before changing the supported major version.

[GitHub Actions](.github/workflows/release.yml) tests pull requests and pushes to `main`. To release, increment `version` in `plugin/manifest.json`, commit the change, push `main` and then push the matching tag separately.

```sh
git push origin main
version=$(python3 -c 'import json; print(json.load(open("plugin/manifest.json"))["version"])')
git tag "v$version"
git push origin "v$version"
```

The release job publishes the XPI and an update manifest with its SHA-256 digest. Keep published tags and assets unchanged. For a separately distributed fork, change the plugin ID, update URL, build checks, tests and workflow to point to your own releases.

Bundled dependencies include [markdown-it 14.3.4](vendor/markdown-it.LICENSE) and [KaTeX 0.16.47](vendor/katex.LICENSE) with 20 WOFF2 fonts. Both libraries use the MIT license.

</details>
