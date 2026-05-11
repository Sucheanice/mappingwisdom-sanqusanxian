#!/bin/bash

# MappingWisdom Docker打包脚本
# 用法: ./scripts/package-docker.sh [tag] [registry]

set -e

# 默认参数
TAG=${1:-"latest"}
REGISTRY=${2:-""}
PROJECT_NAME="mappingwisdom"
BACKEND_IMAGE="${REGISTRY}${PROJECT_NAME}-backend"
FRONTEND_IMAGE="${REGISTRY}${PROJECT_NAME}-frontend"

echo "🚀 开始打包 MappingWisdom 项目"
echo "📦 标签: ${TAG}"
echo "🏷️  后端镜像: ${BACKEND_IMAGE}:${TAG}"
echo "🏷️  前端镜像: ${FRONTEND_IMAGE}:${TAG}"

# 1. 构建Docker镜像
echo "🔨 构建后端镜像..."
export DOCKER_IMAGE_BACKEND=${BACKEND_IMAGE}
export DOCKER_IMAGE_FRONTEND=${FRONTEND_IMAGE}
export TAG=${TAG}

docker-compose -f docker-compose.yml build

# 2. 推送镜像到仓库（如果指定了仓库）
if [ -n "$REGISTRY" ]; then
    echo "📤 推送镜像到仓库..."
    docker-compose -f docker-compose.yml push
fi

# 3. 创建部署包
echo "📦 创建部署包..."
PACKAGE_DIR="mappingwisdom-deploy-${TAG}"
mkdir -p ${PACKAGE_DIR}

# 复制必要文件
cp docker-compose.yml ${PACKAGE_DIR}/
cp env.example ${PACKAGE_DIR}/.env.template
cp -r scripts ${PACKAGE_DIR}/
cp README-FKY.md ${PACKAGE_DIR}/README.md

# 创建部署脚本
cat > ${PACKAGE_DIR}/deploy.sh << 'EOF'
#!/bin/bash
echo "🚀 部署 MappingWisdom"

# 检查环境变量
if [ ! -f .env ]; then
    echo "❌ 请复制 .env.template 为 .env 并配置环境变量"
    cp .env.template .env
    echo "✅ 已创建 .env 文件，请编辑其中的配置"
    exit 1
fi

# 启动服务
echo "🐳 启动 Docker 服务..."
docker-compose up -d

echo "✅ 部署完成！"
echo "🌐 前端地址: http://localhost:3000"
echo "🔗 后端API: http://localhost:8000"
echo "📊 管理后台: http://localhost:8080"
EOF

chmod +x ${PACKAGE_DIR}/deploy.sh

# 创建说明文档
cat > ${PACKAGE_DIR}/DEPLOYMENT.md << EOF
# MappingWisdom 部署指南

## 📋 系统要求

- Docker >= 20.0
- Docker Compose >= 2.0
- 至少 4GB RAM
- Linux/macOS/Windows

## 🚀 快速部署

1. **配置环境变量**
   \`\`\`bash
   cp .env.template .env
   # 编辑 .env 文件，配置数据库密码等信息
   \`\`\`

2. **启动服务**
   \`\`\`bash
   ./deploy.sh
   \`\`\`

3. **访问应用**
   - 前端: http://localhost:3000
   - API文档: http://localhost:8000/docs
   - 管理后台: http://localhost:8080

## 🔧 自定义配置

### QGIS配置
如果需要自定义QGIS安装路径，在 \`.env\` 中设置：
\`\`\`
QGIS_INSTALL_PATH=/usr
OUTPUTS_DIR=backend/outputs
SHP_BASE_DIR=backend/uploads/sanqu
\`\`\`

### 数据库配置
\`\`\`
POSTGRES_PASSWORD=your_password
MYSQL_PASSWORD=your_password
\`\`\`

## 🔍 故障排除

### QGIS相关问题
- 确保系统已安装QGIS
- 检查QGIS_PREFIX_PATH环境变量
- 查看QGIS Python绑定是否正确安装

### 数据库连接问题
- 检查PostgreSQL和MySQL服务是否运行
- 验证数据库密码配置
- 查看数据库日志

### 前端访问问题
- 确认端口3000未被占用
- 检查防火墙设置
- 查看前端构建日志

## 📊 监控和维护

### 查看服务状态
\`\`\`bash
docker-compose ps
\`\`\`

### 查看日志
\`\`\`bash
# 所有服务日志
docker-compose logs

# 特定服务日志
docker-compose logs backend
docker-compose logs frontend
\`\`\`

### 重启服务
\`\`\`bash
docker-compose restart
\`\`\`

## 🆘 获取帮助

如果遇到问题，请：
1. 查看本文档的故障排除部分
2. 检查Docker和QGIS的官方文档
3. 查看项目GitHub Issues
EOF

# 4. 压缩部署包
echo "🗜️ 压缩部署包..."
tar -czf ${PACKAGE_DIR}.tar.gz ${PACKAGE_DIR}

# 5. 保存镜像为tar文件（可选，用于离线部署）
echo "💾 保存Docker镜像..."
docker save ${BACKEND_IMAGE}:${TAG} > ${PACKAGE_DIR}/backend-${TAG}.tar
docker save ${FRONTEND_IMAGE}:${TAG} > ${PACKAGE_DIR}/frontend-${TAG}.tar

# 6. 生成部署清单
cat > ${PACKAGE_DIR}/manifest.txt << EOF
MappingWisdom 部署包清单
版本: ${TAG}
创建时间: $(date)
包含文件:
- docker-compose.yml: Docker服务编排配置
- .env.template: 环境变量模板
- deploy.sh: 一键部署脚本
- DEPLOYMENT.md: 详细部署指南
- backend-${TAG}.tar: 后端Docker镜像
- frontend-${TAG}.tar: 前端Docker镜像

系统要求:
- Docker >= 20.0
- Docker Compose >= 2.0
- Linux/macOS/Windows
- 4GB+ RAM

快速启动:
1. cp .env.template .env
2. 编辑 .env 配置数据库等信息
3. ./deploy.sh
EOF

echo "✅ 打包完成！"
echo "📁 部署包位置: ${PACKAGE_DIR}.tar.gz"
echo "📊 包大小: $(du -sh ${PACKAGE_DIR}.tar.gz | cut -f1)"

# 清理临时文件
echo "🧹 清理临时文件..."
rm -rf ${PACKAGE_DIR}

echo ""
echo "🎉 MappingWisdom Docker打包完成！"
echo "📦 部署包: ${PACKAGE_DIR}.tar.gz"
echo "📖 部署指南请查看包内的 DEPLOYMENT.md"
