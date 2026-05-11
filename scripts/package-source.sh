#!/bin/bash

# MappingWisdom 源码打包脚本
# 用法: ./scripts/package-source.sh [version]

set -e

VERSION=${1:-"1.0.0"}
PACKAGE_NAME="mappingwisdom-source-${VERSION}"
PACKAGE_DIR="${PACKAGE_NAME}"

echo "📦 开始创建 MappingWisdom 源码包 (版本: ${VERSION})"

# 创建打包目录
mkdir -p ${PACKAGE_DIR}

# 复制核心文件
echo "📋 复制项目文件..."

# 后端源码
mkdir -p ${PACKAGE_DIR}/backend
cp -r backend/app ${PACKAGE_DIR}/backend/
cp backend/pyproject.toml ${PACKAGE_DIR}/backend/
cp backend/uv.lock ${PACKAGE_DIR}/backend/
cp -r backend/scripts ${PACKAGE_DIR}/backend/
cp backend/alembic.ini ${PACKAGE_DIR}/backend/

# 前端源码
mkdir -p ${PACKAGE_DIR}/frontend
cp -r frontend/src ${PACKAGE_DIR}/frontend/
cp -r frontend/public ${PACKAGE_DIR}/frontend/
cp frontend/package.json ${PACKAGE_DIR}/frontend/
cp frontend/package-lock.json ${PACKAGE_DIR}/frontend/
cp frontend/tsconfig*.json ${PACKAGE_DIR}/frontend/
cp frontend/vite.config.ts ${PACKAGE_DIR}/frontend/
cp frontend/index.html ${PACKAGE_DIR}/frontend/
cp -r frontend/nginx* ${PACKAGE_DIR}/frontend/ 2>/dev/null || true

# 配置文件模板
cp env.example ${PACKAGE_DIR}/.env.template
cp docker-compose.yml ${PACKAGE_DIR}/
cp docker-compose.override.yml ${PACKAGE_DIR}/

# 脚本和文档
cp -r scripts ${PACKAGE_DIR}/
cp README-FKY.md ${PACKAGE_DIR}/README.md
cp README.md ${PACKAGE_DIR}/README-ORIGINAL.md

# 创建目录结构
mkdir -p ${PACKAGE_DIR}/backend/uploads/sanqu
mkdir -p ${PACKAGE_DIR}/backend/outputs
mkdir -p ${PACKAGE_DIR}/frontend/uploads/sanqu

# 创建部署脚本
cat > ${PACKAGE_DIR}/install.sh << 'EOF'
#!/bin/bash
echo "🔧 安装 MappingWisdom 依赖"

# 检查系统要求
command -v python3 >/dev/null 2>&1 || { echo "❌ 需要安装 Python 3"; exit 1; }
command -v node >/dev/null 2>&1 || { echo "❌ 需要安装 Node.js"; exit 1; }
command -v npm >/dev/null 2>&1 || { echo "❌ 需要安装 npm"; exit 1; }

echo "🐍 检查Python版本..."
python3 --version

echo "📦 安装后端依赖..."
cd backend
pip install uv
uv sync

echo "⚛️ 安装前端依赖..."
cd ../frontend
npm install

echo "✅ 依赖安装完成！"
EOF

chmod +x ${PACKAGE_DIR}/install.sh

# 创建启动脚本
cat > ${PACKAGE_DIR}/start.sh << 'EOF'
#!/bin/bash
echo "🚀 启动 MappingWisdom"

# 检查环境变量
if [ ! -f .env ]; then
    echo "❌ 请先配置环境变量"
    echo "运行: cp .env.template .env"
    echo "然后编辑 .env 文件"
    exit 1
fi

# 启动后端
echo "🔧 启动后端服务..."
cd backend
uv run fastapi run app/main.py --host 0.0.0.0 --port 8000 &
BACKEND_PID=$!

# 启动前端
echo "⚛️ 启动前端服务..."
cd ../frontend
npm run dev -- --host 0.0.0.0 --port 3000 &
FRONTEND_PID=$!

