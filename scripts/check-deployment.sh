#!/bin/bash

# MappingWisdom 部署环境检查脚本
# 用于验证部署环境是否满足运行要求

set -e

# 颜色定义
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# 检查结果计数
CHECKS_TOTAL=0
CHECKS_PASSED=0
CHECKS_FAILED=0
WARNINGS=0

# 工具函数
print_header() {
    echo -e "${BLUE}================================${NC}"
    echo -e "${BLUE}  $1${NC}"
    echo -e "${BLUE}================================${NC}"
}

print_check() {
    local name="$1"
    local status="$2"
    local message="$3"

    ((CHECKS_TOTAL++))

    case $status in
        "PASS")
            echo -e "✅ ${GREEN}${name}: ${message}${NC}"
            ((CHECKS_PASSED++))
            ;;
        "FAIL")
            echo -e "❌ ${RED}${name}: ${message}${NC}"
            ((CHECKS_FAILED++))
            ;;
        "WARN")
            echo -e "⚠️  ${YELLOW}${name}: ${message}${NC}"
            ((WARNINGS++))
            ;;
        "INFO")
            echo -e "ℹ️  ${BLUE}${name}: ${message}${NC}"
            ;;
    esac
}

print_summary() {
    echo
    print_header "检查结果汇总"
    echo -e "📊 总检查项: ${CHECKS_TOTAL}"
    echo -e "✅ 通过: ${GREEN}${CHECKS_PASSED}${NC}"
    echo -e "❌ 失败: ${RED}${CHECKS_FAILED}${NC}"
    echo -e "⚠️  警告: ${YELLOW}${WARNINGS}${NC}"

    if [ $CHECKS_FAILED -eq 0 ]; then
        echo -e "${GREEN}🎉 环境检查通过！可以正常部署。${NC}"
        return 0
    else
        echo -e "${RED}❌ 环境检查失败！请修复上述问题后再部署。${NC}"
        return 1
    fi
}

# 系统信息检查
check_system_info() {
    print_header "系统信息检查"

    # 操作系统
    if [[ "$OSTYPE" == "linux-gnu"* ]]; then
        OS="Linux"
        OS_VERSION=$(lsb_release -d 2>/dev/null | cut -f2 || echo "Unknown")
    elif [[ "$OSTYPE" == "darwin"* ]]; then
        OS="macOS"
        OS_VERSION=$(sw_vers -productVersion 2>/dev/null || echo "Unknown")
    elif [[ "$OSTYPE" == "msys" ]] || [[ "$OSTYPE" == "win32" ]]; then
        OS="Windows"
        OS_VERSION=$(cmd /c ver 2>/dev/null | findstr /r /c:"[0-9][0-9]*\.[0-9]" | head -1 || echo "Unknown")
    else
        OS="Unknown"
        OS_VERSION="Unknown"
    fi

    print_check "操作系统" "INFO" "${OS} ${OS_VERSION}"

    # 架构
    ARCH=$(uname -m 2>/dev/null || echo "Unknown")
    print_check "系统架构" "INFO" "${ARCH}"

    # 内存
    if command -v free >/dev/null 2>&1; then
        MEM_TOTAL=$(free -h | grep '^Mem:' | awk '{print $2}')
        MEM_AVAILABLE=$(free -h | grep '^Mem:' | awk '{print $7}')
        print_check "内存信息" "INFO" "总共: ${MEM_TOTAL}, 可用: ${MEM_AVAILABLE}"
    elif [[ "$OS" == "macOS" ]]; then
        MEM_INFO=$(echo "$(sysctl -n hw.memsize) / 1024 / 1024 / 1024" | bc 2>/dev/null || echo "Unknown")
        print_check "内存信息" "INFO" "${MEM_INFO} GB"
    else
        print_check "内存信息" "WARN" "无法检测内存信息"
    fi

    # 磁盘空间
    DISK_INFO=$(df -h . 2>/dev/null | tail -1 | awk '{print "总共: "$2", 可用: "$4", 使用率: "$5}')
    if [ -n "$DISK_INFO" ]; then
        print_check "磁盘空间" "INFO" "${DISK_INFO}"
    else
        print_check "磁盘空间" "WARN" "无法检测磁盘空间"
    fi
}

