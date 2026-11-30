# ZyYu-CEP通用汉化管理

Adobe CEP 面板通用汉化方案：**不修改扩展源码**，通过本地调试协议注入运行时，实现字典驱动的界面翻译、全局/单插件开关和 AI 辅助翻译。

<p align="center">
  <img src="assets/architecture.png" alt="CEP 通用汉化流程图：打开面板 → Agent 发现 .debug 端口 → CDP 注入 runtime.js → 按分层字典替换文案 → 界面实时变中文" width="100%">
</p>

<p align="center"><sub>一次汉化的完整流程：打开面板 → Agent 接入 → 注入运行时 → 字典替换 → 界面变中文。<br>CDP 指 Chrome DevTools Protocol，连接只走本机 127.0.0.1；词条来自“用户覆盖 > 插件字典 > 公共字典”，空值自动回退。</sub></p>

## 原理

CEP 面板本质上是运行在 Adobe 宿主中的 Chromium 页面。项目不替换扩展文件，而是把运行时注入到页面 DOM 中：

1. Adobe 启动时，隐藏的 Agent 面板拉起一个独立的 Node.js Agent。
2. Agent 发现 CEP 面板的 `.debug` 调试端口，通过本地 CDP WebSocket 连接到面板。
3. Agent 注入 `runtime.js`；运行时扫描文本节点和 `title`、`placeholder`、`aria-*`、`value`、`label`、`tooltip` 等 UI 属性。
4. 运行时按字典替换文案，并用 `MutationObserver` 持续处理面板重绘、同源 iframe、开放 Shadow DOM 和同源 `window.open` 弹窗。
5. 管理器通过本地文件控制开关、字典和翻译任务，不与 Adobe 源码耦合。

字典按优先级合并：

```text
用户覆盖 > 插件字典 > 公共字典
```

插件译文为空时回退到公共字典，因此空值不会遮挡公共回退。

## 功能

- 不修改扩展源码，运行时注入汉化
- 公共字典 + 插件字典 + 用户覆盖，空值自动回退
- 全局汉化开关、单插件开关
- 管理器内编辑、导入导出、自动增量捕获面板词条
- 自动捕获开关：焦点、点击、滚动、路由或页面切换后增量收集新词条；9 秒安全网兜底无事件的页面切换；捕获只读原文，不会让界面闪回英文
- 捕获策略可选：仅当前选中插件、仅当前可见视口；每插件独立间隔（选中 1.2s / 其他 2.5s / 隐藏 6s，隐藏面板也会预捕获）
- 插件列表显示扩展注册名（如 Motion 4），bundle id 只作为悬停提示
- 自动翻译开关：捕获到新词条后自动调用设置里的翻译接口；未启用接口时会提示
- 清空译文 / 清空词条：保留词条只清空译文，或整体删除当前插件的本机词条与规则
- 整理词典：只清理接口原样返回、永远翻不出来的空词条，并合并空格 / 大小写重复词条
- 接口原样返回的词条标记为“不译”，自动翻译不再重复请求；手动编辑或清空译文可让它们重新参与翻译
- 顶部“插件过滤”弹窗：默认全部勾选，取消勾选的插件不注入汉化，并删除它目录下由 CEP-ZH 生成的 `.debug`
- 不汉化规则分三层：内置规则、仓库远程规则 `rules/skip-plugins.json`、用户手动勾选；远程规则更新后无需重装
- 文本、`title`、`placeholder`、`aria-*`、按钮 `value`、选项 `label`、tooltip 等 UI 属性
- 同源 iframe、开放 Shadow DOM、同源弹窗和动态 DOM
- 表格视图 / 逐行文本视图；逐行文本可多选复制到网页 AI
- 保留编号、标点、快捷键、占位符和前后缀；支持 `Amount:`、`Color 1`、`EaseOut(` 等变体
- 字典热更新、运行时开关
- 可选翻译源：Edge、Google、Yandex、OpenAI 兼容接口、DeepL
- 支持 CEP 9–12，兼容 Adobe 2019 或更新版本

## 兼容范围

- **支持：** Adobe 2019 或更新版本（After Effects / Photoshop / Premiere Pro / Illustrator 等 CEP 面板；CEP 9–12）
- **Windows：** Windows 10 / 11
- **不支持：** Windows 7、Windows 8 / 8.1。安装器使用 Node.js 22，Adobe 2019 的视频应用也官方要求 Windows 10 及以上
- 管理面板是独立 Modeless 窗口，不参与宿主停靠面板组
- Adobe 2019 使用 CEP 9；旧版布局与 CDP 兼容已处理

## 安装

