# 后端 Dockerfile - 包含 QGIS 支持
FROM ubuntu:22.04

# 设置环境变量
ENV DEBIAN_FRONTEND=noninteractive
ENV PYTHONUNBUFFERED=1

# 安装系统依赖
RUN apt-get update && apt-get install -y \
    wget \
    gnupg \
    software-properties-common \
    && rm -rf /var/lib/apt/lists/*

# 添加 QGIS 官方仓库
RUN wget -qO - https://qgis.org/downloads/qgis-2024.gpg.key | apt-key add - \
    && echo "deb [signed-by=/usr/share/keyrings/qgis-archive-keyring.gpg] https://qgis.org/ubuntu jammy main" > /etc/apt/sources.list.d/qgis.list

# 安装 QGIS 和 Python 依赖
RUN apt-get update && apt-get install -y \
    qgis \
    python3-qgis \
    python3-pip \
    python3-venv \
    python3-gdal \
    libgdal-dev \
    && rm -rf /var/lib/apt/lists/*

# 安装 Python 依赖
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# 复制应用代码
COPY . .

# 暴露端口
EXPOSE 8000

# 启动命令
CMD ["uvicorn", "app.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
