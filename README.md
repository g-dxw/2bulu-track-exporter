# 2bulu Track Exporter

两步路轨迹导出用户脚本。脚本同时读取轨迹点和标注点，并下载为 GPX、KML、TCX、CSV 或 JSON 文件。

## 功能

- 解决两步路 PC 端导出轨迹时缺少标注点图片的问题。
- 解决两步路 PC 端只能导出单一 KML 格式的问题。
- 在轨迹详情页和轨迹分享页中自动识别当前轨迹。
- 在两步路 `/track` 的其他页面中输入 Track ID 或轨迹 URL 后下载。
- 同时保留轨迹分段、时间、海拔、速度和标注点等数据。
- 支持 GPX、两步路兼容 KML、完整时序 KML、TCX、CSV 和 JSON。
- 导出面板支持拖动和关闭。

## 安装

1. 在浏览器中安装 Tampermonkey、Violentmonkey 或 ScriptCat 等用户脚本管理器。
2. 打开 [`2bulu-track-exporter.user.js`](./2bulu-track-exporter.user.js)。
3. 在代码托管页面点击 `Raw`，然后在用户脚本管理器中确认安装。
4. 安装或更新后刷新两步路页面。

脚本生效范围：

```text
https://www.2bulu.com/track
https://www.2bulu.com/track/*
https://www.2bulu.com/share/share_track.htm*
https://2bulu.com/track
https://2bulu.com/track/*
https://2bulu.com/share/share_track.htm*
```

用户脚本同时支持带 `www` 和不带 `www` 的两步路域名，轨迹数据接口随当前页面域名请求。已安装旧版脚本时，请更新到 `1.8.1` 或更高版本后刷新页面。

## 使用方法

### 当前轨迹直接导出

打开带 Track ID 的轨迹详情页，或者 `share_track.htm` 轨迹分享页。脚本会自动识别当前 URL 中的轨迹，无需手动输入。

1. 在右上角面板中选择导出格式。
2. 点击 **下载轨迹**。
3. 等待轨迹点和标注点获取完成，浏览器会自动下载文件。

![轨迹页面导出面板](./docs/images/track-page-export.png)

### 输入 Track ID 或 URL 导出

打开两步路轨迹入口页：

```text
https://www.2bulu.com/track
```

此时面板会显示输入框。可以输入 Track ID，也可以直接粘贴两步路轨迹详情页或分享页 URL。

1. 输入 Track ID 或粘贴轨迹 URL。
2. 选择导出格式。
3. 点击 **下载轨迹**，也可以在输入框中按回车。

![输入 Track ID 或 URL](./docs/images/manual-track-input.png)

支持的输入示例：

```text
12345678
AbCdEfGhIj/R2KBg5Tzw==
AbCdEfGhIj%2FR2KBg5Tzw%3D%3D
https://www.2bulu.com/track/track_detail.htm?trackId=...
https://www.2bulu.com/track/t-....htm
https://www.2bulu.com/share/share_track.htm?trackId=...
```

脚本会自动处理 Track ID 的多层 URL 编码。

## 导出格式

| 格式 | 说明 |
| --- | --- |
| GPX | 通用 GPS 交换格式，包含轨迹和标注点 |
| KML（两步路兼容） | 尽量保持两步路 KML 的目录和扩展字段结构 |
| KML（完整时序） | 包含时间轨迹和统计信息，适合 Google Earth 等工具 |
| TCX | Garmin Training Center XML 格式 |
| CSV | 轨迹点和标注点表格，方便使用 Excel 或程序处理 |
| JSON | 保存两个接口返回并合并后的原始结构 |

## 注意事项

- 脚本依赖两步路轨迹页面提供的 `request` 请求对象，因此手动输入模式只在 `/track` 页面启用。
- 首次访问两步路时，可能需要先完成人机验证或登录。
- 脚本不会绕过两步路的访问控制，只能导出当前浏览器有权访问的轨迹。
- 下载期间不要关闭或刷新页面。

## 常见问题

### 提示 `request.get` 尚未加载

等待页面加载完成后重试，或者刷新两步路 `/track` 页面。若页面正显示人机验证，请先完成验证。

### 输入 URL 后提示无效

确认输入的是两步路轨迹详情页或分享页 URL，并且链接中包含 Track ID。普通活动页、用户主页或路线列表页不包含可解析的 Track ID。

### 下载的文件名不正确

在轨迹详情页中，脚本会优先读取页面标题。使用手动输入模式时，由于没有打开目标轨迹详情页，文件名会使用 Track ID。

## 控制台调用

脚本还会暴露以下函数，方便调试或二次使用：

```javascript
await fetch2buluTrackData();
await export2buluTrack('gpx');
await export2buluTrack('json', 'TRACK_ID');
```
