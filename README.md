# Photo Selector

面向 macOS 和 Windows 的本地九宫格筛片工具。将 JPG 和同名 RAW 当作一张照片，按数字键标记，跨页复核后统一移入系统回收站。照片无需导入图库，应用不上传照片。

## 快速开始

打开或拖入照片目录。单击照片或按对应编号标记废片，再按一次取消。左右键每次翻动九张，标记会保留。九宫格内可用触控板、触屏或鼠标拖动，左滑、上滑进入下一页，右滑、下滑返回上一页。拖动时可预览相邻页，松手时滑动不足 48 像素或已到首尾页会回弹。滚轮向下翻到下一页，向上返回。点击顶部「复核」可以逐张取消误选。按 Delete 后，确认框会列出所有页已选的 JPG、ARW 数量和合计大小。

| 操作 | 快捷键 |
| --- | --- |
| 标记当前页第 1 到 9 张 | 1–9，从左到右、从上到下 |
| 上一页、下一页 | ←、→ |
| 首页、末页 | Home、End |
| 打开或退出单张原图 | 双击打开，空格切换，Esc 退出 |
| 大图检查对焦 | 单击在适应窗口和 100% 之间切换，放大后拖动 |
| 大图切换照片、切换标记 | 适应窗口时左右滑动，或按 ←、→ 切换照片；按 X 切换标记 |
| 当页全选、取消当页选择 | ⌘ / Ctrl + A、D |
| 撤销标记 | ⌘ / Ctrl + Z |
| 打开文件夹 | ⌘ / Ctrl + O |
| 显示信息、全屏、快捷键帮助 | I、F、? |
| 确认批量处理 | Delete 或 Backspace 打开确认框 |

移出后保留本页空位，防止翻页漏看。点击刷新重新排列。进度、标记和操作日志保存在系统应用数据目录，重新打开时按未变化的文件恢复。右上角的时钟按钮可以清除最近目录列表。

大图默认收起拍摄信息。按 I 或点击工具栏 EXIF 展开，点击面板右上角箭头收起。切换照片和重启后记住上次状态。分辨率按显示方向标注。相机、镜头、光圈、快门、ISO、焦距、等效焦距、曝光补偿及拍摄时间按文件中实际存在的字段显示。

## 配对与恢复

- 按同一目录下的文件主名配对，忽略大小写。支持 JPG、JPEG、ARW。默认只读当前层，可在设置中开启递归。跳过以点开头的隐藏项、符号链接及「废片待复核」目录。
- 没有 ARW 的 JPG 会明确标出，仅操作该 JPG。单独的 ARW 不进入九宫格。点击照片总数查看未配对和冲突统计。
- 文件名冲突时禁止标记。批量操作前重新扫描并核对路径、大小、时间、权限与配对。网络卷或未知卷仅供浏览。请避免同时在其他程序中整理同一目录。
- macOS 使用 NSFileManager，Windows 使用 trash 5.4.2 的 RecycleItem。无法回收时停止，不会改用永久删除。需要恢复时到系统回收站或废纸篓取回两份文件，部分版本的 macOS 需要手动拖回原目录。
- 一组中第二个文件失败时会尝试还原第一个，并报告异常。系统不提供跨文件原子操作，异常断电、存储卡拔出时请核对原目录和回收站。已完成的其他组会保留处理结果。撤销快捷键只撤销标记。
- SD 卡等设备可主动在设置中改用「废片待复核」模式，成对移动到原目录下的同名子文件夹，遇到同名目标会停止。此选项仅本次运行有效。

## 图像管线

Tauri 2 + Rust + React + TypeScript。Rust 扫描目录并返回照片标识，通过自定义协议按需提供图像。libjpeg-turbo 在解码时缩小 JPG，保留 EXIF 方向。九宫格完整展示横竖构图，竖图左右留黑。仅打开大图时加载原尺寸 JPG，不解码 ARW。单张 JPG 读取上限为 256 MiB。

最多四个并发预览请求，优先当前页，预取前进方向两页、反向一页。内存保留至多四页预览引用，快速翻页时替换待处理队列。可在设置中关闭或清空磁盘预览缓存，启动时清理至 2 GiB。应用本地数据中可能包含文件路径和缩略图。

## 开发与验证

需要 Node.js 22.12+、稳定版 Rust（含 Cargo）、CMake。macOS 安装 Xcode 命令行工具，Windows 安装 Visual Studio C++ 构建工具、Windows SDK 和 WebView2。Homebrew 安装的 rustup 如未进入 PATH，可在当前终端运行 `export PATH="$(brew --prefix rustup)/bin:$PATH"`。

```sh
npm ci
npm run tauri dev
npm run tauri build
```

本地测试使用 Chrome。Rust 测试与基准工具仅在临时目录内构造数据。

```sh
npm run build
npm test
cd src-tauri
cargo test --locked
cargo clippy --all-targets -- -D warnings
cargo run --release --example benchmark
cargo run --release --example fixtures -- ./sample-roll
```

最后一条命令在新目录生成 27 组 9984 × 6656 横图、6656 × 9984 竖图与 EXIF 旋转样片。ARW 是仅用于检查文件配对的占位文件。对照测试时请使用空白测试目录。

[GitHub Actions](https://github.com/lixiang0125/photo-selector/actions/workflows/desktop.yml) 分别构建 macOS 应用和 Windows NSIS 安装包。构建产物未进行开发者签名或公证。

## License

[MIT](LICENSE)

## 本地化

界面与 Rust 的应用提示共用根目录 [locale](locale) 下的 JSON。默认简体中文，设置中可切换英文并记住选择。新增语言时复制 `zh-CN.json` 为对应语言代码的 JSON，修改 `selfName` 和译文，保留键名、占位符和磁盘目录标识 `reviewFolder`。重新构建后语言列表会自动发现新文件。运行 `cargo test --manifest-path src-tauri/Cargo.toml` 校验翻译。操作系统对话框和底层错误遵循系统语言。
