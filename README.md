# MappingWisdom - 三区三线空间分析系统

基于 Vue3 + FastAPI + QGIS 的国土空间规划分析平台，支持 SHP 数据管理、交互式地图可视化和 6 种 QGIS 空间分析算法。

## 技术栈

| 组件 | 技术 | 
|------|------|
| 前端 | Vue3 + TypeScript + MapLibre GL + 高德瓦片 |
| 后端 | FastAPI + GeoPandas + Shapely |
| 空间分析 | QGIS 3.44 PyQGIS (通过 subprocess 调用) |
| AI 对话 | Dify 聊天机器人 |

## 快速启动

### 前提条件

- Python 3.10+ with `geopandas`, `shapely`, `fastapi`, `uvicorn`
- Node.js 18+
- **QGIS 3.34+** (桌面版，空间分析必需)
- Windows: QGIS 安装路径默认为 `E:\Program Files\QGIS 3.44.9`，可通过环境变量 `QGIS_INSTALL_PATH` 覆盖

### 后端 (端口 8001)

```bash
cd backend
.\venv\Scripts\activate 
# 必须设置 SHP_BASE_DIR 为上传目录的绝对路径
SHP_BASE_DIR="E:/工作相关/.../backend/uploads/sanqu" \
QGIS_INSTALL_PATH="E:/Program Files/QGIS 3.44.9" \
python -m uvicorn app.main:app --host 0.0.0.0 --port 8001
```

后端启动后确认: `http://localhost:8001/docs` 可访问 Swagger API 文档。

### 前端 (端口 5174)

```bash
cd frontend
npm install
npm run dev
```

访问 `http://localhost:5174/sanqu`，默认路由 `/` 自动重定向到 `/sanqu`。

Vite 配置了 `/api` 代理到 `http://localhost:8001`。

## 测试数据

已内置 6 个分类的测试 SHP 数据 (EPSG:4326, 成都周边, 共 16 个要素):

```
backend/uploads/sanqu/
├── urban_space/          城镇空间     (面 + 线)
├── agricultural_space/   农业空间     (面)
├── ecological_space/     生态空间     (面)
├── urban_boundary/       城镇开发边界 (面)
├── farmland_redline/     永久基本农田 (面)
└── ecological_redline/   生态保护红线 (线)
```

前端启动后，测试数据会自动显示在地图上，无需手动上传。

## 演示操作

### 1. 底图切换

界面左侧底部提供 3 种高德瓦片底图: 街道图 / 卫星图 / 简图。点击切换即可。

### 2. 图层管理 (左侧面板)

- **可见性开关**: 勾选复选框显示/隐藏图层
- **颜色标识**: 每个分类有独特的填充色和边框色
- **要素数量**: 显示每个图层包含的几何要素数
- **定位按钮**: 点击后地图视野移动到该图层范围
- **删除按钮**: 移除前端图层 (不删除磁盘文件)

### 3. 上传 SHP 文件

6 个分类各有独立的上传按钮。点击按钮选择 `.shp` 文件即可上传，系统自动:
1. 验证文件完整性 (`.shx`/`.dbf`/`.prj` 关联文件)
2. 存储到对应分类目录
3. 转换为 GeoJSON 并加载到地图

上传进度在右侧面板实时显示。

### 4. QGIS 空间分析 (API 调用)

6 种空间分析算法，可通过 REST API 调用:

| 算法 | Algorithm ID | 典型场景 |
|------|-------------|---------|
| 缓冲区分析 | `buffer` | 城镇开发边界外扩 500m 缓冲区 |
| 裁剪分析 | `clip` | 裁剪城镇空间，仅保留在开发边界内的部分 |
| 相交分析 | `intersection` | 计算农业空间与生态红线的重叠区域 |
| 合并分析 | `union` | 合并城镇空间与农业空间的并集 |
| 融合分析 | `dissolve` | 按字段融合相邻面要素 |
| 空间连接 | `spatial_join` | 将生态红线属性连接到相交的城镇空间 |

**同步调用示例 (curl)**:

```bash
# 缓冲区分析: 对城镇空间做 500m 缓冲区
curl -X POST http://localhost:8001/api/v1/qgis/run-sync \
  -H "Content-Type: application/json" \
  -d '{
    "task_type": "buffer",
    "parameters": {
      "input_layer": "E:/.../backend/uploads/sanqu/urban_space/urban_space_test.shp",
      "distance": 500,
      "output_path": "E:/.../backend/outputs/buffer_500m.shp"
    }
  }'

# 相交分析: 农业空间 vs 生态保护红线
curl -X POST http://localhost:8001/api/v1/qgis/run-sync \
  -H "Content-Type: application/json" \
  -d '{
    "task_type": "intersection",
    "parameters": {
      "input_layer": "E:/.../backend/uploads/sanqu/agricultural_space/agricultural_space_test.shp",
      "overlay_layer": "E:/.../backend/uploads/sanqu/ecological_redline/ecological_redline_test.shp",
      "output_path": "E:/.../backend/outputs/agri_eco_intersection.shp"
    }
  }'
```

### 5. 查看分析结果 (前端)

空间分析面板位于前端中间区域:

- **自动轮询**: 每 30 秒自动检测 `backend/outputs/` 目录下的新结果
- **文件列表**: 显示结果文件名、大小、要素数量
- **懒加载**: 点击可见性开关时才加载 GeoJSON 到地图
- **定位**: 点击定位按钮聚焦到结果范围
- **清除**: 一键删除所有分析结果 (后端文件 + 前端图层)

