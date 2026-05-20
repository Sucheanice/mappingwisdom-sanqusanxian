# =========================================
# 使用稳定版 QGIS 镜像
# =========================================
FROM qgis/qgis:release-3_34

# =========================================
# 国内 apt 镜像
# =========================================
RUN sed -i 's|http://archive.ubuntu.com|https://mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/ubuntu.sources 2>/dev/null || true && \
    sed -i 's|http://ports.ubuntu.com|https://mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/ubuntu.sources 2>/dev/null || true && \
    sed -i 's|http://security.ubuntu.com|https://mirrors.tuna.tsinghua.edu.cn|g' /etc/apt/sources.list.d/ubuntu.sources 2>/dev/null || true

# =========================================
# 只安装基础工具
# 注意：QGIS 镜像已自带 PyQt5 和 sip，我们需要用 pip 安装兼容版本
# =========================================
RUN apt-get update && apt-get install -y \
    build-essential \
    gcc \
    g++ \
    curl \
    git \
    python3-dev \
    python3-venv \
    python3-pip \
    libffi-dev \
    libssl-dev \
    && rm -rf /var/lib/apt/lists/* \
    && pip3 install --break-system-packages sip

# =========================================
# 安装 uv
# =========================================
COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

# =========================================
# 工作目录
# =========================================
WORKDIR /app

# =========================================
# 复制依赖文件
# =========================================
COPY pyproject.toml ./

# =========================================
# 删除旧 lock（非常重要）
# =========================================
RUN rm -f uv.lock

# =========================================
# 使用国内 PyPI
# =========================================
ENV UV_DEFAULT_INDEX=https://pypi.org/simple

# =========================================
# 创建虚拟环境
# =========================================
RUN python3 -m venv .venv

# =========================================
# 激活虚拟环境并安装基础包
# =========================================
ENV PATH="/app/.venv/bin:$PATH"
RUN /app/.venv/bin/pip install --upgrade pip setuptools wheel

# =========================================
# 安装 Python 依赖
# =========================================
RUN uv sync --no-dev

# =========================================
# 复制项目
# =========================================
COPY . .

# =========================================
# QGIS 环境变量
# =========================================
ENV QT_QPA_PLATFORM=offscreen
ENV XDG_RUNTIME_DIR=/tmp/runtime-root
ENV QGIS_PREFIX_PATH=/usr
ENV PYTHONPATH=/usr/share/qgis/python

# =========================================
# 暴露端口
# =========================================
EXPOSE 8000

# =========================================
# 启动 FastAPI
# =========================================
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]