echo "✅ 服务启动完成！"
echo "🌐 前端: http://localhost:3000"
echo "🔗 后端: http://localhost:8000"
echo "📊 API文档: http://localhost:8000/docs"
echo ""
echo "按 Ctrl+C 停止服务"

# 等待用户中断
trap "echo '🛑 停止服务...'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; exit" INT
wait
EOF

chmod +x ${PACKAGE_DIR}/start.sh

# 创建开发环境脚本
cat > ${PACKAGE_DIR}/dev.sh << 'EOF'
#!/bin/bash
echo "💻 启动开发环境"

# 启动数据库（如果使用Docker）
if command -v docker-compose >/dev/null 2>&1; then
    echo "🐳 启动数据库服务..."
    docker-compose up -d db adminer
fi

# 启动后端（开发模式）
echo "🔧 启动后端开发服务器..."
cd backend
uv run fastapi run app/main.py --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!

# 启动前端（开发模式）
echo "⚛️ 启动前端开发服务器..."
cd ../frontend
npm run dev &
FRONTEND_PID=$!

echo "✅ 开发环境启动完成！"
echo "🌐 前端: http://localhost:5173"
echo "🔗 后端: http://localhost:8000"
echo "📊 API文档: http://localhost:8000/docs"
echo "🗄️ 数据库管理: http://localhost:8080"

# 等待用户中断
trap "echo '🛑 停止开发环境...'; kill $BACKEND_PID $FRONTEND_PID 2>/dev/null; docker-compose down 2>/dev/null; exit" INT
wait
EOF

chmod +x ${PACKAGE_DIR}/dev.sh

# 创建QGIS检查脚本
cat > ${PACKAGE_DIR}/check-qgis.sh << 'EOF'
#!/bin/bash
echo "🔍 检查QGIS环境"

# 检查QGIS是否安装
echo "检查QGIS安装..."
if command -v qgis >/dev/null 2>&1; then
    echo "✅ QGIS已安装: $(qgis --version 2>/dev/null || echo '版本信息不可用')"
else
    echo "❌ QGIS未安装，请访问 https://qgis.org 安装"
fi

# 检查Python QGIS绑定
echo "检查QGIS Python绑定..."
python3 -c "
try:
    import qgis.core
    print('✅ QGIS Python绑定正常')
    print('QGIS版本:', qgis.core.Qgis.QGIS_VERSION)
except ImportError as e:
    print('❌ QGIS Python绑定失败:', e)
    print('解决方案：')
    print('  Ubuntu/Debian: sudo apt install python3-qgis qgis-plugin-grass')
    print('  CentOS/RHEL: sudo yum install qgis-python')
    print('  macOS: brew install qgis')
"

# 检查GDAL等GIS库
echo "检查GIS库..."
python3 -c "
try:
    import geopandas as gpd
    import shapely
    import rasterio
    print('✅ GIS库正常:')
    print('  GeoPandas:', gpd.__version__)
    print('  Shapely:', shapely.__version__)
    print('  Rasterio:', rasterio.__version__)
except ImportError as e:
    print('❌ GIS库缺失:', e)
    print('安装命令: pip install geopandas shapely rasterio')
"
EOF

chmod +x ${PACKAGE_DIR}/check-qgis.sh

# 创建部署文档
cat > ${PACKAGE_DIR}/SOURCE-DEPLOYMENT.md << EOF
# MappingWisdom 源码部署指南

## 📋 系统要求

### 基础环境
- **Python**: 3.10+
- **Node.js**: 18+
- **npm**: 8+
- **Git**: 2.0+

### GIS环境
- **QGIS**: 3.28+ (推荐3.34)
- **GDAL**: 3.0+
- **GEOS**: 3.8+
- **PROJ**: 6.0+

### 系统要求
- **RAM**: 4GB+ (推荐8GB)
- **磁盘**: 10GB+ 可用空间
- **操作系统**: Linux/macOS/Windows

## 🚀 快速开始

