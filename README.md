# 面试题库管理与背诵

一个运行在本地电脑上的单用户题库网站，适合录入面试题、按标签筛选、折叠答案背诵，并按 A4 规格打印导出。

## 技术栈

- `FastAPI`
- `SQLite`
- 原生 `HTML + JavaScript`
- `Tailwind CSS` CDN
- `Marked.js` CDN

## 本地启动

```powershell
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn main:app --reload --port 8080
```

打开浏览器访问 [http://127.0.0.1:8080](http://127.0.0.1:8080)。

> **注意：** 默认端口 8000 可能被其他程序占用（报 `WinError 10013`），改用 `--port 8080` 或其他空闲端口即可。

## 功能概览

- 题目列表默认按最近更新时间排序
- 每题可显示/隐藏 Markdown 答案，适合背诵自测
- 支持公司标签与技术分类标签的自由输入和自动建议
- 右侧编辑面板可新增、修改、删除题目
- 打印时自动生成 A4 纯净版页面，导出全部题目，答案显示状态跟随当前展开状态

## 测试

```powershell
python -m unittest
```

