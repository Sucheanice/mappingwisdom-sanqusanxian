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