### 1. 环境检查
\`\`\`bash
./check-qgis.sh
\`\`\`

### 2. 安装依赖
\`\`\`bash
./install.sh
\`\`\`

### 3. 配置环境变量
\`\`\`bash
cp .env.template .env
# 编辑 .env 文件，配置数据库等信息
\`\`\`

### 4. 启动开发环境
\`\`\`bash
./dev.sh
\`\`\`

或直接启动：
\`\`\`bash
./start.sh
\`\`\`

## 🔧 详细配置

### QGIS安装

#### Ubuntu/Debian
\`\`\`bash
# 添加QGIS仓库
sudo apt update
sudo apt install qgis qgis-plugin-grass python3-qgis

# 安装GIS库
sudo apt install gdal-bin libgdal-dev libgeos-dev libproj-dev
\`\`\`

#### CentOS/RHEL
\`\`\`bash
# 启用EPEL仓库
sudo yum install epel-release

# 安装QGIS
sudo yum install qgis qgis-python qgis-grass

# 安装GIS库
sudo yum install gdal gdal-devel geos geos-devel proj proj-devel
\`\`\`

#### macOS
\`\`\`bash
# 使用Homebrew
brew install qgis

# 或从官网下载安装包
\`\`\`

#### Windows
\`\`\`bash
# 从官网下载QGIS安装包
# https://qgis.org/downloads/
# 安装时选择Python绑定选项
\`\`\`

### Python环境设置

#### 推荐使用uv包管理器
\`\`\`bash
# 安装uv
pip install uv

# 安装项目依赖
cd backend
uv sync

# 激活虚拟环境
source .venv/bin/activate  # Linux/macOS
# 或
.venv\Scripts\activate     # Windows
\`\`\`

#### 传统pip安装
\`\`\`bash
cd backend
pip install -r requirements.txt
\`\`\`

### 前端环境设置

#### 安装依赖
\`\`\`bash
cd frontend
npm install
\`\`\`

#### 开发模式启动
\`\`\`bash
npm run dev
\`\`\`

#### 生产构建
\`\`\`bash
npm run build
npm run preview
\`\`\`

## 🔧 环境变量配置

### 核心配置
\`\`\`
# 项目基本信息
PROJECT_NAME=MappingWisdom
ENVIRONMENT=development

# 安全密钥（必须修改）
SECRET_KEY=your-secret-key-here

# QGIS路径配置
QGIS_INSTALL_PATH=/usr  # Linux默认
# QGIS_INSTALL_PATH=C:\Program Files\QGIS 3.34.0  # Windows

# 文件路径配置
OUTPUTS_DIR=backend/outputs
SHP_BASE_DIR=backend/uploads/sanqu
\`\`\`

### 数据库配置
\`\`\`
# PostgreSQL
POSTGRES_SERVER=localhost
POSTGRES_PORT=5432
POSTGRES_USER=postgres
POSTGRES_PASSWORD=your_password
POSTGRES_DB=mappingwisdom

# MySQL
MYSQL_SERVER=localhost
MYSQL_PORT=3306
MYSQL_USER=root
MYSQL_PASSWORD=your_password
MYSQL_DB=mappingwisdom
\`\`\`

### 前端配置
\`\`\`
# Vite环境变量
VITE_API_URL=http://localhost:8000
VITE_AMAP_API_KEY=your-amap-api-key
\`\`\`

## 🚀 运行模式

### 开发模式
\`\`\`bash
# 启动数据库
docker-compose up -d db adminer

# 启动后端开发服务器
cd backend && uv run fastapi run app/main.py --reload

# 启动前端开发服务器（新终端）
cd frontend && npm run dev
\`\`\`

### 生产模式
\`\`\`bash
# 构建前端
cd frontend && npm run build

# 启动后端
cd backend && uv run fastapi run app/main.py --workers 4

# 或使用Docker
docker-compose up -d
\`\`\`

## 🔍 故障排除

### QGIS相关问题

#### Python无法导入qgis.core
\`\`\`bash
# 检查QGIS安装
qgis --version

# 检查Python路径
python3 -c "import sys; print('\n'.join(sys.path))"

# 手动设置PYTHONPATH
export PYTHONPATH=/usr/lib/python3/dist-packages:/usr/share/qgis/python:\$PYTHONPATH
\`\`\`

#### QGIS处理失败
\`\`\`bash
# 检查QGIS脚本
python3 backend/scripts/qgis_processing.py

# 查看QGIS日志
tail -f /tmp/qgis_processing.log
\`\`\`

### 前端问题

#### 端口占用
\`\`\`bash
# 查找占用进程
lsof -i :3000
lsof -i :5173

# 杀死进程
kill -9 <PID>
\`\`\`

#### 构建失败
\`\`\`bash
# 清理缓存
rm -rf node_modules/.vite
npm run build
\`\`\`

### 数据库问题

#### 连接失败
\`\`\`bash
# 检查数据库服务
sudo systemctl status postgresql
sudo systemctl status mysql

# 测试连接
psql -h localhost -U postgres -d mappingwisdom
mysql -h localhost -u root -p mappingwisdom
\`\`\`

## 📊 性能优化

### QGIS优化
- 使用合适的坐标系
- 控制要素数量
- 优化图层样式

### 后端优化
- 使用Gunicorn多进程
- 配置适当的worker数量
- 启用数据库连接池

### 前端优化
- 启用代码分割
- 使用CDN加速
- 优化图片资源

## 🆘 获取帮助

1. **查看日志**
   \`\`\`bash
   # 后端日志
   tail -f backend/logs/app.log

   # 前端日志
   cd frontend && npm run dev  # 查看控制台
   \`\`\`

2. **健康检查**
   \`\`\`bash
   curl http://localhost:8000/api/v1/utils/health-check/
   \`\`\`

3. **API文档**
   - 访问: http://localhost:8000/docs

4. **社区支持**
   - GitHub Issues
   - QGIS官方文档
   - FastAPI文档

---

*最后更新: $(date)*
EOF

# 创建包清单
cat > ${PACKAGE_DIR}/manifest.txt << EOF
MappingWisdom 源码包清单
版本: ${VERSION}
创建时间: $(date)

项目结构:
├── backend/                 # 后端源码
│   ├── app/                # FastAPI应用
│   ├── pyproject.toml      # Python依赖配置
│   ├── uv.lock            # 依赖锁定文件
│   └── scripts/           # 后端脚本
├── frontend/               # 前端源码
│   ├── src/               # React源码
│   ├── public/            # 静态资源
│   └── package.json       # Node依赖配置
├── scripts/               # 项目脚本
├── docker-compose.yml     # Docker配置
├── .env.template          # 环境变量模板
├── install.sh            # 依赖安装脚本
├── start.sh              # 启动脚本
├── dev.sh                # 开发环境脚本
├── check-qgis.sh         # QGIS检查脚本
└── SOURCE-DEPLOYMENT.md  # 部署指南

系统要求:
- Python 3.10+
- Node.js 18+
- QGIS 3.28+
- 4GB+ RAM

快速启动:
1. ./check-qgis.sh     # 检查环境
2. ./install.sh        # 安装依赖
3. cp .env.template .env && 编辑配置
4. ./dev.sh           # 启动开发环境
EOF

# 压缩源码包
echo "🗜️ 压缩源码包..."
tar -czf ${PACKAGE_NAME}.tar.gz ${PACKAGE_DIR} \
    --exclude='*.pyc' \
    --exclude='__pycache__' \
    --exclude='node_modules' \
    --exclude='.git' \
    --exclude='*.log' \
    --exclude='*.tmp'

# 计算包大小
PACKAGE_SIZE=$(du -sh ${PACKAGE_NAME}.tar.gz | cut -f1)

# 清理临时文件
echo "🧹 清理临时文件..."
rm -rf ${PACKAGE_DIR}

echo ""
echo "✅ 源码打包完成！"
echo "📦 源码包: ${PACKAGE_NAME}.tar.gz"
echo "📊 包大小: ${PACKAGE_SIZE}"
echo "📖 部署指南: 解压后查看 SOURCE-DEPLOYMENT.md"
echo ""
echo "🎉 MappingWisdom 源码包创建成功！"
