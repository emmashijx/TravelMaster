# Travel Master Gmail 扩展

这个 Google Workspace Add-on 从当前邮件提取订单内容，生成私人草稿。在 Gmail 侧栏可以修改识别结果、选择同一旅行中的已有预约，或新建预约并同时保存凭证。之后在 Travel Master 查看附件和确认实付。未确认的草稿可在 Travel Master 中继续处理。

## 安装测试版

1. 在 Google Apps Script 创建项目，复制 `Code.gs` 和 `appsscript.json`。测试地址需要使用 HTTPS，如有单独的测试部署，请同时修改脚本中的 `travelMasterUrl`、清单的网络前缀和 logo 地址。公开部署的 logo 静态文件随 Web 发布包提供。
2. 在 Apps Script 使用 **Deploy → Test deployments** 安装，授权 Gmail 当前邮件操作。扩展在点击导入时读取当前打开邮件的正文及附件，不访问其他邮件。
3. 打开 Travel Master 的「预约与凭证 → 从 Gmail 导入」，生成配对码，然后粘贴到 Gmail 侧栏。配对码十分钟内有效，只能使用一次。可在 Travel Master 解除已授权的连接。
4. 在 Gmail 打开一封包含测试订单的邮件，点「导入 Travel Master」，选择旅行和附件，预览识别结果后关联已有预约。空旅行可选择预约类型并点「新建预约并保存凭证」。分别检查确认前后旅行成员的可见性。

邮件全文只作为识别输入。确认后仅保存识别字段和勾选的附件。启用图像识别时，选中的图片、PDF 和邮件正文由服务端提交给配置的识别服务。

[Google Workspace Add-on 测试安装](https://developers.google.com/workspace/add-ons/how-tos/testing-workspace-addons)