# Python环境检查
check_python() {
    print_header "Python环境检查"

    # 检查Python
    if command -v python3 >/dev/null 2>&1; then
        PYTHON_VERSION=$(python3 --version 2>&1 | cut -d' ' -f2)
        PYTHON_MAJOR=$(echo $PYTHON_VERSION | cut -d. -f1)
        PYTHON_MINOR=$(echo $PYTHON_VERSION | cut -d. -f2)

        if [ "$PYTHON_MAJOR" -eq 3 ] && [ "$PYTHON_MINOR" -ge 10 ]; then
            print_check "Python版本" "PASS" "${PYTHON_VERSION} (满足要求 ≥3.10)"
        else
            print_check "Python版本" "FAIL" "${PYTHON_VERSION} (需要 ≥3.10)"
        fi
    else
        print_check "Python" "FAIL" "未安装Python 3"
        return 1
    fi

    # 检查pip
    if command -v pip3 >/dev/null 2>&1; then
        PIP_VERSION=$(pip3 --version 2>&1 | cut -d' ' -f2)
        print_check "pip版本" "PASS" "${PIP_VERSION}"
    else
        print_check "pip" "FAIL" "未安装pip"
    fi

    # 检查虚拟环境
    if [ -n "$VIRTUAL_ENV" ]; then
        print_check "虚拟环境" "PASS" "已激活: ${VIRTUAL_ENV}"
    else
        print_check "虚拟环境" "WARN" "未激活虚拟环境，建议使用虚拟环境"
    fi

    # 检查GIS库
    echo "检查GIS库..."

    # GeoPandas
    if python3 -c "import geopandas" 2>/dev/null; then
        GP_VERSION=$(python3 -c "import geopandas; print(geopandas.__version__)" 2>/dev/null)
        print_check "GeoPandas" "PASS" "v${GP_VERSION}"
    else
        print_check "GeoPandas" "FAIL" "未安装，请运行: pip install geopandas"
    fi

    # Shapely
    if python3 -c "import shapely" 2>/dev/null; then
        SH_VERSION=$(python3 -c "import shapely; print(shapely.__version__)" 2>/dev/null)
        print_check "Shapely" "PASS" "v${SH_VERSION}"
    else
        print_check "Shapely" "FAIL" "未安装"
    fi

    # 检查GDAL
    if python3 -c "import osgeo.gdal" 2>/dev/null; then
        GDAL_VERSION=$(python3 -c "import osgeo.gdal; print(osgeo.gdal.__version__)" 2>/dev/null)
        print_check "GDAL" "PASS" "v${GDAL_VERSION}"
    else
        print_check "GDAL" "WARN" "未安装或不可用"
    fi
}

# QGIS环境检查
check_qgis() {
    print_header "QGIS环境检查"

    # 检查QGIS命令行
    if command -v qgis >/dev/null 2>&1; then
        QGIS_VERSION=$(qgis --version 2>&1 | grep -oP '\d+\.\d+\.\d+' | head -1 || echo "Unknown")
        print_check "QGIS安装" "PASS" "v${QGIS_VERSION}"
    elif command -v qgis-bin >/dev/null 2>&1; then
        QGIS_VERSION=$(qgis-bin --version 2>&1 | grep -oP '\d+\.\d+\.\d+' | head -1 || echo "Unknown")
        print_check "QGIS安装" "PASS" "v${QGIS_VERSION} (qgis-bin)"
    else
        print_check "QGIS安装" "FAIL" "未找到QGIS命令行工具"
        echo -e "${YELLOW}  安装建议:${NC}"
        if [[ "$OSTYPE" == "linux-gnu"* ]]; then
            echo -e "${YELLOW}    Ubuntu/Debian: sudo apt install qgis qgis-plugin-grass${NC}"
            echo -e "${YELLOW}    CentOS/RHEL: sudo yum install qgis qgis-python${NC}"
        elif [[ "$OSTYPE" == "darwin"* ]]; then
            echo -e "${YELLOW}    macOS: brew install qgis${NC}"
        else
            echo -e "${YELLOW}    Windows: 从 https://qgis.org 下载安装${NC}"
        fi
        return 1
    fi

    # 检查QGIS Python绑定
    echo "检查QGIS Python绑定..."
    if python3 -c "
import sys
import os

# 尝试导入QGIS核心模块
try:
    import qgis.core
    print('QGIS核心模块导入成功')

    # 检查版本
    qgis_version = qgis.core.Qgis.QGIS_VERSION
    print(f'QGIS版本: {qgis_version}')

    # 检查处理模块
    import qgis.analysis
    print('QGIS分析模块可用')

    # 检查GUI模块（可选）
    try:
        from qgis.PyQt5.QtCore import QCoreApplication
        print('QGIS Qt绑定可用')
    except ImportError:
        print('QGIS Qt绑定不可用（服务器环境正常）')

except ImportError as e:
    print(f'QGIS Python绑定失败: {e}')
    sys.exit(1)
" 2>/dev/null; then
        print_check "QGIS Python绑定" "PASS" "正常"
    else
        print_check "QGIS Python绑定" "FAIL" "无法导入QGIS模块"
        echo -e "${YELLOW}  解决方案:${NC}"
        if [[ "$OSTYPE" == "linux-gnu"* ]]; then
            echo -e "${YELLOW}    sudo apt install python3-qgis qgis-plugin-grass${NC}"
        fi
        return 1
    fi

    # 检查QGIS插件路径
    QGIS_PLUGIN_PATH=""
    if [[ "$OSTYPE" == "linux-gnu"* ]]; then
        QGIS_PLUGIN_PATH="/usr/lib/qgis/plugins"
    elif [[ "$OSTYPE" == "darwin"* ]]; then
        QGIS_PLUGIN_PATH="/Applications/QGIS.app/Contents/PlugIns/qgis"
    else
        QGIS_PLUGIN_PATH="${QGIS_INSTALL_PATH}\\apps\\qgis\\plugins"
    fi

    if [ -d "$QGIS_PLUGIN_PATH" ]; then
        PLUGIN_COUNT=$(find "$QGIS_PLUGIN_PATH" -name "*.so" -o -name "*.dll" 2>/dev/null | wc -l)
        print_check "QGIS插件" "INFO" "找到 ${PLUGIN_COUNT} 个插件文件"
    else
        print_check "QGIS插件路径" "WARN" "插件目录不存在: ${QGIS_PLUGIN_PATH}"
    fi
}

