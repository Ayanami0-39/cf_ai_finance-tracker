# Fiscus 智能记账

一个面向个人与家庭账本的 AI 记账应用。通过对话记录收支、查询消费，使用记录和统计页面管理账本。界面支持中文和英文，并针对手机浏览器和桌面屏幕适配。

无需登录即可[体验账本](https://bill.cocowb.xyz/demo)：体验数据仅保存在当前浏览器，不连接真实账本或 AI 服务。

## 功能

- **对话记账**：使用自然语言描述收支，由 DeepSeek 识别意图并提取记账信息；信息不完整时可继续对话补充。
- **账本查询**：在对话中询问当天、本周等时间段的收支，也可以查看历史消息。
- **记录管理**：按月份、分类、成员和关键词筛选；支持手动新增、编辑、删除和撤销删除。
- **统计分析**：按月或周查看收支、结余、日均支出及分类占比；相同消费项目可以汇总并展开明细。
- **个人与家庭账本**：支持账户、家庭成员和账本范围；还提供订阅、预算等管理功能。
- **离线与同步**：缓存账本数据，并将待同步操作保存在设备上；连接恢复后可重试。

## 技术架构

- 前端基于 React、TypeScript 和 Tailwind CSS。生产界面使用 `frontend/recovered/` 中的已恢复资源，结合 `frontend/refinements/` 生成；`src/` 是较早的前端源码，并非当前生产界面的完整源码。
- Cloudflare Worker 提供 API、认证和静态资源；D1 保存账户、账本及聊天等应用数据。
- Durable Objects 用于协调、同步和旧数据迁移；保留现有绑定以兼容历史数据。
- 记账和查询使用 DeepSeek API；Worker 包含其他 AI 提供方的可选配置。对话请求和回复可能发送至所配置的模型服务商。

## 本地开发与验证

需要 Node.js 20.19 或更新版本、npm 和 Python 3。

```bash
npm install
npm run build       # 生成生产界面并构建 Worker
npm test            # 构建后运行后端及存储测试
npm run test:ui     # 运行浏览器界面测试
```

界面测试使用 Playwright，可按需安装浏览器：

```bash
npx playwright install chromium
```

`npm run dev` 启动仓库中的 Vite 开发界面；当前生产界面的生成入口是 `scripts/build-ui.mjs`。界面测试使用模拟 API 和测试数据，不需要访问生产账本。

## 配置与部署

`wrangler.jsonc` 定义 Worker、D1、Durable Objects 和定时任务等绑定。部署到其他 Cloudflare 账户前，需要配置该账户自己的资源与绑定；不要直接复用仓库中的生产资源标识。AI 密钥通过 Cloudflare Worker secrets 配置，DeepSeek 密钥绑定名为 `DEEPSEEK-API-KEY`，不应写入 Git。根目录的 `.env.example` 对应旧前端，不能作为当前 Worker 生产配置的完整说明。

本仓库的部署脚本面向**已有的生产 Worker 和数据库**。配置 `CLOUDFLARE_ACCOUNT_ID` 和 `CLOUDFLARE_API_TOKEN` 后：

```bash
npm run deploy
```

脚本会检查既有绑定和迁移历史、备份 D1，并保留现有资源与密钥。备份包含私有账本和账户数据，应保存在仓库之外并妥善保护。部署前请确认目标账户和 Worker，并检查脚本支持当前迁移状态；新环境的初始化需要另行配置，不能假定上述命令可直接完成。

不要随意删除或重建现有 D1 数据库、Durable Object 绑定或迁移记录。恢复数据库前，应先在独立数据库验证备份。

## 目录

| 路径 | 用途 |
| --- | --- |
| `frontend/recovered/` | 恢复的生产界面基线及资源 |
| `frontend/refinements/` | 当前界面、交互和本地化调整 |
| `scripts/build-ui.mjs` | 从基线生成生产界面 |
| `worker/` | Worker API、AI、数据访问与协调逻辑 |
| `migrations/` | D1 数据库迁移 |
| `scripts/deploy-backend.py` | 现有生产环境的备份与部署流程 |
| `tests/` | 后端、存储及浏览器测试 |

## 致谢

基于 [KshitijD21/finance-tracker](https://github.com/KshitijD21/finance-tracker) 开发。
