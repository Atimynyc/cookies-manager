# v0.3.10 发布

- Popup 和 Side Panel 共用可搜索的站点选择器，支持查看当前页面、已打开标签页及有 Cookie 的域名。选择目标时保持当前标签页。
- 站点切换、权限检查和异步刷新由独立控制器管理。Cookie、Local Storage 和 Session Storage 仍按目标及可用权限读取。
- 新增清空当前站点数据入口，支持从历史撤销已记录的操作。更新保存状态界面和反馈入口。

上传文件为 [cookie-controller-0.3.10.zip](../release/cookie-controller-0.3.10.zip)，包含 74 个文件和九种语言。ZIP 大小为 341,569 字节，SHA-256 为 `F7504B4C5D85B05D6F32D04B4EB951BEDE2D7350AEB127B8469208D01A41C2F0`。

[商店图片](../store-assets/v0.3.10/)包含五张 1280×800 产品截图，以及 440×280 和 1400×560 宣传图。

发布验证通过：217 个单测、Lint、九种语言校验、完整 Chromium 验收、全站访问及后台操作恢复专项。Chrome 原生权限弹窗本身未纳入自动化验证。
