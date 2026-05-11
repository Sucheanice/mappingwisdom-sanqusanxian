#!/bin/bash

# MappingWisdom 快速打包脚本
# 演示如何快速创建部署包

set -e

VERSION=${1:-"demo"}
OUTPUT_DIR="packaging-demo-${VERSION}"

echo "🚀 MappingWisdom 快速打包演示"
echo "================================="

# 创建演示目录
mkdir -p ${OUTPUT_DIR}
cd ${OUTPUT_DIR}

# 复制关键文件
echo "📋 复制关键文件..."
cp ../env.example .env.template
cp ../docker-compose.yml .
cp ../README-FKY.md README.md

# 创建简化部署脚本
cat > deploy.sh << 'EOF'
#!/bin/bash
echo "🐳 快速部署 MappingWisdom"

# 检查Docker
if ! command -v docker >/dev/null 2>&1; then
    echo "❌ 需要安装Docker"
    exit 1
fi

# 配置环境
if [ ! -f .env ]; then
    cp .env.template .env
    echo "✅ 已创建 .env 文件，请编辑配置"
fi

# 启动服务
docker-compose up -d

echo "🎉 部署完成！"
echo "🌐 前端: http://localhost:3000"
echo "🔗 API: http://localhost:8000"
EOF

chmod +x deploy.sh

# 创建说明文档
cat > QUICKSTART.md << EOF
# MappingWisdom 快速开始

## 快速部署

1. **检查环境**
   \`\`\`bash
   # 检查Docker
   docker --version
   docker-compose --version

   # 检查QGIS（可选，用于完整功能）
   qgis --version 2>/dev/null || echo "QGIS未安装，使用基础功能"
   \`\`\`

2. **启动服务**
   \`\`\`bash
   # 配置环境（可选）
   cp .env.template .env
   # 编辑 .env 文件配置数据库等

   # 一键启动
   ./deploy.sh
   \`\`\`

3. **访问应用**
   - 前端界面: http://localhost:3000
   - API文档: http://localhost:8000/docs

## 功能验证

\`\`\`bash
# 健康检查
curl http://localhost:8000/api/v1/utils/health-check/

# 查看日志
docker-compose logs -f
\`\`\`

## 停止服务

\`\`\`bash
docker-compose down
\`\`\`

## 下一步

- 查看完整文档: [README.md](./README.md)
- 了解系统架构: [PACKAGING.md](../PACKAGING.md)
- 自定义配置: 编辑 \`.env\` 文件
EOF

cd ..
echo "📦 演示包创建完成: ${OUTPUT_DIR}"
echo "🚀 运行演示: cd ${OUTPUT_DIR} && ./deploy.sh"
echo ""
echo "📖 查看说明: cat ${OUTPUT_DIR}/QUICKSTART.md"