1. 下载最新版安装器（链接固定，始终指向最新正式版）：

   [直接下载 CepZhInstaller.exe（国内可用）](https://v4.gh-proxy.org/https://github.com/Three-LEI/CEP-ZH/releases/latest/download/CepZhInstaller.exe)

   备用线路：
   [gh-proxy.com](https://gh-proxy.com/https://github.com/Three-LEI/CEP-ZH/releases/latest/download/CepZhInstaller.exe) ·
   [ghfast.top](https://ghfast.top/https://github.com/Three-LEI/CEP-ZH/releases/latest/download/CepZhInstaller.exe) ·
   [GitHub 原链](https://github.com/Three-LEI/CEP-ZH/releases/latest/download/CepZhInstaller.exe)

   链接里的 `latest` 会自动跟随最新正式版，不需要改版本号；如果某个代理打不开，换一条即可。

2. 以管理员身份运行，按提示安装管理器、Agent 和自带的 Node.js 22 运行时。
3. 安装完成后重启 Adobe 应用。

安装时可以保持 Adobe 应用打开；`.debug` 和面板变更会在重启后生效。

安装器固定使用 `%LOCALAPPDATA%\CEP-ZH\node` 下的便携 Node 22，不读取系统 Node，也不修改系统 `PATH`。

日常使用不需要一直打开管理器；隐藏 Agent 会随 Adobe 启动。

## 插件过滤（不汉化名单）

顶部工具栏的「插件过滤」会弹出过滤面板。默认所有扫描到的插件都是勾选的（正常汉化）；取消勾选表示这个插件不注入汉化，Agent 会删除它目录下由 CEP-ZH 生成的 `.debug`。

- 插件自带的 `.debug`（开发者自己写的）不会删除，只删 CEP-ZH 生成/合并的版本；
- 重新勾选后会重新补 `.debug`，需要重开对应插件或重启 Adobe 应用才会重新注入；
- 带锁的插件由内置规则或远程规则强制跳过，不能手动勾选。

规则来源分三层（合并生效）：

```text
内置规则（lib/rules.mjs） + 仓库远程规则（rules/skip-plugins.json） + 用户勾选（control.json 的 skipPlugins）
```

- 安装器安装时会拉取一次远程规则，随后 `node cli.mjs enable` 会跳过名单里的插件；
- 已安装 v0.9.6 及以后版本的用户，在「插件过滤」里点「同步远程规则」即可拉取最新规则，**不需要重新下载安装器**；v0.9.5 及更早版本需要先更新一次安装器（一次即可）；
- 远程规则缓存在 `%APPDATA%\CEP-ZH\skip-rules.json`，断网时回退到缓存/内置规则；
- 目前内置跳过 `com.loyoi.xuanruyi`：玄如意启动时检测到自身目录的 `.debug` 会主动退出，不能给它写调试端口。

远程规则文件格式：

```json
{
  "version": 1,
  "updatedAt": "2026-11-30",
  "skip": [
    { "bundleId": "com.loyoi.xuanruyi", "reason": "启动时会检测 .debug 并退出" }
  ]
}
```

## 使用

打开管理器：

```text
窗口 > 扩展 > ZyYu-CEP通用汉化管理
```

- `全局汉化`：控制全部插件
- 顶部 `插件过滤`：弹窗勾选要汉化的插件；取消勾选会跳过并删除对应生成 `.debug`
- `仅该插件汉化`：只控制当前选中的插件
- `自动捕获`：面板切换 / 点击 / 滚动 / 获得焦点时增量收集新词条，页面静默变化由 9 秒安全网兜底
- `仅当前插件`：自动捕获只作用于左侧选中的插件；`仅视口`：只捕可见区域，滚动补捕
- `自动翻译`：捕获到新词条后自动调用设置里的翻译接口（未配置接口时开关会拒绝并提示）
- `清空译文`：保留词条，把当前插件译文全部置空
- `清空词条`：删除当前插件本机字典里的全部词条、译文和自定义规则（内置字典不受影响）
- `表格`：逐条编辑，分页显示
- `逐行文本`：当前筛选结果全部词条放入一个文本框，每行 `原文=译文`；可复制到网页 AI
- `复制网页端提示词`：复制预置的网页翻译提示词

API Key 获取、配置和测试步骤见：

[API-KEY-GUIDE.md](API-KEY-GUIDE.md)

## 目录

```text
product/cep.zh.manager   管理面板（HTML / CSS / JS）
tools/cep-zh             Agent、CLI、运行时和字典
tools/elevate            管理员写入助手
installer/native         C++ 安装器
rules/                   插件过滤 / 不汉化远程规则
assets/                  架构图与仓库图片
```

## 构建

安装器构建：

```powershell
powershell -ExecutionPolicy Bypass -File installer\native\scripts\build.ps1
```

发布包构建：

```powershell
powershell -ExecutionPolicy Bypass -File scripts\release.ps1
```

## 许可

代码使用 MIT License。

界面使用 MiSans 时遵循小米字体许可；公开仓库不单独分发 WOFF2 字体文件。