# Node.js环境检查
check_nodejs() {
    print_header "Node.js环境检查"

    # 检查Node.js
    if command -v node >/dev/null 2>&1; then
        NODE_VERSION=$(node --version 2>&1 | sed 's/v//')
        NODE_MAJOR=$(echo $NODE_VERSION | cut -d. -f1)

        if [ "$NODE_MAJOR" -ge 18 ]; then
            print_check "Node.js版本" "PASS" "v${NODE_VERSION} (满足要求 ≥18)"
        else
            print_check "Node.js版本" "FAIL" "v${NODE_VERSION} (需要 ≥18)"
        fi
    else
        print_check "Node.js" "FAIL" "未安装Node.js"
        return 1
    fi

    # 检查npm
    if command -v npm >/dev/null 2>&1; then
        NPM_VERSION=$(npm --version 2>&1)
        print_check "npm版本" "PASS" "v${NPM_VERSION}"
    else
        print_check "npm" "FAIL" "未安装npm"
    fi
}

# 数据库检查
check_database() {
    print_header "数据库环境检查"

    # 检查PostgreSQL
    if command -v psql >/dev/null 2>&1; then
        PG_VERSION=$(psql --version 2>&1 | grep -oP '\d+\.\d+' | head -1)
        print_check "PostgreSQL" "PASS" "v${PG_VERSION}"

        # 检查服务状态
        if [[ "$OSTYPE" == "linux-gnu"* ]]; then
            if systemctl is-active --quiet postgresql 2>/dev/null; then
                print_check "PostgreSQL服务" "PASS" "运行中"
            else
                print_check "PostgreSQL服务" "WARN" "未运行或未安装systemctl"
            fi
        fi
    else
        print_check "PostgreSQL" "WARN" "未安装PostgreSQL客户端"
    fi

    # 检查MySQL/MariaDB
    if command -v mysql >/dev/null 2>&1; then
        MYSQL_VERSION=$(mysql --version 2>&1 | grep -oP '\d+\.\d+\.\d+' | head -1)
        print_check "MySQL/MariaDB" "PASS" "v${MYSQL_VERSION}"

        # 检查服务状态
        if [[ "$OSTYPE" == "linux-gnu"* ]]; then
            if systemctl is-active --quiet mysql 2>/dev/null || systemctl is-active --quiet mariadb 2>/dev/null; then
                print_check "MySQL服务" "PASS" "运行中"
            else
                print_check "MySQL服务" "WARN" "未运行或未安装systemctl"
            fi
        fi
    else
        print_check "MySQL/MariaDB" "WARN" "未安装MySQL客户端"
    fi

    # 检查SQLite（作为备选）
    if command -v sqlite3 >/dev/null 2>&1; then
        SQLITE_VERSION=$(sqlite3 --version 2>&1 | cut -d' ' -f1)
        print_check "SQLite" "PASS" "v${SQLITE_VERSION} (可用作备选数据库)"
    fi
}

