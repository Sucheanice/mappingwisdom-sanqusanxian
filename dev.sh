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