### 6. Dify AI 对话

右下角嵌入 Dify 聊天机器人，支持自然语言空间分析指令。配置从环境变量读取。

### 7. 系统清理

左上角提供"系统清理"按钮，确认后:
1. 清除前端所有图层
2. 调用后端 `/api/v1/shp/clear-all` 清除所有上传的 SHP 文件

## 完整的 API 参考

### SHP 文件管理

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/shp/list?sanqu_category={cat}` | 列出分类下的 SHP 文件 |
| GET | `/api/v1/shp/list-complete` | 列出完整文件 (.shx/.dbf/.prj) |
| GET | `/api/v1/shp?filename={f}&sanqu_category={cat}` | 获取 GeoJSON |
| POST | `/api/v1/shp/upload-multiple` | 批量上传 |
| GET | `/api/v1/shp/resolve-pair?space_a={a}&space_b={b}` | 空间语义解析 |
| GET | `/api/v1/shp/query` | 属性查询 |
| GET | `/api/v1/shp/field-values` | 字段值查询 |
| DELETE | `/api/v1/shp/clear-all` | 清除所有上传文件 |

### QGIS 空间分析

| 方法 | 路径 | 说明 |
|------|------|------|
| GET | `/api/v1/qgis/algorithms` | 列出可用算法 |
| POST | `/api/v1/qgis/run-sync` | 同步执行分析 |
| POST | `/api/v1/qgis/run` | 异步执行分析 |
| GET | `/api/v1/qgis/status/{task_id}` | 查询异步任务状态 |
| GET | `/api/v1/qgis/results` | 列出分析结果文件 |
| GET | `/api/v1/qgis/results/{filename}` | 获取结果 GeoJSON |
| DELETE | `/api/v1/qgis/results` | 清除所有分析结果 |

## QGIS 调用机制

后端通过 `subprocess` 调用 **与 FastAPI 分离的** QGIS Python 解释器执行空间分析:

```
FastAPI (venv) → QGIS Python -c "内联代码" + stdin JSON → Processing API → 输出 .shp
```

要点:
- 使用 `-c` 内联代码而非脚本文件 (Windows 上脚本文件可能 segfault)
- 参数通过 `stdin` JSON 传递，避免命令行编码问题
- 自动处理 GBK 编码和 surrogate 字符
- SHP 转 GeoJSON 统一输出 **EPSG:4326 (WGS84)**，供地图定位

### Windows 与 Linux Docker 的差异

| 项目 | Windows 本机 | Linux Docker (`qgis/qgis:release-3_34`) |
|------|-------------|----------------------------------------|
| FastAPI | 本机 venv | 容器 `/app/.venv` |
| QGIS 子进程 Python | `QGIS_INSTALL_PATH/apps/.../python.exe` | `/usr/bin/python3` |
| PYTHONPATH | `apps/qgis-ltr/python` + plugins | `/usr/share/qgis/python` + `plugins` + `dist-packages` |
| 环境变量 | `QGIS_INSTALL_PATH` | `QT_QPA_PLATFORM=offscreen`、`QGIS_PREFIX_PATH=/usr` |

**注意**: 不要用容器内 venv 的 `python3` 测试 QGIS；应使用 `/usr/bin/python3` 或 `backend/scripts/test_qgis_in_docker.sh`。

## Docker 部署（Linux 服务器）

已在 `qgis/qgis` 官方镜像上集成 FastAPI，**QGIS 空间分析与 AI 全交叉检测可在容器内运行**。

### 一键启动

```bash
# 复制环境配置（仓库内已含 .env.server 测试配置，可按需修改）
cp .env.server .env   # 或 docker compose 直接引用环境变量

# 构建并启动（改 backend 代码后需 rebuild）
docker compose build
docker compose up -d

# 前端 http://<服务器IP>:8092  后端 API http://<服务器IP>:8002/docs
```

### 部署前自检

```bash
docker compose exec backend bash /app/scripts/test_qgis_in_docker.sh
curl -s http://localhost:8002/api/v1/qgisai/debug-paths | python3 -m json.tool | head -40
```

### 数据卷

`docker-compose.yml` 挂载 `uploads`、`outputs`、`exports`、`data`。仓库内已包含测试 SHP 与示例导出结果，clone 后可直接体验。

### 修改代码后

应用代码在镜像构建时 `COPY` 进镜像，修改 `backend/app` 后需:

```bash
docker compose build backend && docker compose up -d backend
```

## 项目结构

```
mappingwisdom-sanqusanxian/
├── frontend/                  Vue3 前端
│   ├── src/
│   │   ├── views/
│   │   │   ├── SanquView.vue     三区三线主页面
│   │   │   └── SpatialAnalysis.vue  独立空间分析页面
│   │   └── ...
│   └── vite.config.ts
├── backend/                   FastAPI 后端
│   ├── app/api/routes/
│   │   ├── shp.py            SHP 文件管理
│   │   ├── qgis.py           QGIS 空间分析引擎
│   │   └── qgisai.py         AI Agent + 全交叉检测
│   ├── uploads/sanqu/        测试数据 (6 分类)
│   └── outputs/              分析结果输出
├── docker-compose.yml        Docker 部署（backend + nginx 前端）
├── .env.server               服务器测试环境变量示例
├── docker/Dockerfile.nginx   前端静态资源镜像
└── README.md
```