# Docker环境检查
check_docker() {
    print_header "Docker环境检查"

    # 检查Docker
    if command -v docker >/dev/null 2>&1; then
        DOCKER_VERSION=$(docker --version 2>&1 | cut -d' ' -f3 | sed 's/,//')
        print_check "Docker" "PASS" "v${DOCKER_VERSION}"

        # 检查Docker服务
        if docker info >/dev/null 2>&1; then
            print_check "Docker服务" "PASS" "运行正常"
        else
            print_check "Docker服务" "FAIL" "Docker服务未运行或无权限"
        fi

        # 检查Docker Compose
        if command -v docker-compose >/dev/null 2>&1; then
            DC_VERSION=$(docker-compose --version 2>&1 | grep -oP '\d+\.\d+\.\d+' | head -1)
            print_check "Docker Compose" "PASS" "v${DC_VERSION}"
        elif docker compose version >/dev/null 2>&1; then
            DC_VERSION=$(docker compose version 2>&1 | grep -oP '\d+\.\d+\.\d+' | head -1)
            print_check "Docker Compose V2" "PASS" "v${DC_VERSION}"
        else
            print_check "Docker Compose" "WARN" "未安装Docker Compose"
        fi
    else
        print_check "Docker" "WARN" "未安装Docker（可选，用于容器化部署）"
    fi
}

# 端口检查
check_ports() {
    print_header "端口可用性检查"

    # 检查常用端口
    PORTS=("8000:后端API" "3000:前端开发" "5173:Vite开发" "5432:PostgreSQL" "3306:MySQL" "8080:Adminer")

    for port_info in "${PORTS[@]}"; do
        PORT=$(echo $port_info | cut -d: -f1)
        DESC=$(echo $port_info | cut -d: -f2)

        if command -v nc >/dev/null 2>&1; then
            if nc -z localhost $PORT 2>/dev/null; then
                print_check "端口 ${PORT}" "WARN" "${DESC} - 已被占用"
            else
                print_check "端口 ${PORT}" "PASS" "${DESC} - 可用"
            fi
        elif command -v lsof >/dev/null 2>&1; then
            if lsof -i :$PORT >/dev/null 2>&1; then
                print_check "端口 ${PORT}" "WARN" "${DESC} - 已被占用"
            else
                print_check "端口 ${PORT}" "PASS" "${DESC} - 可用"
            fi
        else
            print_check "端口 ${PORT}" "INFO" "${DESC} - 无法检测"
        fi
    done
}

# 配置文件检查
check_config() {
    print_header "配置文件检查"

    # 检查环境变量文件
    if [ -f ".env" ]; then
        print_check ".env文件" "PASS" "存在"

        # 检查关键配置
        if grep -q "^SECRET_KEY=" .env 2>/dev/null && ! grep -q "^SECRET_KEY=changethis" .env 2>/dev/null; then
            print_check "SECRET_KEY" "PASS" "已配置"
        else
            print_check "SECRET_KEY" "WARN" "未配置或使用默认值"
        fi

        if grep -q "^QGIS_INSTALL_PATH=" .env 2>/dev/null; then
            QGIS_PATH=$(grep "^QGIS_INSTALL_PATH=" .env | cut -d= -f2)
            if [ -d "$QGIS_PATH" ]; then
                print_check "QGIS路径" "PASS" "配置正确: ${QGIS_PATH}"
            else
                print_check "QGIS路径" "WARN" "路径不存在: ${QGIS_PATH}"
            fi
        else
            print_check "QGIS路径" "INFO" "未显式配置，将使用自动检测"
        fi

    else
        print_check ".env文件" "WARN" "不存在，请复制 .env.template 并配置"
    fi

    # 检查前端配置文件
    if [ -d "frontend" ]; then
        if [ -f "frontend/package.json" ]; then
            print_check "前端配置" "PASS" "package.json存在"
        else
            print_check "前端配置" "FAIL" "缺少package.json"
        fi
    fi

    # 检查后端配置文件
    if [ -d "backend" ]; then
        if [ -f "backend/pyproject.toml" ]; then
            print_check "后端配置" "PASS" "pyproject.toml存在"
        else
            print_check "后端配置" "FAIL" "缺少pyproject.toml"
        fi
    fi
}

# 主函数
main() {
    echo -e "${BLUE}🔍 MappingWisdom 部署环境检查工具${NC}"
    echo -e "${BLUE}=====================================${NC}"
    echo

    # 执行所有检查
    check_system_info
    check_python
    check_qgis
    check_nodejs
    check_database
    check_docker
    check_ports
    check_config

    # 输出汇总
    print_summary

    # 返回退出码
    if [ $CHECKS_FAILED -eq 0 ]; then
        exit 0
    else
        exit 1
    fi
}

# 执行主函数
main "$@"
